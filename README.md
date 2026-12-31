# DanceHost

A mobile app for Android and iOS that connects to a Spotify account and makes it easier to host dance parties.

**This is not an official Spotify app.** DanceHost is an independent project that works with Spotify. It isn't made, endorsed or
sponsored by Spotify. Spotify is a trademark of Spotify AB.

**Stack:** React Native with Expo (SDK 58), Expo Router and TypeScript. Builds: an Android APK, a native iPhone app, and a web version for the iPhone. No Expo account is needed. See [Running and building](#running-and-building).

## Features and user guide

All features and how to use them are described in the **[user guide](docs/user-guide.md)**. It is generated
from [`docs/user-guide.html`](docs/user-guide.html), the self-contained page the app shows under "Read the docs":
edit the HTML, then run `npm run guide`, which also rewrites the Markdown version and its pictures.

## Spotify developer app

- **Client ID:** the app needs the Client ID of a Spotify app that you create at
  [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) (it's free). The login uses Authorization
  Code with PKCE, so there is no client secret. The repo contains no Client ID. Either enter yours on the login
  screen, where it is stored on the device, or build it into the Android or iOS app:
  `cp build.local.env.example build.local.env` and set `SPOTIFY_CLIENT_ID` there (the file is ignored by git).
- **Changing it later:** log out in Settings, then tap "Change Spotify app setup" on the login screen.
- **Redirect URIs** (add each one separately in the Spotify dashboard, exactly like this):
  - `spotifyparty://callback` for the Android app
  - `http://127.0.0.1:8080/callback` for the web version run locally (Spotify rejects `localhost`)
  - `https://<your-site>/callback` for a hosted web version (for example on Netlify)
- Personal tier (called development mode before December 2026): the owner needs Spotify Premium, and at most 5 users can be added under User Management.

## Running and building

Requirements: Node 22 and npm.

```bash
npm install
npm test            # party logic, and the app against a simulated Spotify
npm run typecheck
```

### Web version (for the iPhone)

```bash
npm run build:web   # writes the static site to dist/
```

Upload `dist/` to any static host with HTTPS (for example Netlify or Cloudflare Pages). `public/_redirects`
makes `/callback` work on Netlify, and `public/_headers` sets the security headers on both (which servers the page
may talk to). Add `https://<your-site>/callback` as a redirect URI. On the iPhone, open the site in Safari and use Share > Add to Home Screen.

### Web version run locally

```bash
node serve-web.mjs
```

Serves `dist/` at http://127.0.0.1:8080. Add `http://127.0.0.1:8080/callback` as a redirect URI in the Spotify
dashboard once. Open the app as `http://127.0.0.1:8080`, not `localhost` (Spotify does not accept `localhost`).

For development with live reload: `npx expo start --web`, open it as `http://127.0.0.1:8081` (Spotify does not
accept `localhost`) and add `http://127.0.0.1:8081/callback` as a redirect URI. The login screen shows the exact
redirect URI the app uses.

### Android APK (after cloning the repo)

You need a Linux computer (or Windows with WSL; the script uses GNU tools) with:
- **Node 22** and npm
- **JDK 17** (for example Temurin, or the JDK that comes with Android Studio)
- `curl`, which the build uses to download Spotify's Android library
- **Android SDK** (easiest: install Android Studio, then SDK Manager). Gradle downloads the build tools and NDK it needs by itself.
- Your own **signing key**, see below

Get the code first:

```bash
git clone https://github.com/fbattke-de/dancehost.git
cd dancehost
npm ci
```

#### Signing key

Android only installs signed apps, and only updates an app when the new APK is signed with the same key. Create your
key once, in the repo folder (`keytool` is part of the JDK):

```bash
mkdir -p signing
keytool -genkeypair -keystore signing/android-signing.keystore -storetype PKCS12 \
  -alias androiddebugkey -storepass android -keypass android \
  -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=DanceHost"
```

Keep the alias and passwords exactly like this, because the generated Android project expects them. Since these
passwords are public, the file itself is the secret: don't share it. `signing/` is ignored by git. Keep a backup too:
without the key you can't update an installed app, only uninstall it (which deletes its data) and install it again.
To keep the key somewhere else, set `SPOTIFYPARTY_KEYSTORE` in `build.local.env`.

Then register the key with Spotify, so the app can connect directly to the Spotify app on the phone. Show its SHA-1
fingerprint:

```bash
keytool -list -v -keystore signing/android-signing.keystore -storepass android | grep SHA1:
```

In the Spotify dashboard, open your app's Settings, click Edit, and under Android packages add the package name
`app.spotifyparty.mobile` with that fingerprint. The build prints the fingerprint as well, and the app shows it on its
setup page. Without this step the login still works, but the app controls playback online instead of directly.

#### Build

```bash
export ANDROID_HOME=~/Android/Sdk                      # where your Android SDK is
export JAVA_HOME=/path/to/jdk-17                       # e.g. /opt/android-studio/jbr
./build-android.sh
```

The APK ends up in `android/app/build/outputs/apk/release/app-release.apk`. Copy it to the phone and open it,
or install it with `adb install -r`. The first build takes 15 to 30 minutes and downloads a few GB; later ones are faster.

Options:
- `NO_CLIENT_ID=1 ./build-android.sh` ignores the Client ID in `build.local.env` (the login screen then asks for one).
- `./build-lowmem.sh ./build-android.sh` (Linux with systemd) caps the build at 4 GB of memory and the lowest
  CPU priority, so the computer stays usable meanwhile.
- `android/` is generated by `expo prebuild` only when it is missing. After changing `app.json` or adding a
  native package, delete `android/` before building.

### iOS app (native)

**The iPhone app builds on GitHub without errors, but nobody has run it on an iPhone yet.** While it is on the
screen, it connects directly to the Spotify app like the Android version. Details and open points: `docs/ios-build.md`.

You need:
- A **Mac** with a current **Xcode**, **Node 22**, and **CocoaPods** (`brew install cocoapods`)
- An **Apple ID** for signing. Free: the app runs for 7 days, then must be installed again. Apple Developer
  Program ($99/year): it runs for a year, and TestFlight works.
- An **iPhone with the Spotify app** (the Spotify SDK doesn't work in the simulator), with Developer Mode turned on
- In the **Spotify dashboard**, tick iOS and add the bundle ID `app.spotifyparty.mobile` under iOS app bundles

```bash
git clone https://github.com/fbattke-de/dancehost.git
cd dancehost
./build-ios.sh
```

`build-ios.sh` installs the packages, downloads Spotify's iOS SDK (not in git), generates the Xcode project,
runs `pod install`, and opens Xcode. There, pick your Team under Signing & Capabilities, select your
iPhone, and press Run. `NO_CLIENT_ID=1 ./build-ios.sh` ignores the Client ID in `build.local.env`; `FRESH_IOS=1` regenerates `ios/`.
If Apple refuses the bundle ID for a free account, choose another one in `app.json` (`ios.bundleIdentifier`)
and `IOS_BUNDLE_ID` in `src/lib/config.ts`, and register it in the Spotify dashboard too.

### Builds on GitHub (no local setup)

**Releases:** pushing a version tag builds both apps and puts them into a draft release, together with the
[installation instructions](docs/install.md). Check the draft on the Releases page, then publish it.

1. Set the version in `app.json`, `package.json`, `src/version.ts` and `docs/user-guide.html`, commit it, and push.
2. `git tag v<version> && git push origin v<version>`

Release builds contain no Client ID, so everyone enters their own on the login screen.

**Single builds:** the Actions tab has the workflows **Android APK** and **iOS app** ("Run workflow" starts them). The
files are on the run's page. To build your Client ID into them, add it as the repository variable `SPOTIFY_CLIENT_ID`.

Both need this under Settings > Secrets and variables > Actions:
- Secret `ANDROID_KEYSTORE_BASE64`: your signing key, the output of `base64 -w0 signing/android-signing.keystore`.
- Variable `SPOTIFY_CLIENT_ID`: optional, see above.

The iOS build runs on a GitHub Mac and produces an **unsigned** `.ipa`, because signing needs an Apple account. In a
private repo, Mac minutes count 10 times against the free Actions minutes.

## Using it at a party

- The app always uses its own dark theme, whatever the phone's light/dark setting, and keeps its content clear of
  the phone's status bar and gesture bar.
- The app controls Spotify through Spotify Connect: open Spotify on the phone or speaker that plays the music,
  then pick it under "Device" in the player bar.
- The app feeds Spotify one song at a time (queuing the next one early in the current song). Shortly before each
  song ends, it checks Spotify's queue and skips songs that don't belong there, also without internet. On Android it controls the
  Spotify app on the phone directly when it can, and keeps running in the background with a notification while
  a party plays. On the web version, keep the app open in the foreground (it keeps the screen on); if the phone
  locks, Spotify plays at most one more song.
- Mixes and the backup can use your own playlists, playlists you follow and public playlists found by searching
  Spotify. Playlists made by Spotify itself can't be read; copy their songs into a playlist of your own.
- BPM is looked up from ReccoBeats and Deezer (free, no account) when "Try to get song BPM from online sources" is on
  in Settings. Songs they don't know show no BPM.

## User guide

The user guide is `docs/user-guide.html`, a self-contained page. The app shows it offline: "Read the docs" on the
login screen and in Settings. `npm run guide` copies it to `public/guide.html` for the web build and to
`src/guide/guideHtml.native.ts` for the phone app. Both copies are generated (gitignored): `npm install`,
`npm run build:web` and `build-android.sh` create them, so run `npm run guide` by hand only to see
a change in the dev server.

## Settings backup

Settings › Backup › Export setup saves everything as one JSON file: settings, mixes, structures, blends, song tags,
song tempos, all parties and plans, songs skipped in Find new songs, and answers in Duplicate songs (and a custom
Client ID, if set). On the web it is a download, on phones it
opens the share sheet. Import setup loads such a file on another device: it replaces the settings, mixes, structures,
blends and song tags there, and adds everything else to what is already there.

The same data is part of the phone's own backup (`plugins/withPhoneBackup.js`): Google's on Android, also when copying
to a new phone, and Apple's on iOS (untested). On Android, the Spotify login stays out. A new stored value belongs in
the export as well; `test/undo.test.tsx` fails until it is either exported or listed as left out.

## Code layout

- `src/engine/`: the party logic (manual and auto parts, mixes, structures, duplicate detection, played
  tracking), plain TypeScript with unit tests.
- `src/lib/`: Spotify login and API, storage, BPM lookup.
- `src/state/`: app state (login, stored data, the party and the player loop).
- `src/app/`: screens (Expo Router).
- In the code, mixes are still called rulesets (type `Ruleset`, route `/ruleset/[id]`, storage key `rulesets`), so
  existing data and export files keep working.
- The app used to be called Spotify Party. Internal names still say `spotifyparty`: the Android package and iOS bundle
  ID, the login redirect `spotifyparty://`, the storage keys, and the marker in export files. Changing them would
  make installed apps lose their data or their login, so leave them as they are.

## License

Copyright (C) 2026 fbattke-de and contributors.

DanceHost is free software: you can redistribute it and modify it under the terms of version 3 of the GNU General Public
License, see [LICENSE](LICENSE). It comes without any warranty. An [additional permission](LICENSE-EXCEPTION.md) allows
combining it with Spotify's Android and iOS SDKs and passing on the result, for example as an APK.

In short: you may use, change and share the app. If you pass on a changed version, you have to publish its source code
under the same license.

The packages it uses have their own licenses, see `package-lock.json`. Spotify's SDKs aren't in this repo. The build scripts
download them, and [Spotify's terms](https://developer.spotify.com/terms) apply to them.
