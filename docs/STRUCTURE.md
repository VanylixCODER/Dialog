# Where everything is

One repository holds a server, two web clients, two apps and the public website.

## Server

| File | What it does |
|---|---|
| `server.js` | HTTP routes, live events (Socket.IO), call signalling, the Bot API, file uploads, security headers, deploy webhook |
| `db.js` | MySQL: the tables (`initSchema`, safe to run again) and every query. No SQL anywhere else |
| `v2.js` | `/api/v2` for the new client |
| `media-links.js` | A link to a GIF, picture, film or sound becomes the file itself; decides by the first bytes, 25 MB at most |
| `servers.js` | Servers: text and voice channels, auditoriums, headings, own voice channels, roles, invites by link and by name, webhook bots, ordinary bots, statistics. Room key `@ch:<server>.<channel>` |
| `plugins.js`, `plugin-rules.js`, `plugin-host.html` | The plugin workshop: sending in, checking, handing out. The rules are shared with the app; the host page is where a plugin runs (no origin, its own CSP). Changed the host page? Count up `HOST_V` |
| `once.js` | Photos, videos and voice messages to be seen once: files in `UPLOAD_DIR/once`, served by nothing but its own routes, deleted when everybody has looked |
| `device-key.js` | Ties every sign-in to one browser: `/api/session/prove`, the check before every `/api/` route and on live connections. The page side is `public/js/device-key.js` (wraps `fetch`; loaded first by both designs and `sw.js`) |
| `speech.js` | `/speech/<name>`: the files that turn voice into text on the device, fetched once from Hugging Face and jsDelivr, checked by sha256, kept in `UPLOAD_DIR/speech` |
| `outside.js` | What Spotify, YouTube, Steam and Wikipedia say about a link or a game: titles, pictures (passed through), descriptions |
| `shares.js` | Files over the upload limit: names, fingerprints, who has one right now, and the relay for devices that can't connect directly. The bytes are never stored |
| `pictures.js` | Is an upload really a picture, and how many pixels: pictures may be up to 300 MB, other files 75 |
| `links.js` | `/go/...` links: who may follow them and which client opens |
| `auth.js` | Passwords (scrypt), sessions, two-step codes |
| `cache.js` | Redis |
| `mail.js` | Emails |
| `errors.js` | Error pages. `node errors.js --build` writes the copies Caddy shows while the app is down |

## Web clients

**The old design**, in `public/`, served as it is, no build step. People choose it in Settings, General (cookie `dlg_ui=classic`):

| Path | What it is |
|---|---|
| `index.html`, `app.js`, `css/style.css` | The page, the program, all themes |
| `js/i18n.js` | Texts, English and Russian. Always change both |
| `js/icons.js` | Lucide icons as `window.ICON` |
| `js/e2e.js` | Secret chats |
| `js/activities.js`, `js/games-*.js` | Things to do in a call |
| `js/imgedit.js`, `js/router.js`, `sw.js` | Picture editor, addresses, browser notifications. `sw.js` also plays files that are still arriving and serves offline mode |

**The app**, in `beta/` (React, TypeScript), served at `/app`. The folder keeps its first name; old `/beta/…` links still work. Its built files are committed in `public/beta/`: never edit those by hand. See [beta/README.md](../beta/README.md).

## Public website

Plain pages in `public/`, no framework, nothing loaded from other sites.

| Path | What it is |
|---|---|
| `landing.html`, `download.html`, `bots.html`, `plugins.html`, `terms.html`, `privacy.html`, `guidelines.html`, `invite.html`, `reset.html` | The pages |
| `help.html`, `help.json`, `locales/help/` | The help page at `/help`: order and links, and the answers in ten languages. Buddy in the app (Ctrl+B) answers from the same files |
| `js/buddy.js` | How Buddy falls, looks and searches the answers. Used by the help page and the app |
| `dialos.html` | Dial OS, the Easter egg. Dial 0 |
| `css/site.css` | Shared look and the four themes. Run `node errors.js --build` after a change |
| `js/site-play.js` | Shared moving parts: the slingshot, Buddy, theme switch, sounds, copy buttons |
| `css/site-2003.css` | The landing and help pages as a 2003 desktop, only in the `aero` theme |
| `js/site-i18n.js` | Picks the language: the saved choice, else the browser's. Dial OS keeps its own English and Russian texts |
| `locales/` | Texts of the landing, download, invite and reset pages in 22 languages (`ar`, `he` and `fa` mirrored through `dir="rtl"`, so write logical CSS). Checked by `npm run i18n:check` in `beta/` |
| `emoji/`, `js/emoji-find.js` | Emoji names in 22 languages, and the search by name (`:fire:`) both designs use. Also the emoji pictures of the app: `flat/` (the usual ones), `material/`, the films in `film/` and three fonts for text fields. Sources and licences: `emoji/NOTICE.md` |
| `js/mic.js` | Opens a microphone that really hears; used by both designs |
| `js/downloads-data.js` | Version and files for the download page |
| `src/site/` | Screenshots and pictures |
| `src/mail/` | Pictures in the emails (`mail.js`); keep them PNG or JPEG |
| `fonts/` | Geist |

## Apps

| Path | What it is |
|---|---|
| `desktop/` | Electron, for Windows, macOS and Linux. [README](../desktop/README.md) |
| `android/` | Kotlin. [README](../android/README.md) |

Both load the website, so web changes reach them without a release.

## Running and building

| Path | What it is |
|---|---|
| `docker-compose.yml` | MySQL and Redis for your own computer |
| `docker-compose.prod.yml`, `Dockerfile`, `Caddyfile` | The whole server. [Guide](self-hosting.md) |
| `.dockerignore` | Keeps secrets and sources out of the image. `COPY . .` relies on it |
| `.github/workflows/` | macOS and Android builds, speed checks. `deploy.yml` is out of use |
| `scripts/` | Test data, speed checks, sound rendering. Git ignores new files here, so add them with `git add -f` |
| `beta/test/` | Tests for the server's `/api/v2` and the new client |
| `dev/` | Design references. Never shipped |
