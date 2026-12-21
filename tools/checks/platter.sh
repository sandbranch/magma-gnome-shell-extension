# MAGMA_WITH_DING=1 MAGMA_WITH_PLATTER=1 tools/try-shell tools/checks/platter.sh
# Platter's desktop widget lives in the window group just above DING. Mutter
# re-sorts that group when a window opens if the window actors are out of
# its stacking order, and the widget then lands above every window. Magma
# used to cause that by moving its actor rather than its window.
where() { shell_eval "global.window_group.get_children().map(a => a.get_meta_window?.() ? a.meta_window.title || a.meta_window.get_wm_class() : a.constructor.name).join(' | ')"; }
widget_above_a_window() {
    shell_eval "(() => { const c = global.window_group.get_children(); const w = c.findIndex(a => a.constructor.name.includes('Platter')); return c.slice(0, w).some(a => a.visible && a.get_meta_window?.() && a.meta_window.get_window_type() === Meta.WindowType.NORMAL); })()"
}
sleep 8
echo "Platter state: $(shell_eval "Main.extensionManager.lookup('platter@sandbranch.github.io').state") (1 is active)"
echo "at start: $(where)"
# At login DING can be up before Magma, and Magma restarts after DING on any
# update or settings reload: then Mutter's stack has Magma above DING.
shell_eval "Main.extensionManager.disableExtension('$UUID')" >/dev/null; sleep 2
shell_eval "Main.extensionManager.enableExtension('$UUID')" >/dev/null; sleep 4
echo "Magma restarted: $(where)"
echo "Mutter's stack: $(shell_eval "global.display.sort_windows_by_stacking(global.display.list_all_windows()).map(w => w.title).join(' | ')")"
fails=0
for app in gnome-calculator; do
    $app >/dev/null 2>&1 &
    apps="${apps:-} $!"
    sleep 4
    echo "after opening $app: $(where)"
    case "$(widget_above_a_window)" in
        *"'true'"*) echo "FAIL: Platter's widget is above a window"; fails=$((fails + 1)) ;;
        *"'false'"*) echo "ok: widget below the windows" ;;
        *) echo "FAIL: could not tell"; fails=$((fails + 1)) ;;
    esac
done
check() {
    case "$(widget_above_a_window)" in
        *"'true'"*) echo "FAIL: Platter's widget is above a window"; fails=$((fails + 1)) ;;
        *"'false'"*) echo "ok: widget below the windows" ;;
        *) echo "FAIL: could not tell"; fails=$((fails + 1)) ;;
    esac
}
# The end of a workspace switch re-sorts the group too, with no 'restacked'
# after it, so nothing puts the widget back until the next restack.
for ws in 1 0; do
    shell_eval "global.workspace_manager.get_workspace_by_index($ws).activate(global.get_current_time())" >/dev/null
    sleep 3
    echo "on workspace $ws: $(where)"
    check
done
echo "--- shell log, JS errors:"
shell_log | grep -iE "JS ERROR|Gjs-CRITICAL" | head -10
kill $apps 2>/dev/null || true
echo "platter check: $fails failures"
