# tools/try-shell tools/checks/silence.sh
# CPU of the renderer and the shell for every style, with sound and in
# silence, and hide-when-silent: with it on, nothing is left on the screen
# after a moment of quiet, and sound brings the drawing straight back.
# Silence is a second null sink that nothing plays into.
OUT=${OUT:-/tmp}
hz=$(getconf CLK_TCK)
cpu() { awk '{print $14 + $15}' /proc/$1/stat; }
quiet=magma-quiet-sink
pw-cli create-node adapter "{ factory.name=support.null-audio-sink node.name=$quiet
    media.class=Audio/Sink object.linger=true priority.session=0 priority.driver=0
    audio.position=[FL FR] }" >/dev/null
quiet_id=$(pw-dump | python3 -c "import json,sys; print(next(o['id'] for o in json.load(sys.stdin)
    if o.get('info',{}).get('props',{}).get('node.name') == '$quiet'))")
sleep 8
rpid=$(pgrep -n -f magma-renderer.js)
spid=$(pgrep -n -f "wayland-display magma-test")
measure() {
    local r0 s0 r1 s1
    r0=$(cpu $rpid); s0=$(cpu $spid); sleep 10; r1=$(cpu $rpid); s1=$(cpu $spid)
    echo "renderer $(( (r1 - r0) * 100 / hz / 10 ))%, shell $(( (s1 - s0) * 100 / hz / 10 ))%"
}
# Pixels below the top bar that differ between two screenshots
differ() {
    python3 -c "
from PIL import Image, ImageChops
import sys
a, b = (Image.open(f).convert('RGB') for f in sys.argv[1:])
box = (0, 40, a.width, a.height)
d = ImageChops.difference(a.crop(box), b.crop(box)).convert('L').point(lambda v: 255 if v > 8 else 0)
print(d.histogram()[255])" "$1" "$2"
}

echo "--- CPU, one core = 100% ($(nproc) threads), load $(cut -d' ' -f1 /proc/loadavg)"
for style in bars graph wave radial circle; do
    magma_set style $style
    magma_set sink "$SINK"
    sleep 3
    echo "$style, sound:   $(measure)"
    magma_set sink $quiet
    sleep 3
    echo "$style, silence: $(measure)"
done

echo "--- hide-when-silent"
shell_eval "Main.extensionManager.disableExtension('$UUID')" >/dev/null
sleep 2
shell_shot "$OUT/magma-none.png"
shell_eval "Main.extensionManager.enableExtension('$UUID')" >/dev/null
sleep 6
rpid=$(pgrep -n -f magma-renderer.js)
for style in radial circle wave; do
    magma_set style $style
    magma_set hide-when-silent false
    magma_set sink $quiet
    sleep 4
    shell_shot "$OUT/magma-$style-rest.png"
    magma_set hide-when-silent true
    sleep 1
    shell_shot "$OUT/magma-$style-fading.png"
    sleep 3
    shell_shot "$OUT/magma-$style-hidden.png"
    rest=$(differ "$OUT/magma-none.png" "$OUT/magma-$style-rest.png")
    hidden=$(differ "$OUT/magma-none.png" "$OUT/magma-$style-hidden.png")
    echo "$style: off, silent: $rest px drawn; on, silent: $hidden px drawn"
    [ "$rest" -gt 0 ] && [ "$hidden" = 0 ] && echo "PASS  $style hides in silence" || echo "FAIL  $style hides in silence"
    echo "$style, hidden: $(measure)"
    magma_set sink "$SINK"
    sleep 0.5
    shell_shot "$OUT/magma-$style-back.png"
    back=$(differ "$OUT/magma-none.png" "$OUT/magma-$style-back.png")
    [ "$back" -gt 0 ] && echo "PASS  $style comes back with sound ($back px)" || echo "FAIL  $style comes back with sound"
done
magma_set hide-when-silent false
pw-cli destroy $quiet_id >/dev/null
echo "--- renderer and shell errors:"
shell_log | grep -E "JS ERROR|Gjs-CRITICAL|CRITICAL|magma-renderer" | head -20
