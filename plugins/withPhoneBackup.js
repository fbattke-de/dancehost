// Puts the app's data into the phone's own backups (Google and Apple), and into the copy from an old
// Android phone to a new one. All data is in AsyncStorage: on Android the database RKStorage. By default
// neither system would back it up: expo-secure-store's rules leave databases out (so app.json switches
// them off), and AsyncStorage excludes itself on iOS.
// The Spotify login (SecureStore) stays out on Android: it is encrypted with a key that never leaves the phone.
const fs = require('node:fs');
const path = require('node:path');
const { AndroidConfig, withAndroidManifest, withDangerousMod, withInfoPlist } = require('expo/config-plugins');

// With an include, Android backs up nothing else. The other two files hold changes not yet in the first.
const INCLUDES = ['RKStorage', 'RKStorage-journal', 'RKStorage-wal'];
const includes = (indent) => INCLUDES.map((f) => `${indent}<include domain="database" path="${f}"/>`).join('\n');
const HEAD = '<?xml version="1.0" encoding="utf-8"?>\n<!-- Written by plugins/withPhoneBackup.js -->\n';

/** File name → contents, in res/xml. */
const RULES = {
  // Android 11 and older.
  phone_backup_rules: `${HEAD}<full-backup-content>\n${includes('  ')}\n</full-backup-content>\n`,
  // Android 12 and newer.
  phone_data_extraction_rules: `${HEAD}<data-extraction-rules>
  <cloud-backup>\n${includes('    ')}\n  </cloud-backup>
  <device-transfer>\n${includes('    ')}\n  </device-transfer>
</data-extraction-rules>\n`,
};

module.exports = function withPhoneBackup(config) {
  config = withInfoPlist(config, (cfg) => {
    cfg.modResults.RCTAsyncStorageExcludeFromBackup = false;
    return cfg;
  });
  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const dir = path.join(cfg.modRequest.platformProjectRoot, 'app/src/main/res/xml');
      await fs.promises.mkdir(dir, { recursive: true });
      for (const [name, xml] of Object.entries(RULES)) await fs.promises.writeFile(path.join(dir, `${name}.xml`), xml);
      return cfg;
    },
  ]);
  return withAndroidManifest(config, (cfg) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    app.$['android:allowBackup'] = 'true';
    app.$['android:fullBackupContent'] = '@xml/phone_backup_rules';
    app.$['android:dataExtractionRules'] = '@xml/phone_data_extraction_rules';
    return cfg;
  });
};
