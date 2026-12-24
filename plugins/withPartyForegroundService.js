// Declares the foreground service used while a party plays (Android), so the app keeps
// following Spotify when it is in the background or the screen is off.
const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

const SERVICE = 'com.asterinet.react.bgactions.RNBackgroundActionsTask';

module.exports = function withPartyForegroundService(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults;
    const perms = [
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.WAKE_LOCK',
    ];
    manifest.manifest['uses-permission'] = manifest.manifest['uses-permission'] ?? [];
    for (const p of perms) {
      if (!manifest.manifest['uses-permission'].some((x) => x.$['android:name'] === p))
        manifest.manifest['uses-permission'].push({ $: { 'android:name': p } });
    }
    manifest.manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    app.service = (app.service ?? []).filter((s) => s.$['android:name'] !== SERVICE);
    app.service.push({
      $: { 'android:name': SERVICE, 'android:foregroundServiceType': 'specialUse', 'android:exported': 'false', 'tools:replace': 'android:foregroundServiceType' },
      property: [
        {
          $: {
            'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
            'android:value': 'Keeps a dance party playlist going: starts the next song on Spotify while the app is in the background.',
          },
        },
      ],
    });
    return cfg;
  });
};
