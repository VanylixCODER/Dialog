# Dialog for Android

A native app around https://dialogmsg.xyz, in Kotlin. It shows the website in a WebView and adds notifications while it is closed, ringing for calls on the lock screen, calls that continue in the background, and its own updates. Android 7 (API 24) or newer.

## Build

You need JDK 17 and the Android SDK, API 35. Android Studio installs both when you open this folder.

```bash
cd android
echo "sdk.dir=$ANDROID_HOME" > local.properties
# put your app/google-services.json in place first, see Notifications
./gradlew assembleDebug         # app/build/outputs/apk/debug/
```

Another server: `./gradlew assembleDebug -PappUrl=https://example.org/go/`.

## Without internet

The start screen says "No internet connection" and stays until the connection is back. **Open anyway** opens the chats kept on the phone, which needs Offline mode (Settings, General) turned on beforehand. If nothing is kept, it says so.

`.github/workflows/test-android.yml` checks this on a virtual phone after every change in `android/` and keeps screenshots: `android/test/offline.mjs`. It also shares a link into the app.

The published version is built by GitHub (`.github/workflows/build-android.yml`) with the key from the repository's secrets. See [RELEASE.md](../RELEASE.md).

> The key must stay the same forever. A version signed with another key can't be installed over the old one.

## Files

In `app/src/main/java/xyz/dialogmsg/app/`:

| File | What it does |
|---|---|
| `MainActivity.kt` | The WebView, permissions, links into the app |
| `BootLoader.kt` | Start screen with the rotating logo, also shown when there is no internet |
| `ShareIn.kt` | Dialog in the Share menu of other apps: keeps what came in until the page takes it |
| `WebAppInterface.kt` | `window.Android`, the bridge for the page |
| `FcmService.kt`, `NotificationHelper.kt` | Notifications through Firebase, also while the app is closed |
| `IncomingCallActivity.kt`, `CallActionReceiver.kt` | A ringing call: full screen, answer, decline |
| `Sounds.kt` | The person's own ringtone and message sound, for when the app is closed (Android 10 and later) |
| `CallService.kt`, `ConnectionService.kt` | Keep a call, or the connection, alive in the background |
| `Links.kt` | What opens in the app and what in the browser |
| `Updater.kt` | Updates |
| `Api.kt` | Small requests to the server without the page |

The page's side is `beta/src/lib/native.ts` and `public/app.js`. The words are in `res/values*/strings.xml`.

## Updates

Dialog isn't in a store, so it looks at GitHub's releases itself and says when there is a new version. The first time, Android asks for permission to install apps from Dialog. From Android 12 on, later versions then install without questions a few minutes after you leave the app, never while you look at it or are in a call. Older phones ask every time.

## Notifications

They need a Firebase project: [docs/fcm-setup.md](../docs/fcm-setup.md). The build needs its `app/google-services.json`, which stays out of git.

## Big files

Files over the upload limit go from device to device inside the page (`beta/src/files`). `TransferService` keeps the app
awake meanwhile and shows the name, the amount and a progress bar. It works with the app in the background, not after it is
swiped away; the download then continues at the next start. `Saver` copies a finished file into Downloads/Dialog.
