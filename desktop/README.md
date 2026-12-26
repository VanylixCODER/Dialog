# Dialog Desktop

Cross-platform desktop client (Linux · Windows · macOS) for **Dialog**. It is a
thin Electron shell that loads the hosted web app at **https://dialogmsg.xyz**
and adds native superpowers the browser can't:

- **No permission prompts** — microphone, camera, screen share and notifications
  are auto-granted (see caveats for macOS).
- **Native OS notifications**, one per chat, taken down when the chat is read on any device. The
  server decides what is worth one; clicking opens that chat.
- **Its own title bar** (Windows, Linux) in the colours of the current theme, with an update button
  when a new version is ready. macOS keeps the native frame.
- **Links open in your browser.** Only the messenger's own pages stay in the window.
- **Custom system tray** — status (Online / DND / Invisible), mute, start-at-login,
  check-for-updates, show/hide, quit. Closing the window hides to tray.
- **Hacker-movie boot loader** — a frameless 3:4 window with a fake secure-shell
  boot sequence and a **live status line under the logo** (`Connecting…` →
  `Authenticating` → `Online`, or **`No Internet Access`** in red when offline).
- **Auto-update** via GitHub Releases (electron-updater).

## Run (dev)

```bash
cd desktop
npm install
npm start            # launches the loader, then the app
```

> The `electron` postinstall must be allowed to download the runtime. If
> `npm start` says Electron failed to install, run `npm install` again and allow
> the install script, or unzip the cached runtime into
> `node_modules/electron/dist`.

Point at a different backend without editing code:

```bash
DIALOG_URL=https://staging.dialogmsg.xyz npm start
```

## Build installers

```bash
npm run dist:linux   # AppImage + deb
npm run dist:win     # NSIS .exe
npm run dist:mac     # dmg + zip
npm run dist         # current platform
```

Output lands in `desktop/dist/`. Each OS must be built on (or cross-built for)
its own platform — notably macOS builds require macOS.

## Auto-update / release

`build.publish` in `package.json` points at the GitHub repo `Vanylix/Dialog`.
To cut a release:

```bash
GH_TOKEN=<token> npm run publish
```

This uploads installers + update metadata (`latest.yml`, etc.) to GitHub
Releases. Installed apps check on launch and every 6 hours, download in the
background, and install on quit.

## How it works

| File | Role |
|------|------|
| `src/main.js` | The window (title bar page + a `WebContentsView` with the site), permissions, screen share, connectivity, IPC, lifecycle |
| `src/preload.js` | `window.dialogDesktop` for the page; reports theme colours and "ready" |
| `src/titlebar/` | The title bar: drag area, minimise / maximise / close, "restart to update" |
| `src/notify.js` | Every notification |
| `src/links.js` | What stays in the window and what goes to the browser |
| `src/store.js` | Settings (`shell.json`): notifications, close-to-tray, start with the computer, window position, last colours |
| `src/text.js` | The shell's own words, in the ten languages of the beta |
| `src/loader/` | Frameless 3:4 boot loader (`loader.html/.css/.js`) + its preload |
| `src/tray.js` | Tray icon variants + context menu |
| `src/updater.js` | electron-updater wiring |
| `src/config.js` | `APP_URL`, window sizes, IDs |
| `assets/` | App icons (`icon.png/.ico/.icns`) + tray variants |

Permissions are granted at the session level
(`setPermissionRequestHandler`, `setPermissionCheckHandler`) and screen sharing
is fulfilled via `setDisplayMediaRequestHandler` + `desktopCapturer` (auto-selects
the primary screen; a system picker is offered when available). PipeWire capture
is enabled for Wayland on Linux.

## Caveats

- **macOS**: the OS-level TCC prompts for mic/camera/screen recording are
  enforced by macOS and cannot be suppressed — they appear once and are then
  remembered. The in-app web prompts are gone. Usage descriptions are declared
  in the packaged `Info.plist`.
- **Code signing**: unsigned builds trigger SmartScreen (Windows) / Gatekeeper
  (macOS) warnings. Configure signing certs in `electron-builder` for store-grade
  distribution.

## Notifications

Electron has no push service, so the page forwards the server's `push` socket event
(`sendPush` in `server.js`; mutes, quiet hours, previews and do-not-disturb are already applied) to
`dialogDesktop.notify`. Nothing is shown while the window is in front. `read` and `call-cancelled`
events take notifications down. The page's side is `beta/src/lib/native.ts` and the `SHELL` block in
`public/app.js`. Keep icons small: Linux receives the pixels over D-Bus, on the main thread.
