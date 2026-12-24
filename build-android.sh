#!/bin/sh
# Builds an installable Android APK locally (no Expo account needed).
# Output: android/app/build/outputs/apk/release/app-release.apk
set -e
cd "$(dirname "$0")"
export ANDROID_HOME="${ANDROID_HOME:-/opt/android-sdk}"
export JAVA_HOME="${JAVA_HOME:-/opt/android-studio/jbr}"
# Your own settings (Client ID, signing key) come from build.local.env, see build.local.env.example.
. scripts/build-settings.sh
KEYSTORE="${SPOTIFYPARTY_KEYSTORE:-$PWD/signing/android-signing.keystore}"
case "$KEYSTORE" in /*) ;; *) KEYSTORE="$PWD/$KEYSTORE" ;; esac
if [ ! -f "$KEYSTORE" ]; then
  echo "Signing key not found: $KEYSTORE. README.md, \"Signing key\", shows how to create one." >&2; exit 1
fi
# With a Client ID built in, the APK logs in without the setup step. NO_CLIENT_ID=1 leaves it out (then the login
# page asks for one).
export EXPO_PUBLIC_PRESET_CLIENT_ID="$SPOTIFY_CLIENT_ID"
echo "Preset Client ID: ${EXPO_PUBLIC_PRESET_CLIENT_ID:-none}"
# The key's SHA-1 has to be registered in the Spotify dashboard (Android packages) for the direct connection to the
# Spotify app; the app shows it on its setup page. New APKs only install over old ones signed with the same key.
SHA1=$("$JAVA_HOME/bin/keytool" -list -v -keystore "$KEYSTORE" -alias androiddebugkey -storepass android 2>/dev/null | grep -m1 'SHA1:' | awk '{print $2}')
if [ -z "$SHA1" ]; then echo "Can't read $KEYSTORE: it needs the alias androiddebugkey and the password android." >&2; exit 1; fi
if [ -n "$SPOTIFYPARTY_KEY_SHA1" ] && [ "$SHA1" != "$SPOTIFYPARTY_KEY_SHA1" ]; then
  echo "Signing key SHA-1 is $SHA1, expected $SPOTIFYPARTY_KEY_SHA1: stopping." >&2; exit 1
fi
echo "Signing SHA-1: $SHA1"
export EXPO_PUBLIC_ANDROID_SHA1="$SHA1"
./scripts/fetch-spotify-android-sdk.sh   # Spotify's App Remote library, not in git
node scripts/gen-guide.mjs   # the offline manual (gitignored copy of docs/user-guide.html)
[ -d android ] || npx expo prebuild --platform android --no-install
cd android
cp "$KEYSTORE" app/debug.keystore   # the generated project signs release builds with this file
# The Android version name (shown in Android's app info) always follows the app version in app.json.
VERSION=$(node -p "require('../app.json').expo.version")
sed -i -E "s/^( *versionName ).*/\1\"$VERSION\"/" app/build.gradle
# So does the name under the icon: android/ may have been generated before a rename.
NAME=$(node -p "require('../app.json').expo.name")
sed -i -E "s|(<string name=\"app_name\">)[^<]*|\1$NAME|" app/src/main/res/values/strings.xml
echo "Android versionName: $(grep -m1 -E '^ *versionName ' app/build.gradle | awk '{print $2}')"
# Keep the build light on memory: phones only (arm64), fewer workers, no daemon left running.
sed -i -e 's/^org.gradle.jvmargs=.*/org.gradle.jvmargs=-Xmx'"${GRADLE_HEAP:-1536m}"' -XX:MaxMetaspaceSize='"${GRADLE_METASPACE:-512m}"'/' \
  -e 's/^org.gradle.parallel=.*/org.gradle.parallel=false/' \
  -e 's/^reactNativeArchitectures=.*/reactNativeArchitectures=arm64-v8a/' gradle.properties
sed -i -e '/^org.gradle.workers.max=/d' -e '/^kotlin.compiler.execution.strategy=/d' gradle.properties
# Up to 3 workers (memory is capped by build-lowmem.sh, CPU priority is lowest), and Kotlin compiled inside Gradle instead of a second, separate JVM.
printf '\norg.gradle.workers.max=%s\nkotlin.compiler.execution.strategy=in-process\n' "${GRADLE_WORKERS:-3}" >> gradle.properties
./gradlew --no-daemon --init-script ../scripts/low-mem.init.gradle assembleRelease
# Nothing left running afterwards.
./gradlew --stop >/dev/null 2>&1 || true
echo "APK: $(pwd)/app/build/outputs/apk/release/app-release.apk"
