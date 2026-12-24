import { Linking, Platform } from 'react-native';
import { SpotifyClient, SpotifyError, type Device } from './spotify';

export function isNoDevice(e: unknown): boolean {
  return (
    e instanceof SpotifyError && (e.reason === 'NO_ACTIVE_DEVICE' || (e.status === 404 && /device/i.test(e.message)))
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The device to wake: the one picked in the app, else this phone, else any. */
function pick(devices: Device[], preferred: string | null): Device | null {
  return (
    devices.find((d) => d.id === preferred) ??
    devices.find((d) => d.type.toLowerCase() === 'smartphone') ??
    devices[0] ??
    null
  );
}

/** Opens the Spotify app. On the web this leaves the browser for Spotify on phones. */
export async function openSpotifyApp(): Promise<boolean> {
  try {
    if (Platform.OS === 'web') {
      window.location.href = 'spotify:';
      return true;
    }
    await Linking.openURL('spotify:');
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs a playback call; when Spotify has no active device, plays on a known but idle device, or
 * (in the Android app) opens the Spotify app and waits up to 20 s for it to appear as a device.
 * Throws the original "no device" error when nothing turns up.
 */
export async function withSpotifyDevice(
  client: SpotifyClient,
  preferred: string | null,
  run: (deviceId?: string) => Promise<void>,
  onDevice?: (id: string) => void,
  /** Spotify was seen playing a moment ago: never open the Spotify app then. */
  recentlyPlaying = false,
): Promise<void> {
  try {
    await run(preferred ?? undefined);
    return;
  } catch (e) {
    if (!isNoDevice(e)) throw e;
    // If the device list can't be loaded, the connection is the problem, not Spotify: don't open it.
    const list = await client.devices();
    let device = pick(list, preferred);
    if (!device && !recentlyPlaying && Platform.OS !== 'web' && (await openSpotifyApp())) {
      for (let i = 0; i < 14 && !device; i++) {
        await sleep(1500);
        device = pick(await client.devices().catch(() => []), preferred);
      }
    }
    if (!device) throw e;
    onDevice?.(device.id);
    await run(device.id);
  }
}
