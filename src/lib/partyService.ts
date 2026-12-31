import { Alert, PermissionsAndroid, Platform } from 'react-native';
import { AppRemote } from '../../modules/spotify-app-remote';
import { colors } from '../theme';

/**
 * Keeps the app running in the background while a party plays, so it keeps following Spotify
 * (next song, end of party) with the screen off or another app in front.
 * - Android: a foreground service with a persistent notification.
 * - iOS app: plays silence in the background (mixed with Spotify, inaudible), since iOS otherwise
 *   suspends the app as soon as it leaves the screen.
 */
type Service = typeof import('react-native-background-actions').default;
let service: Service | null = null;
function get(): Service | null {
  if (Platform.OS !== 'android') return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  if (!service) service = require('react-native-background-actions').default as Service;
  return service;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let askedNotifications = false;

const options = (song: string) => ({
  taskName: 'party',
  taskTitle: 'DanceHost is running',
  taskDesc: song ? `Now: ${song}` : 'Keeping the party going',
  taskIcon: { name: 'ic_launcher', type: 'mipmap' },
  color: colors.accent,
  linkingURI: 'spotifyparty://party',
  foregroundServiceType: ['specialUse' as const],
});

/** The service should run now; false once stopped, also while it was still starting. */
let wanted = false;
let iosAudio = false;
let warnedNoBackground = false;

/** iOS: background mode couldn't start. Say so once: the party only goes on while the app is open. */
function warnNoBackground(e: unknown) {
  if (warnedNoBackground) return;
  warnedNoBackground = true;
  Alert.alert(
    'Keep DanceHost open',
    'The app could not keep running in the background. While it is open, the screen stays on and the party goes on as usual. If you lock the phone or switch apps, it stops moving on to the next song.\n\n' +
      (e instanceof Error ? e.message : String(e)),
  );
}

export async function startPartyService(song: string): Promise<void> {
  wanted = true;
  if (Platform.OS === 'ios') {
    if (iosAudio || !AppRemote?.startBackgroundAudio) return;
    iosAudio = true;
    await AppRemote.startBackgroundAudio().catch((e: unknown) => {
      iosAudio = false; // Without it the party still works while the app is in front.
      warnNoBackground(e);
    });
    return;
  }
  const s = get();
  if (!s) return;
  try {
    if (s.isRunning()) {
      await s.updateNotification({ taskDesc: song ? `Now: ${song}` : 'Keeping the party going' });
      return;
    }
    if (!askedNotifications && Number(Platform.Version) >= 33) {
      askedNotifications = true;
      await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS' as never).catch(() => undefined);
    }
    if (!wanted) return; // Stopped while the phone asked about notifications.
    // The task only has to stay alive; the party logic runs in the app's normal timers.
    await s.start(async () => {
      while (s.isRunning()) await sleep(10_000);
    }, options(song));
    if (!wanted) await s.stop();
  } catch {
    // Without the service the party still works while the app is in front.
  }
}

export async function stopPartyService(): Promise<void> {
  wanted = false;
  if (Platform.OS === 'ios') {
    if (iosAudio) AppRemote?.stopBackgroundAudio?.();
    iosAudio = false;
    return;
  }
  // Without the service, Android 17 would ignore bringing the sound back.
  AppRemote?.unmute?.();
  const s = get();
  if (!s?.isRunning()) return;
  await s.stop().catch(() => undefined);
}
