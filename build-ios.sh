#!/usr/bin/env bash
# iOS build (needs a Mac with Xcode and CocoaPods; see docs/ios-build.md).
# Prepares the Xcode project and opens it; signing and installing happen in Xcode.
#   ./build-ios.sh                 with the Client ID from build.local.env built in (see build.local.env.example)
#   NO_CLIENT_ID=1 ./build-ios.sh  without it (login asks for a Client ID)
set -euo pipefail
cd "$(dirname "$0")"
[ "$(uname)" = "Darwin" ] || { echo "iOS builds need a Mac with Xcode."; exit 1; }
# Xcode bundles the JS itself, so the Client ID goes into .env.local (gitignored), which Expo reads.
. scripts/build-settings.sh
echo "Preset Client ID: ${SPOTIFY_CLIENT_ID:-none}"
if [ -n "$SPOTIFY_CLIENT_ID" ]; then
  echo "EXPO_PUBLIC_PRESET_CLIENT_ID=$SPOTIFY_CLIENT_ID" > .env.local
else
  rm -f .env.local
fi
npm ci
./scripts/fetch-spotify-ios-sdk.sh
# ios/ is generated; regenerate it after app.json or native-module changes.
[ -d ios ] && [ -z "${FRESH_IOS:-}" ] || { rm -rf ios; npx expo prebuild -p ios; }
(cd ios && pod install)
echo "Opening Xcode: pick your Team under Signing & Capabilities, select your iPhone, press Run."
echo "For a Release build: Product > Scheme > Edit Scheme > Run > Build Configuration = Release."
open ios/*.xcworkspace
