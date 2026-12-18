#!/bin/sh
# Install Magma, the GNOME Shell extension, for the current user:
#
#   curl -fsSL https://sandbranch.github.io/magma-gnome-shell-extension/install.sh | sh
#
# Downloads the latest release from GitHub, installs it with gnome-extensions,
# and turns it on from the next login. Nothing needs root. To remove it:
#   gnome-extensions uninstall magma@sandbranch.github.io
set -eu

uuid=magma@sandbranch.github.io
repo=sandbranch/magma-gnome-shell-extension

say() { printf '%s\n' "$*"; }
fail() { say "Magma: $*" >&2; exit 1; }

command -v gnome-extensions >/dev/null 2>&1 ||
    fail "gnome-extensions was not found. Magma needs GNOME Shell 50."
command -v curl >/dev/null 2>&1 || fail "curl was not found."

shell=$(gnome-shell --version 2>/dev/null | grep -o '[0-9][0-9]*' | head -1 || true)
case "$shell" in
    50) ;;
    "") say "Could not tell which GNOME Shell this is; installing anyway." ;;
    *) fail "this is GNOME Shell $shell, and Magma supports 50." ;;
esac

# The drawing runs in its own GJS process, which needs GStreamer's app
# library and PipeWire plugin; GNOME Shell does not always bring them.
found() {
    for dir in /usr/lib64 /usr/lib /usr/lib/*-linux-gnu*; do
        [ -e "$dir/$1" ] && return 0
    done
    return 1
}
missing=""
found girepository-1.0/GstApp-1.0.typelib && found gstreamer-1.0/libgstapp.so &&
    found gstreamer-1.0/libgstaudioconvert.so || missing="base"
found gstreamer-1.0/libgstpipewire.so || missing="$missing pipewire"
if [ -n "$missing" ]; then
    say "Magma needs a few GStreamer packages that are not installed yet:"
    if command -v apt >/dev/null 2>&1; then
        say "  sudo apt install gir1.2-gst-plugins-base-1.0 gstreamer1.0-plugins-base gstreamer1.0-pipewire"
    elif command -v dnf >/dev/null 2>&1; then
        say "  sudo dnf install gstreamer1-plugins-base pipewire-gstreamer"
    elif command -v pacman >/dev/null 2>&1; then
        say "  sudo pacman -S gst-plugins-base-libs gst-plugin-pipewire"
    else
        say "  GStreamer's base plugins with their introspection data, and its PipeWire plugin."
    fi
    say "Installing Magma anyway; it starts drawing once they are there."
    say ""
fi

url=$(curl -fsSL "https://api.github.com/repos/$repo/releases/latest" |
    grep -o '"browser_download_url": *"[^"]*\.shell-extension\.zip"' |
    head -1 | sed 's/.*"\(https[^"]*\)"/\1/')
[ -n "$url" ] || fail "could not find the latest release on GitHub."

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
say "Downloading ${url##*/}"
curl -fsSL -o "$dir/magma.shell-extension.zip" "$url"
gnome-extensions install --force "$dir/magma.shell-extension.zip"

# gnome-extensions enable only knows extensions the running shell has loaded,
# and a new one is loaded at the next login. Adding it to the enabled list
# directly is what enable does, and works now.
enabled=$(gsettings get org.gnome.shell enabled-extensions)
case "$enabled" in
    *"'$uuid'"*) ;;
    "@as []"|"[]") gsettings set org.gnome.shell enabled-extensions "['$uuid']" ;;
    *) gsettings set org.gnome.shell enabled-extensions "${enabled%]}, '$uuid']" ;;
esac

say ""
say "Magma is installed. Log out and back in to start it, then play some music."
say "Change its style and colours with: gnome-extensions prefs $uuid"
