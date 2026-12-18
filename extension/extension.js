/* Magma: an audio visualiser on the desktop, behind the windows.
 *
 * Copyright 2026 David
 * SPDX-License-Identifier: GPL-3.0-or-later */

import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {getMixerControl} from 'resource:///org/gnome/shell/ui/status/volume.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

/* The listening and drawing happen in a separate GJS process, the renderer,
 * so a fault there cannot take the shell down and nothing runs inside the
 * shell on every frame. The extension only starts the renderer and places its
 * window: typed as the desktop, it sits below every ordinary window and stays
 * out of Alt+Tab and the overview, the way Desktop Icons NG does it. */
// Set by the renderer on its capture stream.
const APPLICATION_ID = 'io.github.sandbranch.Magma';

export default class MagmaExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._settings.connectObject(
            'changed::style', () => this._restart(),
            'changed::sink', () => this._restart(),
            this);

        global.display.connectObject(
            'window-created', (display, window) => this._adopt(window),
            'restacked', () => this._stackUnderDesktop(),
            'workareas-changed', () => this._fit(),
            this);

        this._start();
    }

    disable() {
        this._settings.disconnectObject(this);
        global.display.disconnectObject(this);
        this._stop();
        this._showOwnCapture();
        this._settings = null;
    }

    _start() {
        // Meta.WaylandClient marks the windows of the process it starts, so
        // the shell can tell the renderer's window from anyone else's.
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
        this._client = Meta.WaylandClient.new_subprocess(global.context, launcher, [
            'gjs', '-m', `${this.path}/renderer/magma-renderer.js`,
            this._settings.get_string('style'),
            this._settings.get_string('sink'),
        ]);
        launcher.close();
        this._hideOwnCapture();
    }

    _stop() {
        this._window?.disconnectObject(this);
        this._client?.get_subprocess()?.force_exit();
        this._client = this._window = this._actor = null;
    }

    _restart() {
        this._stop();
        this._start();
    }

    /* GNOME lights the microphone indicator for any recording stream except
     * the volume controls', which only read levels (status/volume.js,
     * _maybeShowInput). Magma's stream records an output, never a microphone,
     * so the indicator is kept off when it is the only stream recording. Any
     * other stream at all, and the shell's own decision stands. */
    _hideOwnCapture() {
        const input = Main.panel.statusArea.quickSettings._volumeInput?._input;
        if (!input || this._input)
            return;
        this._input = input;
        input._maybeShowInput = () => {
            Object.getPrototypeOf(input)._maybeShowInput.call(input);
            const recording = getMixerControl().get_source_outputs();
            if (input._showInput && recording.length > 0 &&
                recording.every(stream => stream.get_application_id() === APPLICATION_ID)) {
                input._showInput = false;
                input._sync();
            }
        };
        input._maybeShowInput();
    }

    _showOwnCapture() {
        if (!this._input)
            return;
        delete this._input._maybeShowInput;
        this._input._maybeShowInput();
        this._input = null;
    }

    _adopt(window) {
        if (!this._client?.owns_window(window))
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
     * could cover the icons. Mutter reorders window actors on every restack,
     * so the renderer's actor goes back under the lowest other desktop window
     * each time. Platter keeps its widget just above DING the same way. */
    _stackUnderDesktop() {
        if (!this._actor)
            return;
        const group = global.window_group;
        const desktop = group.get_children().find(actor => actor !== this._actor &&
            actor.get_meta_window?.()?.get_window_type() === Meta.WindowType.DESKTOP);
        if (desktop)
            group.set_child_below_sibling(this._actor, desktop);
    }
}
