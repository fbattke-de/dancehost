# iOS app (native) — status and what's missing

The code and config for a native iPhone app are ready but have never been
compiled: that needs a Mac with Xcode. The iPhone web app is unchanged and keeps working.

## What's in place

- **Direct connection to Spotify on the iPhone**, like the Android app: the `spotify-app-remote`
  module now has an iOS side (`modules/spotify-app-remote/ios/SpotifyAppRemoteModule.swift`) built on
  Spotify's iOS SDK v5.0.1 (`SPTAppRemote`). Same JS interface as Android: play, queue, skip, pause,
  resume, seek, player state. `src/lib/player.ts` uses it on iOS and falls back to the Web API with
  the same yellow banner when it can't connect.
- **Login token reused**: iOS needs an access token to connect. The app passes the token from the
  normal login, which now also asks for `app-remote-control` on iOS. If Spotify doesn't accept it,
  the "Connect to Spotify app" button opens Spotify once to get its own token; Spotify then returns
  through `spotifyparty://callback`, which `src/app/+native-intent.tsx` hands to the module without
  leaving the current screen.
- **Keeps running in the background** during a party (silent audio mixed with Spotify, see below),
  so locking the phone or switching apps doesn't stop the party. If the direct connection drops
  meanwhile, it carries on over the internet and reconnects when the app is back in front.
- **Config**: `LSApplicationQueriesSchemes: spotify` in app.json (to detect the Spotify app), bundle ID
  `app.spotifyparty.mobile`, URL scheme `spotifyparty`. Login setup screen shows the iOS dashboard step.
- **Build helper**: `./build-ios.sh` (Mac only) installs packages, downloads the Spotify SDK
  (`scripts/fetch-spotify-ios-sdk.sh`; the framework is not in git), generates the Xcode project,
  runs `pod install` and opens Xcode. `NO_CLIENT_ID=1` leaves the Client ID out.

Checked on Linux: TypeScript and all tests pass, `expo prebuild -p ios` generates the
project with the right Info.plist, and autolinking picks up the iOS module. The Swift code itself
has not been compiled.

## Still missing to build and sign

1. **A Mac** with a current Xcode (Expo SDK 58 needs iOS 16.4+; use the Xcode version Expo SDK 58
   lists), Node, and CocoaPods. A borrowed Mac works; so does a cloud Mac (e.g. MacinCloud), or an
   EAS cloud build if you ever make an Expo account.
2. **Signing — pick one:**
   - *Free Apple ID ("Personal Team")*: install from Xcode onto your own iPhone over USB. The app
     stops opening after **7 days** and must be reinstalled from the Mac. Up to 3 apps.
   - *Apple Developer Program, $99/year*: the app runs for a year, and you can hand it out through
     TestFlight (up to 100 testers by email, no Mac needed on their side).
3. **Bundle ID**: Apple may refuse `app.spotifyparty.mobile` for a free Personal Team if it's taken;
   then pick another one (e.g. `de.<yourname>.spotifyparty`), set it in app.json `ios.bundleIdentifier`
   and `IOS_BUNDLE_ID` in `src/lib/config.ts`.
4. **Spotify dashboard**: in your Spotify app's settings tick **iOS** and add the bundle ID under
   iOS app bundles. The redirect URI `spotifyparty://callback` is already registered.
5. **A real iPhone with the Spotify app installed** (the Spotify SDK doesn't work in the simulator),
   with Developer Mode turned on (Settings > Privacy & Security, appears after the first Xcode install).

## To test on the first build

- Whether Spotify accepts the login token for the direct connection (expected to). If not, the
  button "Connect to Spotify app" fetches a token through the Spotify app instead.
- **Background**: iOS suspends apps that aren't on screen. While a party plays, the app now keeps
  itself running by playing silence in the background (background mode "audio"), mixed with Spotify
  so you never hear it or lose Spotify's sound. It stops when the party ends or stays paused for
  2 minutes, like the Android notification. To test: lock the phone mid-party and check that songs
  keep advancing past the queued one, and that a phone call or another app's sound doesn't stop it
  for good. If iOS drops the direct connection in the background, the app continues over the
  internet and reconnects when you open it again.
  Apple doesn't allow this trick in App Store apps; it's fine for installs from Xcode and for
  TestFlight internal testers. The fallback, if it ever fails: Spotify still finishes the current
  song and the queued next one.
- Swift compile errors, if any, will be small API-name mismatches in `SpotifyAppRemoteModule.swift`.
