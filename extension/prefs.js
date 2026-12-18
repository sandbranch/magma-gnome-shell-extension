/* Magma preferences: how the sound is drawn, and in which colours.
 *
 * Copyright 2026 David
 * SPDX-License-Identifier: GPL-3.0-or-later */

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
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

// Which position rows each style uses.
const POSITION = {
    edge: ['bars', 'graph'],
    height: ['bars', 'graph', 'wave'],
    'position-x': ['radial', 'circle'],
    'position-y': ['radial', 'circle', 'wave'],
    scale: ['radial', 'circle'],
};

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
        page.add(this._positionGroup(settings, handlers));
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

    _positionGroup(settings, handlers) {
        const group = new Adw.PreferencesGroup({title: _('Position')});
        const rows = {};

        const edges = [['bottom', _('Bottom')], ['top', _('Top')]];
        const edge = new Adw.ComboRow({
            title: _('Edge'),
            model: Gtk.StringList.new(edges.map(([, label]) => label)),
        });
        const showEdge = () => {
            edge.selected = Math.max(0, edges.findIndex(([id]) => id === settings.get_string('edge')));
        };
        showEdge();
        edge.connect('notify::selected', () => settings.set_string('edge', edges[edge.selected][0]));
        handlers.push(settings.connect('changed::edge', showEdge));
        rows.edge = edge;

        // Sliders bound to the settings both ways, so each change shows on
        // the desktop as it is made.
        const slider = (key, title, lower, upper) => {
            const scale = new Gtk.Scale({
                adjustment: new Gtk.Adjustment({lower, upper, step_increment: 0.01, page_increment: 0.1}),
                draw_value: false, hexpand: true, valign: Gtk.Align.CENTER,
                width_request: 220,
            });
            settings.bind(key, scale.adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);
            const row = new Adw.ActionRow({title});
            row.add_suffix(scale);
            rows[key] = row;
        };
        slider('height', _('Height'), 0.1, 1);
        slider('position-x', _('Across'), 0, 1);
        slider('position-y', _('Up and down'), 0, 1);
        slider('scale', _('Size'), 0.25, 2);

        for (const key of ['edge', 'height', 'position-x', 'position-y', 'scale'])
            group.add(rows[key]);
        const showRows = () => {
            const style = settings.get_string('style');
            for (const [key, styles] of Object.entries(POSITION))
                rows[key].visible = styles.includes(style);
        };
        showRows();
        handlers.push(settings.connect('changed::style', showRows));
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
