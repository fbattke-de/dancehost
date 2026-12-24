import { SpotifyError } from './spotify';

/** A message for the user about what went wrong. */
export function describe(e: unknown): string {
  if (e instanceof SpotifyError) {
    if (e.status === 404 || e.reason === 'NO_ACTIVE_DEVICE')
      return "Spotify isn't running on any device. Open Spotify on the phone or speaker that should play, then press play again.";
    if (e.status === 403 && e.reason === 'PREMIUM_REQUIRED') return 'Playback control needs Spotify Premium.';
  }
  return e instanceof Error ? e.message : String(e);
}
