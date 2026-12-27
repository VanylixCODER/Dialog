# Dialog for Windows, macOS and Linux

A small Electron program that opens https://dialogmsg.xyz and adds what a browser tab can't: its own title bar, a tray icon, system notifications, sharing sound without the call in it, a separate window for calls, and updates. Nothing from `public/` or `beta/` is copied into it, so website changes reach it without a release.

## Run it

```bash
cd desktop
npm install
npm start
DIALOG_URL=https://localhost:3000 npm start      # another server
```

If `ELECTRON_RUN_AS_NODE` is set in your terminal (VS Code does this), start it with `env -u ELECTRON_RUN_AS_NODE npm start`.

## Files

| File | What it does |
|---|---|
| `src/main.js` | The windows: title bar page plus a `WebContentsView` with the site, the call window, permissions, screen sharing |
| `src/preload.js` | `window.dialogDesktop`, the bridge for the page |
| `src/loader/` | The start screen: rotating logo, "Starting Dialog", and the update |
| `src/updater.js` | Updates, see below |
| `src/sound.js` | Shared sound on Linux, see below |
| `src/notify.js` | Every notification |
| `src/links.js` | What stays in the window and what opens in the browser |
| `src/titlebar/` | The title bar on Windows and Linux |
| `src/tray.js` | Tray icon and menu |
| `src/store.js` | Settings on this computer (`shell.json`) |
| `src/text.js` | The program's own words, in ten languages |
| `src/config.js` | Address, sizes, names |
| `scripts/after-pack.js` | Linux launcher and the free macOS signature |

The page's side of the bridge is `beta/src/lib/native.ts` and the `SHELL` block in `public/app.js`. A change to `preload.js` needs a release.

## Updates

At the start Dialog looks for a new version on GitHub, shows it, downloads it, installs it and starts again. Nobody has to press anything, and *Not now* skips it. If there is no answer within 6 seconds, the app opens anyway. While it runs it looks every 3 hours and offers a restart in the title bar.

| Installed as | What happens |
|---|---|
| Windows installer, AppImage | Replaces itself |
| `.deb`, `.pacman` | The system asks for your password |
| macOS, portable `.exe` | Opens the download page. macOS allows more only with a paid certificate, see [signing](../docs/signing.md) |
| Flatpak | Flatpak does it |

The program reads `latest.yml`, `latest-linux.yml` or `latest-mac.yml` from the newest release. Without those files nobody gets an update.

## Shared sound without the call

If you share your screen with sound, your friends must not hear themselves back.

- **Windows, macOS:** the system records all sound except Dialog's own (`restrictOwnAudio`, Electron 44 or newer).
- **Linux:** there is no such switch, so `sound.js` makes a virtual microphone and connects every program to it except Dialog. This needs PipeWire or PulseAudio tools.

Systems can leave out a whole program, not one sound inside it. So a video you play inside Dialog isn't shared either.

## Notifications

Electron has no push service. The page passes on the server's `push` event to `dialogDesktop.notify`, one notification per chat. The server has already applied mutes, quiet hours and do-not-disturb. They disappear when the chat is read on any device. Keep the icons small: on Linux the pixels travel over D-Bus on the main thread.

## Linux and Wayland

The start file is a small script that runs Dialog through XWayland. On native Wayland a program can't keep a window on top, remember its place, or come forward when you click a notification. `dialog-desktop --ozone-platform=wayland` uses native Wayland anyway.

## Build

[RELEASE.md](../RELEASE.md) has the commands. Linux and Windows files are made on Linux (Windows needs Wine), macOS on GitHub. macOS 13 is the oldest that works.

## Files and torrents

`src/files.js` gives the page real files. The page holds a random token per file and never sees a path. Unfinished
downloads end in `.part`; only files Dialog wrote itself are ever deleted; programs and scripts are never started, their
folder opens instead. Media streams to the page over `dialog-file://`.

`src/torrents.js` and `src/torrent-worker.mjs` are the torrent client (webtorrent, in a process of its own).
`stubs/webrtc-polyfill` replaces a native module that would make cross-building impossible, so peers are TCP only.
`.npmrc` copies the stub instead of linking it, which the packager needs.

Test both in the real app, against a local server on a throwaway database:

```bash
BASE_URL=https://localhost:3999 node beta/test/desktop.mjs
```
