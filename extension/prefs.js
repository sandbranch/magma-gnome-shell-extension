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

// Which position rows each style uses. Bars and graph are placed by the
// middle of their root line, radial and circle by their centre.
const POSITION = {
    direction: ['bars', 'graph'],
    pinned: ['bars', 'graph'],
    'soft-ends': ['bars', 'graph'],
    height: ['bars', 'graph', 'wave'],
    width: ['bars', 'graph'],
    'root-x': ['bars', 'graph'],
    'root-y': ['bars', 'graph'],
    'position-x': ['radial', 'circle'],
    'position-y': ['radial', 'circle', 'wave'],
    scale: ['radial', 'circle'],
};

// The screen edge each direction grows away from, as [key, value]: where the
// root line sits when it stands on that edge.
const STANDS_ON = {
    up: ['root-y', 1], down: ['root-y', 0], right: ['root-x', 0], left: ['root-x', 1],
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
        // GTK's marks are hairlines; these are long enough to see beside the knob.
        // Scoped to Magma's sliders, and taken away with the window.
        const css = new Gtk.CssProvider();
        css.load_from_string(`.magma-marked marks indicator {
            min-height: 9px; min-width: 2px; background-color: alpha(currentColor, 0.7); }`);
        Gtk.StyleContext.add_provider_for_display(window.get_display(), css,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
        window.connect('close-request', () =>
            Gtk.StyleContext.remove_provider_for_display(window.get_display(), css));
        const page = new Adw.PreferencesPage();
        const handlers = [];
        page.add(this._styleGroup(settings, handlers));
        page.add(this._positionGroup(settings, handlers));
        page.add(this._colourGroup(settings, handlers));
        window.add(page);
        // The settings object can outlive the window's widgets.
        window.connect('close-request', () => handlers.forEach(id => settings.disconnect(id)));
    }

    // A list to pick one of `choices`, [id, label] pairs, for a string key.
    _choice(settings, handlers, key, title, choices, chosen = id => settings.set_string(key, id)) {
        const row = new Adw.ComboRow({
            title,
            model: Gtk.StringList.new(choices.map(([, label]) => label)),
        });
        const show = () => {
            row.selected = Math.max(0, choices.findIndex(([id]) => id === settings.get_string(key)));
        };
        show();
        row.connect('notify::selected', () => {
            if (choices[row.selected][0] !== settings.get_string(key))
                chosen(choices[row.selected][0]);
        });
        handlers.push(settings.connect(`changed::${key}`, show));
        return row;
    }

    _styleGroup(settings, handlers) {
        const group = new Adw.PreferencesGroup();
        group.add(this._choice(settings, handlers, 'style', _('Style'),
            STYLES.map(([id, label]) => [id, label()])));
        const hide = new Adw.SwitchRow({
            title: _('Hide when silent'),
            subtitle: _('Shows nothing while nothing plays, after a moment of quiet'),
        });
        settings.bind('hide-when-silent', hide, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(hide);
        return group;
    }

    _positionGroup(settings, handlers) {
        const group = new Adw.PreferencesGroup({title: _('Position')});
        const rows = {};

        // A new direction always starts from its edge: the root line goes
        // back onto the edge it grows away from, keeping its width, and from
        // there it can be moved again. Turning between up/down and
        // left/right, it is also centred along its new edge.
        rows.direction = this._choice(settings, handlers, 'direction', _('Direction'),
            [['up', _('Up')], ['down', _('Down')], ['left', _('Left')], ['right', _('Right')]],
            direction => {
                const [oldKey] = STANDS_ON[settings.get_string('direction')];
                const [key, value] = STANDS_ON[direction];
                if (key !== oldKey)
                    settings.set_double(oldKey, 0.5);
                settings.set_double(key, value);
                settings.set_string('direction', direction);
            });

        // Pinned, the line stays on its edge whatever the screen size, and
        // only the slider along the edge shows. Let go, it starts from the
        // edge and the slider away from it shows too.
        rows.pinned = new Adw.SwitchRow({
            title: _('Stand on the edge'),
            subtitle: _('Off: place the root line anywhere on the screen'),
        });
        settings.bind('pinned', rows.pinned, 'active', Gio.SettingsBindFlags.DEFAULT);
        rows.pinned.connect('notify::active', () => {
            const [key, value] = STANDS_ON[settings.get_string('direction')];
            settings.set_double(key, value);
        });

        rows['soft-ends'] = new Adw.SwitchRow({
            title: _('Soft ends'),
            subtitle: _('Ease down to nothing at both ends'),
        });
        settings.bind('soft-ends', rows['soft-ends'], 'active', Gio.SettingsBindFlags.DEFAULT);

        // Sliders bound to the settings both ways, so each change shows on
        // the desktop as it is made.
        // Each has a mark at its default (the middle for most, the bottom
        // for the root line's Up and down) and snaps onto it when dragged close, so it is easy to get
        // back. One width for all, so the marks line up.
        const slider = (key, title, lower, upper) => {
            const scale = new Gtk.Scale({
                adjustment: new Gtk.Adjustment({lower, upper, step_increment: 0.01, page_increment: 0.1}),
                draw_value: false, valign: Gtk.Align.CENTER,
                width_request: 300,
            });
            const mark = settings.get_default_value(key).unpack();
            // Above and below: the knob covers the middle while it sits on the default
            scale.add_mark(mark, Gtk.PositionType.TOP, null);
            scale.add_mark(mark, Gtk.PositionType.BOTTOM, null);
            scale.add_css_class('magma-marked');
            const snap = (upper - lower) * 0.02;
            scale.connect('change-value', (_scale, _scroll, value) => {
                if (Math.abs(value - mark) >= snap)
                    return false;
                scale.adjustment.value = mark;
                return true;
            });
            settings.bind(key, scale.adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);
            const row = new Adw.ActionRow({title});
            row.add_suffix(scale);
            rows[key] = row;
        };
        slider('height', _('Height'), 0.1, 1);
        slider('width', _('Width'), 0.1, 1);
        slider('root-x', _('Across'), 0, 1);
        slider('root-y', _('Up and down'), 0, 1);
        slider('position-x', _('Across'), 0, 1);
        slider('position-y', _('Up and down'), 0, 1);
        slider('scale', _('Size'), 0.25, 2);

        for (const key of ['direction', 'pinned', 'soft-ends', 'width', 'height', 'root-x', 'root-y', 'position-x', 'position-y', 'scale'])
            group.add(rows[key]);
        const showRows = () => {
            const style = settings.get_string('style');
            for (const [key, styles] of Object.entries(POSITION))
                rows[key].visible = styles.includes(style);
            // Pinned, the coordinate away from the edge is not used.
            if (settings.get_boolean('pinned'))
                rows[STANDS_ON[settings.get_string('direction')][0]].visible = false;
        };
        showRows();
        for (const key of ['style', 'direction', 'pinned'])
            handlers.push(settings.connect(`changed::${key}`, showRows));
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
