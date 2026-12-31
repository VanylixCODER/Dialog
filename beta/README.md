# The Dialog app

The interface everybody gets: Vite, React, TypeScript, zustand, framer-motion, cmdk, and components
adapted from bencho.dev (`src/bencho/`, see its NOTICE.md). It lives at `/app` (the folder and
`/beta/assets` keep the name from before it was official; old `/beta/…` links redirect). The old design in
`public/` uses the same server, accounts and chats: Settings, General switches to it, and its Preferences switch back.

Production has no build step, so **the built files in `public/beta/` are committed**. After any change here:

```bash
npm --prefix beta ci          # once
npm run beta:build            # language check + types + build into public/beta/
```

## Where things are

| Path | What |
|---|---|
| `src/lib/` | API, socket, store, router, push, encryption, languages |
| `src/call/` | Call engine (peer-to-peer WebRTC, same signalling as the classic app) |
| `src/views/` | Screens. `CallPanel.tsx` is the call: left, on top, right or in its own window |
| `src/ui/`, `src/bencho/` | Shared pieces |
| `src/styles/themes.css` | The classic themes, token for token. Change them in the classic app first |
| `src/views/{Settings,Look,Admin}.tsx` | Settings window, themes and theme studio, admin pages |
| `src/lib/native.ts` | The bridge to the desktop and Android apps |
| `src/styles/xp.css` | "Dialog 2003", the `aero` theme of this client only |
| `src/views/Buddy.tsx` | The helper behind Ctrl+B. Answers: `../public/locales/help/`, order and links: `../public/help.json`, falling and search: `../public/js/buddy.js` |
| `src/files/` | Files over the upload limit, from device to device: `swarm.ts` who sends what, `link.ts` the connection (direct, else through `../shares.js`), `disk.ts` where the bytes are, `library.ts` the Downloads list. `localStorage.dialog_files_relay = 1` skips the direct way |
| `src/lib/servers.ts`, `src/views/{ServerList,ServerHome,ServerSettings,Servers}.tsx`, `src/styles/servers.css` | Servers: the list with channels, the welcome page, the settings window, the small windows (new, invite, a webhook bot's card). Rights are `PERM`, the same numbers as in `../servers.js` |
| `src/lib/share.ts`, `src/views/Share.tsx` | Forwarding to several chats at once. The same window opens for what another app shares into Dialog: from Android through `sharedTake`/`sharedRead`, from an installed web app through `share_target` and `public/sw.js` |
| `src/lib/binds.ts`, `src/views/Keys.tsx` | Which key does what: push to talk, mute, answer… `bindTo(action, down)` gives an action its work. In the desktop app the person's own keys work in games too (`../desktop/src/keys.js`) |
| `src/views/Sound.tsx`, `src/views/SoundCut.tsx` | Settings, Sound & calls: devices, the microphone test (`testMic` in `src/call/engine.ts`), how you speak, every sound, and cutting your own |
| `src/lib/emoji.tsx` | Emoji as pictures from `../public/emoji/` (flat, Material, or the device's own), and the film of a single one |
| `src/edit/` | The camera and the editor for photos, videos and stickers: `open.ts` + `ways.ts` how to get in, `Camera.tsx`, `Editor.tsx` the window, `draw.ts` what the result looks like, `tint.ts` colours, `film.ts` reading and writing videos on the device with [Mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0, used unchanged) |
| `src/views/Stickers.tsx`, `src/lib/stickers.ts` | Stickers in the picker: search, sets, favourites; and the window behind a sticker somebody sent |
| `src/plugins/` | Plugins: `engine.ts` runs them and checks every request, `places.tsx` + `Slot.tsx` where they appear, `nodes.tsx` the building blocks, `store.ts` what is installed, `examples.ts`; pages: `views/{Plugins,PluginEdit,AdminPlugins}.tsx` |
| `src/speech/`, `src/lib/speech.ts` | Voice messages to text on the device: a small Whisper runner in a worker on `onnxruntime-web`; tiny is enough for English only, base for the rest |
| `src/views/MiniCall.tsx` | What Android's little window shows during a call |
| `src/lib/embed.ts`, `src/views/Embed.tsx` | Spotify and YouTube links that play in the chat. Titles and pictures come through `../outside.js`; the player loads on a press |
| `src/ui/Glide.tsx` | The highlight that glides to the chosen row in lists and menus, and the timings for opening things |
| `locales/` | Text, one file per language. `en.json` is the source |
| `../links.js`, `../v2.js` | Server side: `/go/…` links, alerts, and the `/api/v2` routes |

Every notification opens a `/go/…` link. The server checks who is asking, then redirects to the
app, or to the old design for people with the cookie `dlg_ui=classic`.

## Sign-ins belong to one browser

`public/js/device-key.js` makes a key that can't be exported (IndexedDB `dialog-key`), the first page that uses a session ties
the session to it (`sessions.dkey`), and `device-key.js` on the server then wants a signature every five minutes (cookie
`dlg_proof`) and over every live connection (`prove`). So a request to `/api/` that doesn't go through `fetch` (XHR, a link)
needs `await window.DialogKey?.fresh()` first, and a native POST from Android needs its path in `NATIVE_POSTS`. In tests every
browser gets its own session (`beta/test/session.mjs`; `TEST_DB_PORT` and so on if the database isn't on 33316).

## Tests

They need a local server on a **throwaway** database (the root `.env` points at a real one):

```bash
# test.env also needs ADMIN_LOGINS=admin,boss_test and CALL_ALONE_MS=4000
DOTENV_CONFIG_PATH=/path/to/test.env node server.js
npm run test:v2                         # server rules (api.mjs, then servers.mjs)
npm run test:ui                         # real browsers, all parts at once
node beta/test/ui.mjs calls             # one part: messages links calls mic mixed screens desk files doing tongues leaving servers extras oldextras sounds emoji keys players editor stickers pip plugins plugdo plugdocs guard once speech; ONLY="busy|muted" picks steps by name
SPEECH=talk.wav node beta/test/ui.mjs speech   # the fake microphone plays that recording (a voice, 48 kHz)
node beta/test/plugins-desktop.mjs       # plugins in the real desktop app: local ports, the layer over a game
node beta/test/servers.mjs               # server rules of servers: channels, roles, invites, webhook bots, voice
node beta/test/activity.mjs             # which game and which song (no server needed)
node beta/test/keys-desktop.mjs         # push to talk while a game is in front, in the real desktop app (Linux)
node beta/test/landing.mjs              # the main page: its window, the logo, 22 languages, the mirrored pages
beta/test/run-ui.sh /path/to/folder     # also saves screenshots
```

## Languages

Add text to `locales/en.json` first, then to every other file. The build fails if a language lacks a
string or a `{placeholder}`.

The public website works the same way: its texts are in `public/locales/`, and `npm run i18n:check`
checks both sets.

[General Translation](https://generaltranslation.com) can fill the other files. It needs an account:

```bash
cd beta
npx gt@12 login                 # saves the project's keys in .env.local, which git ignores
npm run i18n:translate          # sends both en.json files, writes the others
npm run build
```

Read the changes with `git diff locales/` before committing. For another language, add it to
`gt.config.json` and to `LANGS` in `src/lib/i18n.ts`, and make its emoji names in `public/emoji/`.

The app and the website have 22 languages; the help and the desktop app's own words have ten and fall back to English.

**Right to left** (`ar`, `he`, `fa`): `postcss-rtlcss` in `vite.config.ts` adds the mirrored rules by itself, so write
`left` and `right` as usual. Something placed by script, or that must never turn round, needs `/*rtl:ignore*/` before the
line. Sideways gestures ask `mirrored()` from `src/lib/i18n.ts`.

## Offline mode

On unless somebody turns it off (Settings, Preferences), separately for each account and device. `src/lib/copy.ts` is the
storage (IndexedDB `dialog-copy-<login>`, caches `dialog-app` and `dialog-media`), `src/lib/offline.ts` fills it while
Dialog is open: the 50 newest chats, 200 messages each, pictures and voice messages up to 300 MB, videos only if somebody keeps them in
Downloads, Pictures and videos (`src/views/Media.tsx`), and only
text on mobile data. `public/sw.js` answers from those caches when there is no connection. If the caches don't exist
it does nothing. Signing out deletes the copy. The desktop and Android apps can start
without a connection from version 1.6.0 on.

Checks: `node beta/test/ui.mjs offline`, and `PART=offline node beta/test/desktop.mjs` for the desktop app.

## Bots and mini apps

`src/views/Bots.tsx` is the page (Settings, Bots; "New bot" is also behind the plus above the chats), over the same
`/api/dev/bots` routes the old design uses. `src/views/MiniApp.tsx` shows a bot's web page in a sandboxed frame and talks
to it through `public/js/dialog-web-app.js`. In the Android app mini apps open in the browser: a page in a frame there
could call `window.Android`. Check: `node beta/test/ui.mjs bots` (it runs the starter programs, so it needs `python3`).
