import { SpotifyError } from './spotify';

/** No device plays. then: what to do on this screen once Spotify is open. */
export const noDevice = (then = 'press play again') =>
  `Spotify isn't running on any device. Open Spotify on the phone or speaker that should play, then ${then}.`;

/** A message for the user about what went wrong. */
export function describe(e: unknown): string {
  if (e instanceof SpotifyError) {
    if (e.status === 404 || e.reason === 'NO_ACTIVE_DEVICE') return noDevice();
    if (e.status === 403 && e.reason === 'PREMIUM_REQUIRED') return 'Playback control needs Spotify Premium.';
  }
  return e instanceof Error ? e.message : String(e);
}
