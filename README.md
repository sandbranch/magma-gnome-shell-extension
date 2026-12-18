# Magma

An audio visualiser for GNOME, on your desktop, behind your windows.

Whatever your computer plays rises out of the wallpaper: a row of thin bars
along the bottom of the screen, or a ring around the middle. Bars jump with
each beat and fall back under gravity. It sits below every window and below
your desktop icons, stays out of Alt+Tab and the overview, and lets clicks
through to the desktop.

**Early work.** Magma runs on GNOME Shell 50 and is not yet on
extensions.gnome.org.

## The microphone indicator

GNOME lights the microphone icon in the top bar whenever any app records
audio. To see what you are playing, Magma has to record it, so it would light
that icon all the time, although it never listens to a microphone.

So Magma keeps the icon off when Magma is the only thing recording. The rules:

- **Magma only ever records an output.** Its capture stream reads what a
  sound output is playing; the code that opens it allows nothing else.
- **Only Magma's own stream is left out.** If any other app is recording,
  anything at all, the icon comes on exactly as it would without Magma.
- **Only while Magma is on.** Turn the extension off and GNOME's own
  behaviour is back unchanged.

Magma recognises its stream by its application id, the same way GNOME itself
leaves out its sound settings and pavucontrol, which also only read levels.
Like GNOME's own exceptions, an application id is something a program states
about itself.

## Install from source

Needs `gnome-extensions` (part of GNOME Shell) and `make`.

```sh
git clone https://github.com/sandbranch/magma-gnome-shell-extension.git
cd magma-gnome-shell-extension
make install
```

Log out and back in, then enable it in Extensions. Choose the style with:

```sh
gsettings --schemadir ~/.local/share/gnome-shell/extensions/magma@sandbranch.github.io/schemas \
    set org.gnome.shell.extensions.magma style radial
```

## How it works

The listening and drawing run in their own process, a GJS script using
GStreamer and GTK 4, so a fault there cannot take your desktop down and
nothing inside GNOME Shell runs on every frame. The extension starts that
process and places its window on the desktop.

## Thanks

Magma is a new program in the spirit of [GLava](https://github.com/jarcode-foss/glava),
the OpenGL audio visualiser that used to sit on X11 desktops: its styles,
its gravity and its smoothing. It contains no GLava code.

## Licence

GPL-3.0-or-later. See [LICENSE](LICENSE).
