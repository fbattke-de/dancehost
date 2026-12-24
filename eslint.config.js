// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'android/*', 'ios/*', 'src/guide/*', 'modules/spotify-app-remote/android/build/*'],
  },
  {
    rules: {
      // Apostrophes and quotes in text are fine in React Native.
      'react/no-unescaped-entities': 'off',
      // The app keeps the latest state in refs on purpose (read by timers and Spotify checks).
      'react-hooks/refs': 'off',
      // Loading data when a screen opens sets state from an effect; that is intended here.
      'react-hooks/set-state-in-effect': 'off',
      // Reports Date.now() inside callbacks created during render, which run later, not during render.
      'react-hooks/purity': 'off',
    },
  },
]);
