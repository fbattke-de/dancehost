#!/bin/sh
# Downloads Spotify's Android SDK (App Remote, github.com/spotify/android-sdk) into the spotify-app-remote module and
# checks that it is exactly the expected file. build-android.sh runs this; the file is not in git.
# For another version, change VERSION, TAG and SHA256 here, and the file name in modules/spotify-app-remote/android/build.gradle
# and plugins/withSpotifyAppRemote.js.
set -eu
VERSION=0.8.0
TAG=v0.8.0-appremote_v2.1.0-auth
SHA256=b5a6dd880eaf01f63a871cba9ef7af77c341f8a94ffc8fdf2e9021f9a9d4c198
FILE="spotify-app-remote-release-$VERSION.aar"
DIR="$(cd "$(dirname "$0")/.." && pwd)/modules/spotify-app-remote/android/libs"
matches() { [ -f "$1" ] && echo "$SHA256  $1" | sha256sum -c --status -; }

if matches "$DIR/$FILE"; then echo "Spotify Android SDK $VERSION: already there"; exit 0; fi
mkdir -p "$DIR"
trap 'rm -f "$DIR/$FILE.part"' EXIT
curl -fsSL --retry 3 --max-time 120 -o "$DIR/$FILE.part" \
  "https://github.com/spotify/android-sdk/releases/download/$TAG/$FILE"
if ! matches "$DIR/$FILE.part"; then
  echo "The downloaded $FILE is not the expected file (SHA-256 differs): stopping." >&2; exit 1
fi
mv "$DIR/$FILE.part" "$DIR/$FILE"
echo "Spotify Android SDK $VERSION: downloaded"
