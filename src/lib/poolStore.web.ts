import type { Track } from '../engine/types';

/**
 * The web version saves no playlist songs: it plays through the internet, so it can't run a party
 * without it, and the browser's small storage is needed for parties and mixes.
 */
export async function savePool(_playlistId: string, _songs: Track[]): Promise<void> {}
export async function readPool(_playlistId: string): Promise<Track[] | null> {
  return null;
}
export async function forgetPool(_playlistId: string): Promise<void> {}
