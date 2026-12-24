import { Platform } from 'react-native';

/**
 * Client ID built into this package, so it logs in without the setup step. Set at build time with
 * EXPO_PUBLIC_PRESET_CLIENT_ID (build-android.sh and build-ios.sh take it from build.local.env); empty for the web app.
 */
export const PRESET_CLIENT_ID: string | null = process.env.EXPO_PUBLIC_PRESET_CLIENT_ID || null;

export const SPOTIFY_SCOPES = [
  'user-read-private',
  'playlist-read-private',
  'playlist-read-collaborative',
  'playlist-modify-private',
  'playlist-modify-public',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  // Android/iOS app: lets the Spotify app on the phone accept commands from this app directly.
  ...(Platform.OS === 'android' || Platform.OS === 'ios' ? ['app-remote-control'] : []),
];

export const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
export const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
export const SPOTIFY_API = 'https://api.spotify.com/v1';

/** Redirect used by the Android/iOS app. Must be registered in the Spotify dashboard. */
export const NATIVE_REDIRECT_URI = 'spotifyparty://callback';

/** iOS app identity (bundle ID), registered in the Spotify dashboard (iOS app bundles) for the direct connection. */
export const IOS_BUNDLE_ID = 'app.spotifyparty.mobile';

/** Android app identity, registered in the Spotify dashboard (Android packages) for the direct connection. */
export const ANDROID_PACKAGE = 'app.spotifyparty.mobile';
/** SHA-1 of the key this APK is signed with (set by build-android.sh); null in other builds. */
export const ANDROID_SHA1: string | null = process.env.EXPO_PUBLIC_ANDROID_SHA1 || null;
