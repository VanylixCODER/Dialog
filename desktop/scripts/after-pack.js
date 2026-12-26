"use strict";
// electron-builder afterPack.
// macOS: a free "ad-hoc" signature over the whole app. Without one, Apple Silicon calls the download
// "damaged" and offers no way in; with it, people get the usual Open Anyway button. It isn't a
// certificate: see docs/signing.md. (Arch 4 = the merged universal app; its halves must stay unsigned.)
//
// Linux: the program people start is a two-line launcher: Electron now
// picks native Wayland by itself, where an app can't keep a window on top, put it back where it was,
// or come to the front when a notification is clicked. Through XWayland all of that works. The choice
// can't be made from inside the app (it is already running by then).
// `dialog-desktop --ozone-platform=wayland` still gets native Wayland.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
exports.default = async ({ electronPlatformName, appOutDir, packager, arch }) => {
  if (electronPlatformName === "darwin" && arch === 4 && process.platform === "darwin") {
    execFileSync("codesign", ["--force", "--deep", "--sign", "-", path.join(appOutDir, packager.appInfo.productFilename + ".app")], { stdio: "inherit" });
  }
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
