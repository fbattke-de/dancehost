// Packages Spotify's App Remote SDK (.aar, downloaded by scripts/fetch-spotify-android-sdk.sh) into the app.
const fs = require('fs');
const path = require('path');
const { withAppBuildGradle, withDangerousMod } = require('expo/config-plugins');

const RULES = `
# Spotify App Remote SDK (uses Gson reflection; optional Jackson classes aren't shipped)
-keep class com.spotify.** { *; }
-dontwarn com.fasterxml.jackson.**
-dontwarn com.spotify.base.annotations.**
`;

const AAR = '${rootDir}/../modules/spotify-app-remote/android/libs/spotify-app-remote-release-0.8.0.aar';

module.exports = function withSpotifyAppRemote(config) {
  config = withDangerousMod(config, ['android', async (cfg) => {
    const f = path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
    const cur = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
    if (!cur.includes('Spotify App Remote SDK')) fs.writeFileSync(f, cur + RULES);
    return cfg;
  }]);
  return withAppBuildGradle(config, (cfg) => {
    if (!cfg.modResults.contents.includes('spotify-app-remote-release')) {
      cfg.modResults.contents = cfg.modResults.contents.replace(
        /dependencies\s*\{/,
        `dependencies {\n    implementation files("${AAR}")\n    implementation "com.google.code.gson:gson:2.11.0"`,
      );
    }
    return cfg;
  });
};
