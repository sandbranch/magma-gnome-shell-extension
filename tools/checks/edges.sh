# tools/try-shell tools/checks/edges.sh
# Bars and graph on every edge, half as long as the edge and a quarter of the
# way along it: the drawing must land there. Then the preferences, with the
# rows for the left edge.
OUT=${OUT:-/tmp}
# The box around everything drawn below the top bar, as fractions of the
# screen: left top right bottom
drawn() {
    python3 -c "
from PIL import Image, ImageChops
import sys
a, b = (Image.open(f).convert('RGB') for f in sys.argv[1:])
top = 40
d = ImageChops.difference(a.crop((0, top, a.width, a.height)), b.crop((0, top, a.width, a.height)))
box = d.convert('L').point(lambda v: 255 if v > 8 else 0).getbbox()
if not box:
    print('none'); sys.exit()
l, t, r, bt = box
print('%.2f %.2f %.2f %.2f' % (l / a.width, (t + top) / a.height, r / a.width, (bt + top) / a.height))" "$1" "$2"
}
sleep 6
shell_eval "Main.extensionManager.disableExtension('$UUID')" >/dev/null
sleep 2
shell_shot "$OUT/edges-none.png"
shell_eval "Main.extensionManager.enableExtension('$UUID')" >/dev/null
sleep 6
magma_set length 0.5
magma_set position-x 0.25
magma_set position-y 0.25
magma_set height 0.3
for style in bars graph; do
    magma_set style $style
    for edge in bottom top left right; do
        magma_set edge $edge
        sleep 2
        shell_shot "$OUT/edges-$style-$edge.png"
        box=$(drawn "$OUT/edges-none.png" "$OUT/edges-$style-$edge.png")
        # Along the edge: from 0 to 0.5 of it (a quarter either side of 0.25),
        # and out from the edge by at most the height setting
        ok=$(echo "$box" | E=$edge python3 -c "
import os, sys
w = sys.stdin.read().split()
if w == ['none']: print(False); sys.exit()
l, t, r, b = map(float, w)
e = os.environ['E']
near = lambda a, b: abs(a - b) < 0.06
print({
    'bottom': near(l, 0) and r < 0.53 and b > 0.95 and t > 0.6,
    'top': near(l, 0) and r < 0.53 and t < 0.1 and b < 0.45,
    'left': l < 0.02 and r < 0.33 and near(t, 0.04) and b < 0.53,
    'right': r > 0.98 and l > 0.67 and near(t, 0.04) and b < 0.53,
}[e])")
        [ "$ok" = True ] && echo "PASS  $style on the $edge edge: $box" || echo "FAIL  $style on the $edge edge: $box"
    done
done
magma_set style bars
magma_set edge left
shell_eval "Main.extensionManager.openExtensionPrefs('$UUID', '', {})" >/dev/null
sleep 6
shell_shot "$OUT/edges-prefs.png"
echo "--- renderer and shell errors:"
shell_log | grep -E "JS ERROR|Gjs-CRITICAL|CRITICAL|magma-renderer" | head -20
