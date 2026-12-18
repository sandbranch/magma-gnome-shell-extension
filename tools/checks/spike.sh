# tools/try-shell tools/checks/spike.sh   (MAGMA_WITH_DING=1 for Ubuntu's icons)
# Where the window sits, what it costs, where clicks go, both styles, silence.
OUT=${OUT:-/tmp}
EXT="Main.extensionManager.lookup('$UUID')"
hz=$(getconf CLK_TCK)
cpu() { awk '{print $14 + $15}' /proc/$1/stat; }
order() { shell_eval "global.window_group.get_children().filter(a => a.get_meta_window?.()).map(a => a.meta_window.title + ':' + a.meta_window.get_window_type()).join(' | ')"; }
sleep 8
echo "state: $(shell_eval "$EXT.state") (1 is active)"
echo "stack, bottom to top: $(order)"
echo "Alt+Tab: [$(shell_eval "global.display.get_tab_list(Meta.TabList.NORMAL, null).map(w => w.title).join(',')")]"
echo "frame: $(shell_eval "(() => { const w = global.get_window_actors().map(a => a.meta_window).find(w => w.title === 'Magma'); const r = w.get_frame_rect(); return r.x + ',' + r.y + ' ' + r.width + 'x' + r.height; })()")"
echo "click at (640,700) lands on: $(shell_eval "(() => { const a = global.stage.get_actor_at_pos(imports.gi.Clutter.PickMode.REACTIVE, 640, 700); let p = a; while (p && !p.get_meta_window?.()) p = p.get_parent(); return a.constructor.name + (p ? ' in ' + p.meta_window.title : ''); })()")"
shell_pid=$(pgrep -n -f "wayland-display magma-test"); rpid=$(pgrep -n -f magma-renderer.js)
s0=$(cpu $shell_pid); r0=$(cpu $rpid); sleep 10; s1=$(cpu $shell_pid); r1=$(cpu $rpid)
echo "CPU over 10 s: shell $(( (s1 - s0) * 100 / hz / 10 ))%, renderer $(( (r1 - r0) * 100 / hz / 10 ))%, renderer RSS $(awk '/VmRSS/ {print $2/1024 " MB"}' /proc/$rpid/status)"
shell_shot "$OUT/magma-bars.png"
shell_eval "$EXT.stateObj._settings.set_string('style', 'radial')" >/dev/null
sleep 5
echo "after switching to radial: renderers running $(pgrep -fc magma-renderer.js), stack $(order)"
shell_shot "$OUT/magma-radial.png"
# Silence: pause the test signal; the renderer should stop drawing.
sound=$(pgrep -n -f "pipewiresink target-object=$SINK")
rpid=$(pgrep -n -f magma-renderer.js)
kill -STOP $sound; sleep 4
r0=$(cpu $rpid); sleep 6; r1=$(cpu $rpid)
echo "renderer CPU in silence: $(( (r1 - r0) * 100 / hz / 6 ))%"
kill -CONT $sound; sleep 2
r0=$(cpu $rpid); sleep 6; r1=$(cpu $rpid)
echo "renderer CPU with sound again: $(( (r1 - r0) * 100 / hz / 6 ))%"
shell_shot "$OUT/magma-radial-again.png"
shell_eval "Main.extensionManager.disableExtension('$UUID')" >/dev/null
sleep 2
echo "after disable: renderers running $(pgrep -fc magma-renderer.js || true)"
echo "--- shell log, Magma lines and JS errors:"
shell_log | grep -iE "magma|JS ERROR|Gjs-CRITICAL" | grep -v "^$" | head -20
