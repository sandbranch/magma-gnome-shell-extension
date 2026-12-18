# Magma

<p align="center"><img src="docs/assets/media/bars.webp" width="720" alt="Magma's bars rising from the bottom of a GNOME desktop with a starry night wallpaper, behind a Text Editor window and a Calculator"></p>

**Magma draws whatever your computer is playing as a moving spectrum on your
GNOME desktop, underneath your windows.**

Music, a video, a call: if it comes out of your speakers, it rises out of the
wallpaper. Your windows stay on top, your desktop icons stay clickable, and
Magma stays out of Alt+Tab and the overview. It doesn't help you get anything
done. It makes the desktop look like it's listening.

For years [GLava](https://github.com/jarcode-foss/glava) did this on Linux,
and it was lovely. GLava needs X11, though, and GNOME on Wayland won't let an
ordinary program keep its window under all the others: only GNOME Shell
itself can. Magma is a new visualiser built around that rule, with a small
Shell extension that holds its window down where it belongs.

**[See it running in your browser](https://sandbranch.github.io/magma-gnome-shell-extension/)**.
The page runs Magma's own drawing code, so you can try every style and
colour before you install anything.

## Five styles

| | |
|---|---|
| <img src="docs/assets/media/bars.webp" width="400" alt="Bars"> | **Bars.** One thin bar per pitch, bass on the left, standing on the bottom of the screen or hanging from the top. |
| <img src="docs/assets/media/graph.webp" width="400" alt="Graph"> | **Graph.** The same spectrum as one filled hillside, outlined in its brightest colour. |
| <img src="docs/assets/media/wave.webp" width="400" alt="Wave"> | **Wave.** The sound wave itself. Each frame starts where the wave crosses zero going up, so a steady note stands still instead of crawling. |
| <img src="docs/assets/media/radial.webp" width="400" alt="Radial"> | **Radial.** A ring of bars, bass at the bottom and treble at the top, mirrored left and right. |
| <img src="docs/assets/media/circle.webp" width="400" alt="Circle"> | **Circle.** One outline that swells with the sound. |

All five are screen recordings of Magma in GNOME Shell 50, playing a short
loop made for the website.

## Install

You need GNOME Shell 50. Magma isn't on extensions.gnome.org yet; until it
is, any of these works.

### One line in a terminal

```sh
curl -fsSL https://sandbranch.github.io/magma-gnome-shell-extension/install.sh | sh
```

It downloads the latest release, installs it for you alone (no password)
and turns it on. If your system is missing something Magma needs, it says
which package to install. Then **log out and back in**: GNOME Shell only
picks up new extensions in a fresh session. Running the same line again
updates Magma. [The script](docs/install.sh) is short if you'd like to read
it first.

### A .deb for Ubuntu and Debian

Download `gnome-shell-extension-magma_…_all.deb` from the [latest
release](https://github.com/sandbranch/magma-gnome-shell-extension/releases/latest)
and open it with your software installer, or:

```sh
sudo apt install ./gnome-shell-extension-magma_*_all.deb
```

That installs Magma for every user on the computer, along with anything it
needs. Log out and back in, then turn it on in the **Extensions** app.

### From source

```sh
git clone https://github.com/sandbranch/magma-gnome-shell-extension.git
cd magma-gnome-shell-extension
make install
```

Then log out and back in, and turn it on in **Extensions**.

### What it needs

Magma draws in a GTK 4 program and listens through GStreamer and PipeWire.
GNOME Shell brings most of that with it, and the .deb installs the rest by
itself. With the other two ways, make sure of these:

```sh
sudo apt install gir1.2-gst-plugins-base-1.0 gstreamer1.0-plugins-base gstreamer1.0-pipewire   # Debian, Ubuntu
sudo dnf install gstreamer1-plugins-base pipewire-gstreamer                                    # Fedora
sudo pacman -S gst-plugins-base-libs gst-plugin-pipewire                                       # Arch
```

## Settings

Open them with the cog next to Magma in **Extensions**, or with
`gnome-extensions prefs magma@sandbranch.github.io`. Every change shows on
the desktop as you make it.

- **Style:** bars, graph, wave, radial or circle.
- **Position:** bars and graph grow up, down, left or right from a line
  you place anywhere on the screen, as wide and as tall as you like. By
  default they stand on the bottom edge. Radial and circle go anywhere on
  the screen, at any size. The wave sits at any height.
- **Colours:** three, from the root of the drawing to its tip. Pick your own
  or start from a palette: Magma, Ocean, Forest, Ice or Mono.

## The microphone icon

GNOME shows a microphone icon in the top bar whenever any program records
sound. To see what you're playing, Magma has to record it, so the icon would
be on all day, even though Magma never listens to a microphone.

So Magma keeps the icon off when Magma is the only thing recording:

- **Magma only ever records an output.** Its stream reads what your speakers
  or headphones are playing, and the code that opens it allows nothing else.
- **Only Magma's own stream is left out.** If any other program records
  anything, the icon comes on exactly as it would without Magma.
- **Only while Magma is on.** Turn it off and GNOME behaves as before.

Magma recognises its stream by its application id, the same way GNOME already
leaves out its own Sound settings and pavucontrol, which also only read
levels. An application id is something a program says about itself, so this
is the same trust GNOME's own exceptions rely on.

## Things to know

- **It costs some CPU while music plays.** In a test session on a Ryzen 9
  5900X, the drawing process used between a tenth and a quarter of one core,
  depending on the style. When the sound stops, it stops drawing and uses
  almost nothing. Those numbers came from a busy machine; careful ones are
  still to do.
- **It draws on your main screen only.** Other monitors show the plain
  wallpaper.
- **It isn't in the overview.** The overview shows the wallpaper without
  Magma.
- **Big settings can run off the edge.** A large circle placed low goes past
  the bottom of the screen; Magma doesn't stop you.
- **It listens to your default output.** Whatever is chosen as the output in
  **Settings → Sound** is what Magma shows.
- **If the drawing process stops, it stays stopped.** Turn Magma off and on
  in **Extensions** to start it again.

## When something's off

**Nothing moves.** Check that sound is playing through the output chosen in
**Settings → Sound**. Magma only draws while something is audible, so a
silent desktop is normal.

**Magma isn't there after installing.** Log out and back in. GNOME Shell
never loads a new extension into a running session.

**It covers my desktop icons.** It shouldn't: Magma puts itself under
Desktop Icons NG every time the windows are restacked. If you see it, please
[open an issue](https://github.com/sandbranch/magma-gnome-shell-extension/issues)
with your GNOME version and which desktop icons extension you use.

**The microphone icon is on.** Something besides Magma is recording.

## How it works

The listening and drawing happen in their own process, a GJS program using
GStreamer and GTK 4. If it crashes, your desktop doesn't, and GNOME Shell
itself does no work per frame. The extension starts that process, marks its
window as part of the desktop, and keeps it below everything else.

Levels are spaced by pitch from 30 Hz to 16 kHz, so every octave gets the
same width. They jump up with each beat and fall back under gravity.

## Thanks

To [GLava](https://github.com/jarcode-foss/glava) and its contributors. Its
bars, graph, wave, radial and circle, its gravity and its smoothing set out
what a desktop visualiser should feel like. Magma is a new program and
contains no GLava code.

The wallpaper in the recordings is *Winter Grand Triangle* by Hajime Mizuno,
from Ubuntu's wallpaper contest, under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## Licence

GPL-3.0-or-later. See [LICENSE](LICENSE).
