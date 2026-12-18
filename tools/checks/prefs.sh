# tools/try-shell tools/checks/prefs.sh
# Opens the preferences in the nested shell; they follow settings changed
# elsewhere, palette included.
OUT=${OUT:-/tmp}
sleep 6
shell_eval "Main.extensionManager.openExtensionPrefs('$UUID', '', {})" >/dev/null
sleep 6
echo "windows: $(shell_eval "global.get_window_actors().map(a => a.meta_window.title + ':' + a.meta_window.get_wm_class()).join(' | ')")"
shell_shot "$OUT/magma-prefs.png"
magma_set style circle
magma_set colors "['#123456', '#e0506b', '#fdc47d']"
sleep 2
shell_shot "$OUT/magma-prefs-custom.png"
echo "--- errors:"
shell_log | grep -iE "JS ERROR|Gjs-CRITICAL|magma.*error|prefs" | head -20
