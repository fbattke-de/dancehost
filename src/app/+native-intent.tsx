import { Platform } from 'react-native';
import { AppRemote } from '../../modules/spotify-app-remote';
import { NATIVE_REDIRECT_URI } from '../lib/config';

/**
 * iOS: when the app asked the Spotify app for a token (direct connection), Spotify comes back with
 * spotifyparty://callback#access_token=…. Hand that to the Spotify module and stay on the current
 * screen. (The normal login on iOS never comes through here: its browser sheet catches the link.)
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    if (Platform.OS === 'ios' && AppRemote?.handleAuthUrl && path.startsWith(NATIVE_REDIRECT_URI)) {
      void AppRemote.handleAuthUrl(path).catch(() => undefined);
      return initial ? '/' : null;
    }
  } catch {
    // Never crash on an incoming link.
  }
  return path;
}
