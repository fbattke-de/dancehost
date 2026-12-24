This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building

This project does not use EAS (no Expo or Apple developer account). Builds are local or on GitHub Actions; see the project notes below.

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Project notes for builds and deploys

- If `AGENTS.local.md` exists, read it too: it holds the notes for this computer (release commands, tool locations, when to ask before building or deploying). It is ignored by git. Keep names, personal paths and machine details there, never in committed files.
- Android APK: `./build-android.sh` (no Expo account). `NO_CLIENT_ID=1 ./build-android.sh` leaves out the built-in Spotify Client ID.
- Web: `npx expo export --platform web` → `dist/`, which can go to any static host.
- App version: `src/version.ts` and `app.json`.
- User guide: edit only `docs/user-guide.html`, then run `npm run guide` and commit `docs/user-guide.md` and `docs/guide-images/` with it.
- Own build settings (Spotify Client ID, signing key path) go in `build.local.env`, ignored by git; `build.local.env.example` explains them. Never put a Client ID into committed files.
- Android signing key: never commit it. README.md, "Signing key", shows how to create one; its SHA-1 must be registered in the Spotify dashboard.
- Memory-limited builds (Linux with systemd): `./build-lowmem.sh <command>` caps a build at 4 GB of memory and gives it the lowest CPU and disk priority.
- **iOS (native)**: same branch as Android and web, not compiled yet (needs a Mac). Keep iOS-only code behind platform checks so the other builds don't change. See `docs/ios-build.md`; `./build-ios.sh` on the Mac. The Spotify iOS SDK is downloaded by `scripts/fetch-spotify-ios-sdk.sh`, not committed.
