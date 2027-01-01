import { songKeys } from './songKey';
import type { Track } from './types';

/** Letters that don't consist of a plain letter and an accent. */
const PLAIN: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };

/** One character as it counts for the search: lower case, no accent; other signs are spaces or nothing. */
function foldChar(c: string): string {
  const plain = c
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[ßæœøłđðþı]/g, (x) => PLAIN[x]);
  // "Don't" is found with "dont".
  return plain.replace(/['’‘`´]/g, '').replace(/[^\p{L}\p{N}]/gu, ' ');
}

const ASCII = /^[a-z0-9 ]*$/;
export function fold(text: string): string {
  const lower = text.toLowerCase();
  return ASCII.test(lower) ? lower : Array.from(text, foldChar).join('');
}

/** The words to look for. */
export function searchWords(query: string): string[] {
  return [...new Set(fold(query).split(/\s+/).filter(Boolean))];
}

export interface FoundSong {
  /** The version that fits the search (of several with the same recording). */
  track: Track;
  /** The playlists the song is in, in any version. */
  playlistIds: string[];
}
interface Version {
  track: Track;
  title: string;
  text: string;
}
interface IndexedSong {
  versions: Version[];
  playlistIds: string[];
}
export type SongIndex = IndexedSong[];

const versions = new WeakMap<Track, Version>();
function versionOf(track: Track): Version {
  let v = versions.get(track);
  if (!v) {
    const title = fold(track.name).trim();
    versions.set(track, (v = { track, title, text: ` ${title} ${track.artists.map(fold).join(' ')}` }));
  }
  return v;
}

/** All songs of these playlists, each recording once (see songKeys). */
export function indexSongs(lists: { id: string; tracks: Track[] }[]): SongIndex {
  const byKey = new Map<string, IndexedSong>();
  const keysOf = new Map<IndexedSong, string[]>();
  for (const { id, tracks } of lists)
    for (const track of tracks) {
      const keys = songKeys(track);
      const same = [...new Set(keys.flatMap((k) => byKey.get(k) ?? []))];
      const song = same[0] ?? { versions: [], playlistIds: [] };
      const known = keysOf.get(song) ?? [];
      // This version connects songs that looked different so far.
      for (const other of same.slice(1)) {
        song.versions.push(...other.versions);
        for (const p of other.playlistIds) if (!song.playlistIds.includes(p)) song.playlistIds.push(p);
        known.push(...keysOf.get(other)!);
        keysOf.delete(other);
      }
      const v = versionOf(track);
      if (!song.versions.some((x) => x.text === v.text)) song.versions.push(v);
      if (!song.playlistIds.includes(id)) song.playlistIds.push(id);
      known.push(...keys.filter((k) => byKey.get(k) !== song));
      for (const k of known) byKey.set(k, song);
      keysOf.set(song, known);
    }
  return [...keysOf.keys()];
}

/** Songs with all words in title and artists, in any order. Best first: title starts with the query, whole words. */
export function searchSongs(index: SongIndex, query: string): FoundSong[] {
  const words = searchWords(query);
  if (!words.length) return [];
  const start = words.join(' ');
  const found: { song: FoundSong; rank: number; title: string }[] = [];
  for (const { versions: list, playlistIds } of index) {
    const v = list.find((x) => words.every((w) => x.text.includes(w)));
    if (!v) continue;
    const rank = v.title.startsWith(start) ? 0 : words.every((w) => v.text.includes(` ${w}`)) ? 1 : 2;
    found.push({ song: { track: v.track, playlistIds }, rank, title: v.title });
  }
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return found.sort((a, b) => a.rank - b.rank || order(a.title, b.title)).map((f) => f.song);
}

/** Whether a playlist's name has all words of the query. */
export function nameFits(name: string, query: string): boolean {
  const text = fold(name);
  return searchWords(query).every((w) => text.includes(w));
}

/** The text in parts; hit: fits a word of the query. */
export function highlight(text: string, query: string): { text: string; hit: boolean }[] {
  const chars = Array.from(text);
  let folded = '';
  /** For each folded character, the one it comes from. */
  const from: number[] = [];
  chars.forEach((c, i) => {
    for (const f of foldChar(c)) {
      folded += f;
      for (let n = 0; n < f.length; n++) from.push(i);
    }
  });
  const hit = new Set<number>();
  for (const w of searchWords(query))
    for (let at = folded.indexOf(w); at >= 0; at = folded.indexOf(w, at + 1))
      for (let i = from[at]; i <= from[at + w.length - 1]; i++) hit.add(i);
  const parts: { text: string; hit: boolean }[] = [];
  chars.forEach((c, i) => {
    const last = parts.at(-1);
    if (last && last.hit === hit.has(i)) last.text += c;
    else parts.push({ text: c, hit: hit.has(i) });
  });
  return parts;
}
