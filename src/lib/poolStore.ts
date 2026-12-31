import { Directory, File, Paths } from 'expo-file-system';
import type { Track } from '../engine/types';

/**
 * The songs of playlists read before, for when there is no internet. Files rather than AsyncStorage,
 * which is small on Android and goes into the phone's backup. Losing them does no harm, so nothing here
 * ever fails: a playlist that can't be saved or read is simply not there.
 */
const folder = () => new Directory(Paths.document, 'playlist-songs');
const fileOf = (playlistId: string) => new File(folder(), `${playlistId.replace(/[^\w-]/g, '_')}.json`);

export async function savePool(playlistId: string, songs: Track[]): Promise<void> {
  try {
    const dir = folder();
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const file = fileOf(playlistId);
    if (!file.exists) file.create();
    await file.write(JSON.stringify(songs));
  } catch (e) {
    console.warn(`Could not save the songs of playlist ${playlistId}`, e);
  }
}

export async function readPool(playlistId: string): Promise<Track[] | null> {
  try {
    const file = fileOf(playlistId);
    if (!file.exists) return null;
    const songs: unknown = JSON.parse(await file.text());
    return Array.isArray(songs) ? (songs as Track[]) : null;
  } catch (e) {
    // Damaged, for example because the app was closed while writing.
    console.warn(`Could not read the saved songs of playlist ${playlistId}`, e);
    return null;
  }
}

/** Spotify doesn't let the app read this playlist any more. */
export async function forgetPool(playlistId: string): Promise<void> {
  try {
    const file = fileOf(playlistId);
    if (file.exists) file.delete();
  } catch (e) {
    console.warn(`Could not remove the saved songs of playlist ${playlistId}`, e);
  }
}
