# tools/try-shell tools/checks/styles.sh
# Every style and a palette change, live, with a screenshot of each.
OUT=${OUT:-/tmp}
hz=$(getconf CLK_TCK)
cpu() { awk '{print $14 + $15}' /proc/$1/stat; }
sleep 8
rpid=$(pgrep -n -f magma-renderer.js)
for style in bars graph wave radial circle; do
    magma_set style $style
    sleep 3
    r0=$(cpu $rpid); sleep 5; r1=$(cpu $rpid)
    echo "$style: renderer $(( (r1 - r0) * 100 / hz / 5 ))%, still the same process: $([ "$(pgrep -n -f magma-renderer.js)" = "$rpid" ] && echo yes || echo no)"
    shell_shot "$OUT/magma-$style.png"
done
magma_set colors "['#1c3f8c', '#2a9db5', '#b8f2e6']"
magma_set style bars
sleep 2
shell_shot "$OUT/magma-ocean.png"
echo "--- renderer and shell errors:"
shell_log | grep -E "JS ERROR|Gjs-CRITICAL|CRITICAL|magma-renderer" | head -20
