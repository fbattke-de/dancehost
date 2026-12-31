import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/** Small secrets (tokens). Keychain/Keystore on phones, localStorage on the web. */
export async function getSecret(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(key) ?? null;
  return SecureStore.getItemAsync(key);
}

export async function setSecret(key: string, value: string | null): Promise<void> {
  if (Platform.OS === 'web') {
    if (value === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, value);
    return;
  }
  if (value === null) await SecureStore.deleteItemAsync(key);
  else await SecureStore.setItemAsync(key, value);
}

let onError: ((what: 'read' | 'save', e: unknown) => void) | null = null;

/** Called when something could not be read from or saved on the device (for example, the storage is full). */
export function onStorageError(fn: ((what: 'read' | 'save', e: unknown) => void) | null): void {
  onError = fn;
}

/**
 * Reads a value. ok is false when the storage could not be read (after three tries): the value is
 * then only the fallback, and must not be saved over what is really stored.
 */
export async function readJSON<T>(key: string, fallback: T): Promise<{ ok: boolean; value: T }> {
  let raw: string | null = null;
  for (let attempt = 1; ; attempt++) {
    try {
      raw = await AsyncStorage.getItem(key);
      break;
    } catch (e) {
      if (attempt >= 3) {
        console.warn(`Could not read ${key}`, e);
        onError?.('read', e);
        return { ok: false, value: fallback };
      }
      await new Promise((r) => setTimeout(r, 200 * attempt));
    }
  }
  try {
    return { ok: true, value: raw ? (JSON.parse(raw) as T) : fallback };
  } catch (e) {
    // Damaged: go on without it, but keep a copy of what was there.
    console.warn(`Damaged value for ${key}`, e);
    await AsyncStorage.setItem(`${key}.damaged`, raw!).catch(() => undefined);
    return { ok: true, value: fallback };
  }
}

export async function getJSON<T>(key: string, fallback: T): Promise<T> {
  return (await readJSON(key, fallback)).value;
}

/** Saves a value; false if that failed. Never throws: a failure is reported through onStorageError. */
export async function setJSON(key: string, value: unknown): Promise<boolean> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    console.warn(`Could not save ${key}`, e);
    onError?.('save', e);
    return false;
  }
}

export async function removeKey(key: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(key);
  } catch (e) {
    console.warn(`Could not remove ${key}`, e);
  }
}

export const KEYS = {
  token: 'spotifyparty.token',
  clientId: 'spotifyparty.clientId.v1',
  tagCatalog: 'spotifyparty.tagCatalog.v1',
  /** Tags per song (by song identity, see engine/songTags). */
  songTags: 'spotifyparty.songTags.v1',
  rulesets: 'spotifyparty.rulesets.v1',
  structures: 'spotifyparty.structures.v1',
  blends: 'spotifyparty.blends.v1',
  settings: 'spotifyparty.settings.v1',
  /** Older versions: all parties in one entry (now one entry per party, see partyStorage). */
  parties: 'spotifyparty.parties.v1',
  /** The party shown. */
  activeParty: 'spotifyparty.activeParty.v1',
  /** The party that plays (or played last), which may be another one than the one shown. */
  liveParty: 'spotifyparty.liveParty.v1',
  /** What the app put into Spotify's queue (see engine/ownQueue). */
  ownQueue: 'spotifyparty.ownQueue.v1',
  /** The user's answers to "same song or different?" (see engine/duplicates). */
  dupAnswers: 'spotifyparty.dupAnswers.v1',
  /** Playlists left out of the check for duplicate songs. */
  dupSkip: 'spotifyparty.dupSkip.v1',
  /** How many duplicates the last check found. */
  dupSummary: 'spotifyparty.dupSummary.v1',
  /** Find new songs: songs skipped, and where the user stopped (see engine/newSongs). */
  newSongs: 'spotifyparty.newSongs.v1',
  /** Find new songs: the playlists chosen last. */
  newSongsLast: 'spotifyparty.newSongsLast.v1',
  playlistCache: 'spotifyparty.playlists.v1',
} as const;
