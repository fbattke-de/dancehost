import type { Track } from '../engine/types';
import type { PoolIndex } from './playlistLibrary';

/**
 * The web version saves no playlist songs: it plays through the internet, so it can't run a party
 * without it, and the browser's small storage is needed for parties and mixes.
 */
export const SAVES_POOLS = false;
export async function savePool(_playlistId: string, _songs: Track[]): Promise<boolean> {
  return true;
}
export const hasPool = (_playlistId: string) => false;
export async function readPool(_playlistId: string): Promise<Track[] | null> {
  return null;
}
export async function forgetPool(_playlistId: string): Promise<void> {}
export async function saveIndex(_index: PoolIndex): Promise<void> {}
export async function readIndex(): Promise<PoolIndex | null> {
  return null;
}
