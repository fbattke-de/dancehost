#!/usr/bin/env bash
# Downloads Spotify's iOS SDK (SpotifyiOS.xcframework, github.com/spotify/ios-sdk) into the
# spotify-app-remote module. Run once on the Mac before `npx expo prebuild -p ios` / `pod install`.
set -euo pipefail
VERSION="${SPOTIFY_IOS_SDK_VERSION:-v5.0.1}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/modules/spotify-app-remote/ios/SpotifyiOS.xcframework"
if [ -d "$DEST" ]; then
  echo "Already there: $DEST"
  exit 0
fi
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
git clone --quiet --depth 1 --branch "$VERSION" --filter=blob:none --sparse https://github.com/spotify/ios-sdk.git "$TMP/sdk"
git -C "$TMP/sdk" sparse-checkout set SpotifyiOS.xcframework
mv "$TMP/sdk/SpotifyiOS.xcframework" "$DEST"
echo "Spotify iOS SDK $VERSION -> $DEST"
