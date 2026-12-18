# tools/try-shell tools/checks/directions.sh
# Bars and graph grow from a root line placed anywhere: half the screen wide,
# its middle at 40% across and 60% down, growing each way. The drawing must
# land on the right side of that point and reach no further than the height
# setting. Then the same pinned: the root line stands on the edge its
# direction grows away from, whatever root-x and root-y say. Then the
# preferences, with the rows for bars.
OUT=${OUT:-/tmp}
# The box around everything drawn below the top bar, in screen pixels:
# left top right bottom, plus the screen size
drawn() {
    python3 -c "
from PIL import Image, ImageChops
import sys
a, b = (Image.open(f).convert('RGB') for f in sys.argv[1:3])
top = int(sys.argv[3])
d = ImageChops.difference(a.crop((0, top, a.width, a.height)), b.crop((0, top, a.width, a.height)))
box = d.convert('L').point(lambda v: 255 if v > 8 else 0).getbbox()
if not box:
    print('none'); sys.exit()
l, t, r, bt = box
print(l, t + top, r, bt + top, a.width, a.height)" "$1" "$2" "$TOP"
}
sleep 6
shell_eval "Main.extensionManager.disableExtension('$UUID')" >/dev/null
sleep 2
shell_shot "$OUT/directions-none.png"
shell_eval "Main.extensionManager.enableExtension('$UUID')" >/dev/null
sleep 6
area=$(shell_eval "(a => [a.x, a.y, a.width, a.height].join(' '))(Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex))" | sed "s/.*'\(.*\)'.*/\1/; s/\"//g")
echo "work area: $area"
TOP=${area#* }; TOP=${TOP%% *}   # the top bar is left out of the comparison
magma_set width 0.5
magma_set root-x 0.4
magma_set root-y 0.6
magma_set height 0.3
for pinned in false true; do
magma_set pinned $pinned
for style in bars graph; do
    magma_set style $style
    for direction in up down left right; do
        magma_set direction $direction
        sleep 2
        name=$style-$direction
        [ $pinned = false ] || name=$name-pinned
        shell_shot "$OUT/directions-$name.png"
        box=$(drawn "$OUT/directions-none.png" "$OUT/directions-$name.png")
        ok=$(echo "$box" | D=$direction P=$pinned AREA="$area" python3 -c "
import os, sys
w = sys.stdin.read().split()
if w == ['none']: print(False); sys.exit()
l, t, r, b = map(int, w[:4])
ax, ay, aw, ah = map(int, os.environ['AREA'].split())
d = os.environ['D']
# The root point: free, as set; pinned, on the edge it grows away from.
rx, ry = 0.4, 0.6
if os.environ['P'] == 'true':
    rx, ry = {'up': (rx, 1), 'down': (rx, 0), 'left': (1, ry), 'right': (0, ry)}[d]
x, y = ax + rx * aw, ay + ry * ah
near = lambda p, q: abs(p - q) <= 4
inside = lambda lo, hi, a, b: a >= lo - 4 and b <= hi + 4
print({
    # Grows away from the root line, no further than the height setting,
    # and stays within half the screen along the line, around the root.
    'up': near(b, y) and t >= y - 0.3 * ah - 4 and inside(x - aw / 4, x + aw / 4, l, r),
    'down': near(t, y) and b <= y + 0.3 * ah + 4 and inside(x - aw / 4, x + aw / 4, l, r),
    'left': near(r, x) and l >= x - 0.3 * aw - 4 and inside(y - ah / 4, y + ah / 4, t, b),
    'right': near(l, x) and r <= x + 0.3 * aw + 4 and inside(y - ah / 4, y + ah / 4, t, b),
}[d])" || echo error)
        [ "$ok" = True ] && echo "PASS  $name: $box" || echo "FAIL  $name: $box"
    done
done
done
magma_set style bars
magma_set pinned false
magma_set direction left
shell_eval "Main.extensionManager.openExtensionPrefs('$UUID', '', {})" >/dev/null
sleep 6
shell_shot "$OUT/directions-prefs.png"
echo "--- renderer and shell errors:"
shell_log | grep -E "JS ERROR|Gjs-CRITICAL|CRITICAL|magma-renderer" | head -20
