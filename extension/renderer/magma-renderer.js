#!@GJS@ -m
/* Magma's renderer: listens to what the computer plays and draws it.
 *
 *     gjs -m magma-renderer.js
 *
 * Started by the extension, which places its window on the desktop. Reads the
 * extension's settings itself, so a new style, colour or output takes effect
 * at once, without a restart.
 *
 * Copyright 2026 David
 * SPDX-License-Identifier: GPL-3.0-or-later */

import Cairo from 'cairo';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {Listener} from './listener.js';
import {Visualiser} from './visualiser.js';

// The extension's settings, named in its metadata, from the schema shipped
// with it. This process is not the shell, so it has no getSettings().
function settings() {
    const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
    const extension = GLib.path_get_dirname(here);
    const [, contents] = GLib.file_get_contents(GLib.build_filenamev([extension, 'metadata.json']));
    const metadata = JSON.parse(new TextDecoder().decode(contents));
    const source = Gio.SettingsSchemaSource.new_from_directory(
        GLib.build_filenamev([extension, 'schemas']), Gio.SettingsSchemaSource.get_default(), false);
    return new Gio.Settings({
        settings_schema: source.lookup(metadata['settings-schema'], false),
    });
}

// Not unique: a renderer being restarted must not hand itself over to the one
// still exiting.
const app = new Gtk.Application({
    application_id: 'io.github.sandbranch.Magma',
    flags: Gio.ApplicationFlags.NON_UNIQUE,
});
let listener;
app.connect('activate', () => {
    const css = new Gtk.CssProvider();
    css.load_from_string('window { background: transparent; }');
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css,
        Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);

    const config = settings();
    const visualiser = new Visualiser(config);
    const listen = () => {
        listener?.stop();
        listener = new Listener(config.get_string('sink'), app.application_id, () => visualiser.wake());
        visualiser.listener = listener;
    };
    config.connect('changed::sink', listen);
    listen();

    const window = new Gtk.Window({application: app, title: 'Magma', decorated: false});
    window.set_child(visualiser);
    // Clicks go through to whatever is under the visualiser: desktop icons,
    // or the shell's own background menu.
    window.connect('realize', () => window.get_surface().set_input_region(new Cairo.Region()));
    window.present();
});
app.connect('shutdown', () => listener?.stop());
app.run([]);
