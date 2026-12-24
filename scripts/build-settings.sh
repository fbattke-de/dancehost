# Read by build-android.sh and build-ios.sh (". scripts/build-settings.sh" from the repo root): loads build.local.env
# if it exists. Variables already set in the environment win over the file.
_id=${SPOTIFY_CLIENT_ID:-} _keystore=${SPOTIFYPARTY_KEYSTORE:-} _sha1=${SPOTIFYPARTY_KEY_SHA1:-}
if [ -f build.local.env ]; then . ./build.local.env; fi
SPOTIFY_CLIENT_ID=${_id:-${SPOTIFY_CLIENT_ID:-}}
SPOTIFYPARTY_KEYSTORE=${_keystore:-${SPOTIFYPARTY_KEYSTORE:-}}
SPOTIFYPARTY_KEY_SHA1=${_sha1:-${SPOTIFYPARTY_KEY_SHA1:-}}
if [ "${NO_CLIENT_ID:-}" = 1 ]; then SPOTIFY_CLIENT_ID=; fi
