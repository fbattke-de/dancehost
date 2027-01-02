import type { Track } from './types';

const VERSION_WORDS =
  /\b(remaster(ed)?|single version|album version|radio edit|radio version|mono|stereo|deluxe|bonus track|original mix|explicit|clean)\b/i;

function stripDiacritics(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Letters of another script than Latin (Cyrillic, Greek, Chinese…). */
const OTHER_SCRIPT = /(?!\p{Script=Latin})\p{L}/u;

/**
 * Drops everything but letters and digits. Texts in Latin script keep only a-z and 0-9, as they
 * always did: song tags are stored under these keys.
 */
function lettersOnly(s: string): string {
  return s.replace(OTHER_SCRIPT.test(s) ? /[^\p{L}\p{M}\p{N}]+/gu : /[^a-z0-9]+/g, ' ').trim();
}

/** The text of a bracket names the release or a guest, not the song: "Remastered", "feat. X". In lower case. */
export function isReleaseNote(inner: string): boolean {
  return VERSION_WORDS.test(inner) || /^\s*(feat|ft|with)\.?\s/.test(inner);
}

/** Normalizes a song title so that re-releases of the same recording compare equal. */
export function normalizeTitle(title: string): string {
  let t = stripDiacritics(title).toLowerCase();
  // Remove " - 2011 Remaster" style suffixes and "(Remastered)" style parentheses
  // that only describe the release, not the recording.
  t = t.replace(/\s+-\s+([^-]*)$/g, (m, suffix: string) => (VERSION_WORDS.test(suffix) ? '' : m));
  t = t.replace(/[([]([^)\]]*)[)\]]/g, (m, inner: string) => (isReleaseNote(inner) ? '' : m));
  return lettersOnly(t);
}

export function normalizeArtist(artist: string): string {
  return lettersOnly(
    stripDiacritics(artist)
      .toLowerCase()
      .replace(/^the\s+/, ''),
  );
}

/**
 * All identity keys of a song. Two tracks are the same song if they share any key.
 * The ISRC identifies a recording across re-releases; title + main artist catches
 * cases where the ISRC differs (e.g. compilation copies).
 */
const keyCache = new WeakMap<Track, string[]>();

export function songKeys(track: Track): string[] {
  const cached = keyCache.get(track);
  if (cached) return cached;
  const keys: string[] = [];
  if (track.isrc) keys.push('isrc:' + track.isrc.toUpperCase());
  const title = normalizeTitle(track.name);
  const artist = track.artists.length ? normalizeArtist(track.artists[0]) : '';
  if (title) keys.push(`ta:${title}|${artist}`);
  if (keys.length === 0) keys.push('uri:' + track.uri);
  keyCache.set(track, keys);
  return keys;
}

/** Normalized names of all artists of a song (for keeping songs by one artist apart). */
export function artistKeys(track: Track): string[] {
  let keys = artistCache.get(track);
  if (!keys) artistCache.set(track, (keys = track.artists.map(normalizeArtist).filter(Boolean)));
  return keys;
}
const artistCache = new WeakMap<Track, string[]>();

export function isUsed(track: Track, used: Set<string>): boolean {
  return songKeys(track).some((k) => used.has(k));
}

export function addKeys(track: Track, used: Set<string>): void {
  for (const k of songKeys(track)) used.add(k);
}
