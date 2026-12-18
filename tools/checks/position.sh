# tools/try-shell tools/checks/position.sh
# Each position setting moves the drawing, live, without a restart.
OUT=${OUT:-/tmp}
sleep 8
rpid=$(pgrep -n -f magma-renderer.js)
shot() { sleep 2; shell_shot "$OUT/magma-$1.png"; echo "$1: renderer the same: $([ "$(pgrep -n -f magma-renderer.js)" = "$rpid" ] && echo yes || echo no)"; }
magma_set direction down; magma_set root-y 0; magma_set height 0.3; shot bars-top
magma_set style graph; shot graph-top
magma_set style radial; magma_set position-x 0.2; magma_set position-y 0.3; magma_set scale 0.6; shot radial-corner
magma_set style circle; magma_set position-x 0.75; magma_set position-y 0.7; magma_set scale 1.4; shot circle-large
magma_set style wave; magma_set position-y 0.8; magma_set height 0.2; shot wave-low
echo "--- errors:"; shell_log | grep -E "JS ERROR|Gjs-CRITICAL|Gtk-CRITICAL" | head
