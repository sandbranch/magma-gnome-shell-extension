# tools/try-shell tools/checks/mic-indicator.sh
# The microphone indicator stays off while Magma is the only stream recording,
# and comes on as usual for anything else.
EXT="Main.extensionManager.lookup('$UUID')"
lit() { shell_eval "Main.panel.statusArea.quickSettings._volumeInput._indicator.visible" | grep -o "true'\|false'" | tr -d "'"; }
streams() { shell_eval "(async () => (await import('resource:///org/gnome/shell/ui/status/volume.js')).getMixerControl().get_source_outputs().map(s => s.get_application_id() ?? s.name).join(','))()" | sed "s/^(true, '\"\(.*\)\"')$/\1/"; }
# Without audio caps downstream, pipewiresrc reports "target not found".
other() {
    gst-launch-1.0 -q pipewiresrc client-name=other-recorder \
        target-object=$SINK stream-properties="props,stream.capture.sink=true" ! audioconvert ! audio/x-raw ! fakesink \
        >/dev/null 2>>"$SANDBOX/other.log" &
    echo $!
}
sleep 8
echo "Magma alone: indicator $(lit); recording: $(streams)"
pid=$(other); sleep 3
echo "another app recording too: indicator $(lit); recording: $(streams)"
kill $pid || cat "$SANDBOX/other.log"; wait $pid 2>/dev/null || true; sleep 2
echo "other app stopped: indicator $(lit)"
shell_eval "Main.extensionManager.disableExtension('$UUID')" >/dev/null; sleep 3
echo "Magma disabled: indicator $(lit); recording: [$(streams)]"
pid=$(other); sleep 3
echo "Magma disabled, another app recording: indicator $(lit)"
kill $pid || cat "$SANDBOX/other.log"; wait $pid 2>/dev/null || true
shell_eval "Main.extensionManager.enableExtension('$UUID')" >/dev/null; sleep 5
echo "Magma enabled again: indicator $(lit); recording: $(streams)"
echo "--- JS errors:"; shell_log | grep -E "JS ERROR|Gjs-CRITICAL" | head
