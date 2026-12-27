# Publishing a version

The apps, the links on the download page and the built-in updaters all use this repository's [GitHub releases](https://github.com/VanylixCODER/Dialog/releases). Website changes need no release: the apps load the site.

Release when something in `desktop/` or `android/` changed.

## 1. Raise the version in three places

| File | Field |
|---|---|
| `desktop/package.json` | `version` |
| `public/js/downloads-data.js` | `VERSION` |
| `android/app/build.gradle.kts` | `versionName`, and `versionCode` plus one |

The download page links to the version in `downloads-data.js` as soon as it is live. Push that file **after** the release exists, or the links break in between.

## 2. Build Linux and Windows (on Linux, with Wine)

```bash
cd desktop
env -u ELECTRON_RUN_AS_NODE CSC_IDENTITY_AUTO_DISCOVERY=false \
  ./node_modules/.bin/electron-builder --linux AppImage deb pacman --publish never
env -u ELECTRON_RUN_AS_NODE CSC_IDENTITY_AUTO_DISCOVERY=false WINEDEBUG=-all \
  ./node_modules/.bin/electron-builder --win --publish never
```

Empty `desktop/dist/` of older versions first: the next step uploads what is in it. Try the AppImage before going on.

## 3. Publish, then let GitHub build macOS and Android

```bash
./publish-dist.sh                                   # makes release vX.Y.Z and uploads dist/
# The new tag starts build-mac.yml by itself (.dmg, .zip, latest-mac.yml). Start it by hand only to repeat it:
# two runs at once can leave files that don't match latest-mac.yml, and Mac updates then fail.
gh workflow run build-android.yml -f tag=vX.Y.Z     # adds the .apk
```

## 4. Check

```bash
gh release view vX.Y.Z --json assets --jq '.assets[].name'      # 7 app files, 3 latest*.yml
gh api repos/VanylixCODER/Dialog/releases/latest --jq .tag_name # vX.Y.Z
for f in latest.yml latest-linux.yml latest-mac.yml; do
  curl -sLo /dev/null -w "$f %{http_code}\n" \
    "https://github.com/VanylixCODER/Dialog/releases/download/vX.Y.Z/$f"; done
```

Then start an older installed version. It should offer the new one.

## Rules that prevent broken updates

- **Every system at the same version.** One missing file is a dead link on the download page.
- **Upload `latest*.yml` only from a full build.** A build of the portable `.exe` alone writes a file that would send every Windows user to it.
- **No spaces in file names.** GitHub turns them into dots, and the updater then looks for a file that isn't there.
- **Android: always the same key**, kept in the repository's secrets.
- `desktop/flatpak/` is kept for a Flathub submission. It isn't part of a release.

How the updaters behave: [desktop/README.md](desktop/README.md#updates) and [android/README.md](android/README.md#updates). Certificates: [docs/signing.md](docs/signing.md).
