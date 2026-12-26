# Certificates and install warnings

Checked in December 2026. Prices and rules change, so look at the linked pages before you decide.

## Where we are

| System | Signature now | What people see | Free way out |
|---|---|---|---|
| Windows | none | SmartScreen: "Windows protected your PC" | Yes, SignPath Foundation |
| macOS | ad-hoc, no certificate | "Apple could not verify..." | No |
| Linux | none needed | nothing | Nothing to do |
| Android | our own key | Permission to install from this source | Yes, register the key |

Updates don't depend on this, with one exception: macOS replaces an app by itself only when it has a paid certificate. The Mac version therefore opens the download page.

## What people should click

- **Windows:** *More info*, then *Run anyway*.
- **macOS:** try to open Dialog once. Then open System Settings, *Privacy & Security*, scroll down, *Open Anyway*. ([Apple](https://support.apple.com/en-us/102445))
- **Android:** allow the browser or file manager to install apps when it asks.

## Windows, free: SignPath Foundation

[SignPath Foundation](https://signpath.org) signs open source projects at no cost. Its name appears as the publisher, not ours. It decides case by case. Its [conditions](https://signpath.org/terms.html) and where Dialog stands:

| Condition | Dialog |
|---|---|
| Open source licence, no paid second licence | Yes, AGPL-3.0 |
| Maintained, already released, described on its site | Yes |
| Built from source in a way others can check | **To do.** Windows is built on a private computer today. It needs a GitHub workflow like `build-mac.yml` |
| Two-step sign-in for everyone with access | Check on GitHub |
| A "Code signing policy" on the home and download pages, naming who writes, reviews and approves | **To do** |
| Somebody approves every release by hand | Part of the process |
| A privacy policy and an uninstaller | Yes |

Steps:

1. Add a workflow that builds the Windows version on GitHub.
2. Add the policy text to the home page, the download page and the README.
3. Apply on signpath.org with the repository's address.
4. After approval, add their signing step to the workflow and approve each release.

Signing doesn't remove the SmartScreen notice on day one. Microsoft shows it, now with a publisher's name, until enough people have installed the program. ([Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)) Expensive "EV" certificates no longer skip this.

**Paid instead:** Microsoft's Artifact Signing starts at about $10 a month, but individuals can use it only in the US and Canada. Other sellers start at roughly $130 a year.

`desktop/scripts/gen-win-cert.sh` makes a certificate of our own for tests. Windows doesn't trust it, so it changes nothing for other people.

## macOS: no free way

Removing the warning takes *notarisation*, and that needs the Apple Developer Program, $99 a year. Apple waives the fee for registered non-profits, accredited schools and public bodies. An open source project alone doesn't qualify.

What we do for free is an ad-hoc signature, added by `desktop/scripts/after-pack.js`. Without it, Macs with Apple silicon call the download "damaged" and offer no way to open it. The Mac workflow checks the signature on every build.

With a membership: create a *Developer ID Application* certificate, store it as GitHub secrets (`CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`), set `mac.notarize` in `desktop/package.json`, and stop calling the ad-hoc step. The Mac version can then update itself: change `KIND` in `desktop/src/updater.js`.

## Android: keep the key, register it

Android needs no bought certificate. Every version must be signed with the **same key**, or phones refuse the update. Keep a backup of the keystore and its passwords outside this repository. A lost key can't be replaced.

**New from Google: developer verification.** Certified phones in Brazil, Indonesia, Singapore and Thailand have been covered since 30 September 2026, and other countries follow from 2027. Apps from developers who haven't registered become harder to install: a longer route with a 24-hour wait. ([overview](https://www.medianama.com/2025/08/223-google-blocks-android-apk-sideloading-2026/))

- The free account has no ID check but is limited to 20 devices, too few for a public app.
- The full account costs $25 once and checks your identity.

Read Google's current rules before 2027 and decide whether to register `xyz.dialogmsg.app` with our key.

[F-Droid](https://f-droid.org/docs/Inclusion_Policy/) is a free app store for open source. It builds apps itself and doesn't accept Google's closed libraries, so it would need a version without Firebase notifications. A copy from F-Droid is normally signed with F-Droid's key and can't replace one from our site.
