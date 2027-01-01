import { Directory, File, Paths } from 'expo-file-system';
import type { Track } from '../engine/types';
import type { PoolIndex } from './playlistLibrary';

/** Song lists stay on the phone when the app closes. */
export const SAVES_POOLS = true;

/**
 * The songs of playlists read before, for when there is no internet. Files rather than AsyncStorage,
 * which is small on Android and goes into the phone's backup. Losing them does no harm, so nothing here
 * ever fails: a playlist that can't be saved or read is simply not there.
 */
const folder = () => new Directory(Paths.document, 'playlist-songs');
const fileOf = (playlistId: string) => new File(folder(), `${playlistId.replace(/[^\w-]/g, '_')}.json`);

/** What is known about the saved lists. Next to them, so it can't outlive them in a phone backup. */
const indexFile = () => new File(folder(), '_index.json');

async function write(file: File, value: unknown): Promise<void> {
  const dir = folder();
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  if (!file.exists) file.create();
  await file.write(JSON.stringify(value));
}

/** False if it could not be saved. */
export async function savePool(playlistId: string, songs: Track[]): Promise<boolean> {
  try {
    await write(fileOf(playlistId), songs);
    return true;
  } catch (e) {
    console.warn(`Could not save the songs of playlist ${playlistId}`, e);
    return false;
  }
}

export function hasPool(playlistId: string): boolean {
  try {
    return fileOf(playlistId).exists;
  } catch {
    return false;
  }
}

export async function saveIndex(index: PoolIndex): Promise<void> {
  try {
    await write(indexFile(), index);
  } catch (e) {
    console.warn('Could not save the list of saved playlists', e);
  }
}

export async function readIndex(): Promise<PoolIndex | null> {
  try {
    const file = indexFile();
    if (!file.exists) return null;
    const index: unknown = JSON.parse(await file.text());
    return index && typeof index === 'object' ? (index as PoolIndex) : null;
  } catch (e) {
    // Damaged: every playlist counts as unknown and is read again.
    console.warn('Could not read the list of saved playlists', e);
    return null;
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
