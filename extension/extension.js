/* Magma: an audio visualiser on the desktop, behind the windows.
 *
 * Copyright 2026 David
 * SPDX-License-Identifier: GPL-3.0-or-later */

import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {getMixerControl} from 'resource:///org/gnome/shell/ui/status/volume.js';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

// Set by the renderer on its capture stream.
const APPLICATION_ID = 'io.github.sandbranch.Magma';

/* The listening and drawing happen in a separate GJS process, the renderer,
 * so a fault there cannot take the shell down and nothing runs inside the
 * shell on every frame. The extension only starts the renderer and places its
 * window: typed as the desktop, it sits below every ordinary window and stays
 * out of Alt+Tab and the overview, the way Desktop Icons NG does it. The
 * renderer reads the settings itself. */
export default class MagmaExtension extends Extension {
    enable() {
        global.display.connectObject(
            'window-created', (display, window) => this._adopt(window),
            'restacked', () => this._stackUnderDesktop(),
            'workareas-changed', () => this._fit(),
            this);

        this._start();
    }

    disable() {
        global.display.disconnectObject(this);
        this._stop();
        this._showOwnCapture();
    }

    _start() {
        // Meta.WaylandClient marks the windows of the process it starts, so
        // the shell can tell the renderer's window from anyone else's.
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
        this._client = Meta.WaylandClient.new_subprocess(global.context, launcher, [
            'gjs', '-m', `${this.path}/renderer/magma-renderer.js`,
        ]);
        launcher.close();
        this._hideOwnCapture();
    }

    _stop() {
        this._window?.disconnectObject(this);
        this._client.get_subprocess().force_exit();
        this._client = this._window = this._actor = null;
    }

    /* GNOME lights the microphone indicator for any recording stream except
     * the volume controls', which only read levels (status/volume.js,
     * _maybeShowInput). Magma's stream records an output, never a microphone,
     * so the indicator is kept off when it is the only stream recording. Any
     * other stream at all, and the shell's own decision stands. */
    _hideOwnCapture() {
        // Quick settings add their indicators asynchronously, after an await.
        const input = Main.panel.statusArea.quickSettings._volumeInput?._input;
        if (!input)
            return;
        this._input = input;
        this._injections = new InjectionManager();
        this._injections.overrideMethod(Object.getPrototypeOf(input), '_maybeShowInput',
            original => function () {
                original.call(this);
                const recording = getMixerControl().get_source_outputs();
                if (this._showInput && recording.length > 0 &&
                    recording.every(stream => stream.get_application_id() === APPLICATION_ID)) {
                    this._showInput = false;
                    this._sync();
                }
            });
        input._maybeShowInput();
    }

    _showOwnCapture() {
        if (!this._input)
            return;
        this._injections.clear();
        this._injections = null;
        this._input._maybeShowInput();
        this._input = null;
    }

    _adopt(window) {
        if (!this._client.owns_window(window))
            return;
        this._window = window;
        window.set_type(Meta.WindowType.DESKTOP);
        window.stick();
        // The window has no actor, and cannot be placed, until it is shown.
        window.connectObject('shown', () => {
            window.disconnectObject(this);
            this._actor = window.get_compositor_private();
            this._fit();
            this._stackUnderDesktop();
        }, this);
    }

    /* The work area, not the whole monitor: Mutter keeps a desktop window out
     * from under the top bar anyway, which would leave a gap the height of the
     * bar at the bottom, and this way the bars also stand on a bottom dock
     * rather than behind it. */
    _fit() {
        const index = Main.layoutManager.primaryIndex;
        if (!this._actor || index < 0)
            return;
        const area = Main.layoutManager.getWorkAreaForMonitor(index);
        this._window.move_resize_frame(false, area.x, area.y, area.width, area.height);
    }

    /* Desktop Icons NG, which Ubuntu runs by default, is a desktop window too,
     * and desktop windows stack in the order they appear, so the visualiser
     * could cover the icons. The window is lowered in Mutter's own stack, to
     * the bottom of the desktop layer, rather than its actor being moved.
     *
     * Moving only the actor (as 0.5.2 did) left the actors out of the order
     * Mutter expects. Mutter checks that order whenever a window is added and
     * after a workspace switch (sync_actor_stacking in compositor.c), and if
     * it is off, lowers every window actor to the bottom in turn. Anything
     * else in the group, such as Platter's widget, then ends up above all the
     * windows, and no 'restacked' follows there to put it back. With the stack
     * itself in the right order, the check passes and nothing moves.
     *
     * The window takes no input, so nothing raises it; this runs on every
     * restack anyway, for a desktop window that arrives after Magma's. */
    _stackUnderDesktop() {
        if (!this._actor)
            return;
        // Window actors are in stacking order, bottom first. The group also
        // holds the background, which is not a window.
        const lowest = global.window_group.get_children().find(actor =>
            actor instanceof Meta.WindowActor &&
            actor.meta_window.get_window_type() === Meta.WindowType.DESKTOP);
        if (lowest && lowest !== this._actor)
            this._window.lower();
    }
}
