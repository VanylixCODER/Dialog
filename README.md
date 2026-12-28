<div align="center">

<a href="https://dialogmsg.xyz"><img src="public/src/landing/logo.webp" width="220" alt="Dialog" /></a>

**A free, open source messenger. Calls and shared screens go straight between you and your friends.**

[Open in the browser](https://dialogmsg.xyz/login) | [Download the app](https://dialogmsg.xyz/download) | [Bot API](https://dialogmsg.xyz/bots) | [Terms](https://dialogmsg.xyz/terms) | [Privacy](https://dialogmsg.xyz/privacy)

<img src="public/src/site/chat-matrix.webp" width="820" alt="A group chat in Dialog with a photo, reactions and a voice message" />

</div>

## What it does

**Chats.** Direct chats, groups and channels, with replies, reactions, edits, voice messages, GIFs, pinned messages, search, drafts and files of any size: up to 75 MB (pictures up to 300 MB) on the server, bigger ones straight from one device to another. Big films and music play while they are still arriving. Pictures can be cropped and turned before they are sent.

**Calls.** Voice, video and screen sharing for one person or a group. Sound and picture travel directly between the people in the call. A relay steps in only when two networks can't reach each other, and it forwards encrypted data it can't read.

**Secret chats.** One-to-one chats can be end-to-end encrypted. The server then stores text it has no key for. Other chats are encrypted on the way and stored readable on the server. The [privacy page](https://dialogmsg.xyz/privacy) says exactly what is kept.

**Your account.** No phone number, ads or trackers. Two-step sign-in, a list of signed-in devices, automatic sign-out, and an export of everything as JSON.

**Your look.** Built-in themes, a theme studio, and 22 languages in the new client, Arabic, Hebrew and Persian included.

**Bots.** An HTTP API shaped like Telegram's, with buttons, webhooks and mini apps. See [docs/bots.md](docs/bots.md).

<p align="center">
<img src="public/src/site/call-left.webp" width="49%" alt="A group call docked beside the chat" />
<img src="public/src/site/chat-aero.webp" width="49%" alt="The same chat in the Dialog 2003 theme" />
</p>

## Get it

| System | Download | Updates |
|---|---|---|
| Windows 10 and 11 | Installer, or a portable `.exe` | The installer version updates itself |
| macOS 13 or newer | `.dmg` for Apple silicon and Intel | Tells you, you download |
| Linux | AppImage, `.deb`, `.pacman` | The AppImage updates itself, the packages ask for your password |
| Android 7 or newer | `.apk` | Built in |
| iPhone, anything else | [The browser](https://dialogmsg.xyz/login) | Always current |

All files are on the [download page](https://dialogmsg.xyz/download) and under [Releases](https://github.com/VanylixCODER/Dialog/releases). The apps have no paid certificate, so Windows and macOS ask once whether you trust them. [Why, and what to click](docs/signing.md).

## Run it on your computer

You need Node 20 or newer and Docker.

```bash
git clone https://github.com/VanylixCODER/Dialog.git
cd Dialog
cp .env.example .env      # set DB_HOST=127.0.0.1 and copy DB_PASS from docker-compose.yml
docker compose up -d      # starts MySQL and Redis
npm install
npm run dev               # http://localhost:3000
```

The tables are created on the first start. To run it for other people, on a server with a domain, follow [docs/self-hosting.md](docs/self-hosting.md).

## How it is built

A Node server (Express and Socket.IO) with MySQL and Redis behind it. The app is in `beta/`, React and TypeScript, served at `/app`. The old design, plain JavaScript in `public/`, is still there for those who choose it in Settings. The desktop app (Electron) and the Android app load the same website and add notifications, a tray icon and updates.

| Read | About |
|---|---|
| [docs/STRUCTURE.md](docs/STRUCTURE.md) | Where everything is |
| [docs/self-hosting.md](docs/self-hosting.md) | Your own server, every setting |
| [docs/bots.md](docs/bots.md) | The Bot API |
| [docs/signing.md](docs/signing.md) | Certificates and install warnings |
| [docs/fcm-setup.md](docs/fcm-setup.md) | Push notifications on Android |
| [beta/README.md](beta/README.md) | The app, tests, languages |
| [desktop/README.md](desktop/README.md), [android/README.md](android/README.md) | The apps |
| [RELEASE.md](RELEASE.md) | Publishing a version |

## Found a problem?

Open an [issue](https://github.com/VanylixCODER/Dialog/issues), or use Feedback in the app's settings. Please report security problems by email to vanylix@proton.me, not in a public issue.

## Licence

[AGPL-3.0-or-later](LICENSE). Use it, change it, host it. If you run a changed version for other people, offer them your source under the same licence.

Interface pieces and sounds from [Bencho](https://bencho.dev) (MIT, [notice](beta/src/bencho/NOTICE.md)), icons from [Lucide](https://lucide.dev), the [Geist](https://vercel.com/font) typeface (OFL).
