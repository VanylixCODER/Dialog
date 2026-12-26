"use strict";
// electron-builder afterPack. On Linux the program people start is a two-line launcher: Electron now
// picks native Wayland by itself, where an app can't keep a window on top, put it back where it was,
// or come to the front when a notification is clicked. Through XWayland all of that works. The choice
// can't be made from inside the app (it is already running by then).
// `dialog-desktop --ozone-platform=wayland` still gets native Wayland.
const fs = require("fs");
const path = require("path");
exports.default = async ({ electronPlatformName, appOutDir, packager }) => {
  if (electronPlatformName !== "linux") return;
  const exe = path.join(appOutDir, packager.executableName), bin = exe + ".bin";
  if (fs.existsSync(bin)) fs.rmSync(bin);
  fs.renameSync(exe, bin);
  fs.writeFileSync(exe, `#!/bin/bash
me="$(readlink -f "\${BASH_SOURCE[0]}")"
x11=(--ozone-platform=x11)
if [ -z "$DISPLAY" ] || [[ " $* " == *" --ozone-platform"* ]]; then x11=(); fi
exec -a "$me" "$me.bin" "\${x11[@]}" "$@"
`, { mode: 0o755 });
};
