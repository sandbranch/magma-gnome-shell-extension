/* Magma preferences: how the sound is drawn, and in which colours.
 *
 * Copyright 2026 David
 * SPDX-License-Identifier: GPL-3.0-or-later */

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _} from
    'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const STYLES = [
    ['bars', () => _('Bars')],
    ['graph', () => _('Graph')],
    ['wave', () => _('Wave')],
    ['radial', () => _('Radial')],
    ['circle', () => _('Circle')],
];

// Root, middle and tip.
const PALETTES = [
    [() => _('Magma'), ['#7b2382', '#e0506b', '#fdc47d']],
    [() => _('Ocean'), ['#1c3f8c', '#2a9db5', '#b8f2e6']],
    [() => _('Forest'), ['#1e4d2b', '#5c9e31', '#e3e88a']],
    [() => _('Ice'), ['#3a4a8c', '#8aa4e8', '#ffffff']],
    [() => _('Mono'), ['#5e5c64', '#c0bfbc', '#ffffff']],
];

const hex = rgba => '#' + [rgba.red, rgba.green, rgba.blue]
    .map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join('');

export default class MagmaPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        const handlers = [];
        page.add(this._styleGroup(settings, handlers));
        page.add(this._colourGroup(settings, handlers));
        window.add(page);
        // The settings object can outlive the window's widgets.
        window.connect('close-request', () => handlers.forEach(id => settings.disconnect(id)));
    }

    _styleGroup(settings, handlers) {
        const group = new Adw.PreferencesGroup();
        const row = new Adw.ComboRow({
            title: _('Style'),
            model: Gtk.StringList.new(STYLES.map(([, label]) => label())),
        });
        const show = () => {
            row.selected = Math.max(0, STYLES.findIndex(([id]) => id === settings.get_string('style')));
        };
        show();
        row.connect('notify::selected', () => settings.set_string('style', STYLES[row.selected][0]));
        handlers.push(settings.connect('changed::style', show));
        group.add(row);
        return group;
    }

    _colourGroup(settings, handlers) {
        const group = new Adw.PreferencesGroup({
            title: _('Colours'),
            description: _('From the root of the drawing to its tip.'),
        });

        const palette = new Adw.ComboRow({
            title: _('Palette'),
            model: Gtk.StringList.new([...PALETTES.map(([label]) => label()), _('Custom')]),
        });
        group.add(palette);

        const dialog = new Gtk.ColorDialog({with_alpha: false});
        const buttons = [_('Root'), _('Middle'), _('Tip')].map((title, i) => {
            const button = new Gtk.ColorDialogButton({dialog, valign: Gtk.Align.CENTER});
            const row = new Adw.ActionRow({title, activatable_widget: button});
            row.add_suffix(button);
            group.add(row);
            button.connect('notify::rgba', () => {
                const colors = settings.get_strv('colors');
                if (colors[i] === hex(button.rgba))
                    return;
                colors[i] = hex(button.rgba);
                settings.set_strv('colors', colors);
            });
            return button;
        });

        // Settings to widgets; the widgets above only write what differs, so
        // this does not echo back.
        const show = () => {
            const colors = settings.get_strv('colors');
            colors.forEach((color, i) => {
                const rgba = new Gdk.RGBA();
                if (buttons[i] && rgba.parse(color) && hex(buttons[i].rgba) !== color)
                    buttons[i].rgba = rgba;
            });
            const match = PALETTES.findIndex(([, p]) => p.join() === colors.join());
            palette.selected = match < 0 ? PALETTES.length : match;
        };
        show();
        palette.connect('notify::selected', () => {
            if (palette.selected < PALETTES.length)
                settings.set_strv('colors', PALETTES[palette.selected][1]);
        });
        handlers.push(settings.connect('changed::colors', show));
        return group;
    }
}
