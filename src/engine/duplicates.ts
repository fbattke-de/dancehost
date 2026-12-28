import { artistKeys, normalizeTitle } from './songKey';
import type { Track } from './types';

/**
 * Finds the same recording more than once in the user's playlists. Spotify gives apps no audio, so
 * recordings are compared by their code (ISRC) and by title, main artist and length. Pairs these
 * can't settle are "unsure": the user listens and answers.
 */

/** Copies of one recording differ by a little silence at most. */
const SAME_LENGTH_MS = 2_000;
/** Same title and artist: up to this difference it may be another edit; beyond, it's another version. */
const MAYBE_LENGTH_MS = 20_000;
/** Same recording code but lengths this far apart: the code may be wrong. */
const CODE_LENGTH_MS = 10_000;

export interface SongList {
  id: string;
  name: string;
  tracks: Track[];
}

/** The user's answers, by pairKey. */
export type Answers = Record<string, 'same' | 'different'>;

/** One Spotify track and the playlists it is in (a playlist appears twice if the track does). */
export interface Version {
  track: Track;
  playlistIds: string[];
}

export interface Recording {
  key: string;
  versions: Version[];
  /** Why the versions count as the same: recording code, title + artist + length, or the user's answer. */
  by: 'code' | 'title' | 'answer';
}

export interface UnsurePair {
  key: string;
  a: Recording;
  b: Recording;
  why: 'length' | 'artist';
  /** How far the lengths are apart. */
  diffMs: number;
}

export interface Duplicates {
  /** Recordings that are in one playlist more than once, one entry per playlist. */
  inside: { playlistId: string; recording: Recording }[];
  /** Recordings that are in several playlists. */
  across: Recording[];
  unsure: UnsurePair[];
}

const code = (t: Track) => t.isrc?.toUpperCase();

/**
 * The same for every copy with these two recording codes, so an answer also holds for copies added
 * later. Tracks without a code, or with the same one, are told apart by their Spotify id.
 */
export function pairKey(a: Track, b: Track): string {
  const byCode = code(a) && code(b) && code(a) !== code(b);
  return (byCode ? [code(a)!, code(b)!] : [a.id, b.id]).sort().join('|');
}

/** "Count Basie" and "Count Basie Orchestra", or a shared second artist. */
function relatedArtists(a: Track, b: Track): boolean {
  const kb = artistKeys(b);
  const within = (x: string, y: string) => ` ${y} `.includes(` ${x} `);
  return artistKeys(a).some((x) => kb.some((y) => within(x, y) || within(y, x)));
}

type Relation = { is: 'same'; by: Recording['by'] } | { is: 'unsure'; why: UnsurePair['why'] } | null;

function compare(a: Track, b: Track, answers: Answers): Relation {
  const answer = answers[pairKey(a, b)];
  if (answer) return answer === 'same' ? { is: 'same', by: 'answer' } : null;
  const diff = Math.abs(a.durationMs - b.durationMs);
  if (code(a) && code(a) === code(b))
    return diff <= CODE_LENGTH_MS ? { is: 'same', by: 'code' } : { is: 'unsure', why: 'length' };
  if (diff > MAYBE_LENGTH_MS || normalizeTitle(a.name) !== normalizeTitle(b.name)) return null;
  if (artistKeys(a)[0] === artistKeys(b)[0])
    return diff <= SAME_LENGTH_MS ? { is: 'same', by: 'title' } : { is: 'unsure', why: 'length' };
  return diff <= SAME_LENGTH_MS && relatedArtists(a, b) ? { is: 'unsure', why: 'artist' } : null;
}

export function findDuplicates(lists: SongList[], answers: Answers): Duplicates {
  const versions = new Map<string, Version>();
  for (const list of lists)
    for (const track of list.tracks) {
      const have = versions.get(track.id);
      if (have) have.playlistIds.push(list.id);
      else versions.set(track.id, { track, playlistIds: [list.id] });
    }

  // Only tracks that share a code or a title need comparing.
  const buckets = new Map<string, Version[]>();
  const put = (key: string, v: Version) => {
    const list = buckets.get(key);
    if (list) list.push(v);
    else buckets.set(key, [v]);
  };
  for (const v of versions.values()) {
    if (code(v.track)) put(`code:${code(v.track)}`, v);
    const title = normalizeTitle(v.track.name);
    if (title) put(`title:${title}`, v);
  }
  const pairs: { a: Version; b: Version; rel: NonNullable<Relation> }[] = [];
  for (const list of buckets.values())
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const rel = compare(list[i].track, list[j].track, answers);
        if (rel) pairs.push({ a: list[i], b: list[j], rel });
      }

  const groupOf = new Map<Version, Recording>();
  for (const v of versions.values()) groupOf.set(v, { key: v.track.id, versions: [v], by: 'code' });
  /** The user said that a song of one group is not the same as one of the other. */
  const apart = (x: Recording, y: Recording) =>
    x.versions.some((v) => y.versions.some((w) => answers[pairKey(v.track, w.track)] === 'different'));
  // The surest matches first, so that a "different" answer splits off the least certain one.
  const RANK = { answer: 0, code: 1, title: 2 };
  const same = pairs.flatMap(({ a, b, rel }) => (rel.is === 'same' ? [{ a, b, by: rel.by }] : []));
  for (const { a, b, by } of same.sort((x, y) => RANK[x.by] - RANK[y.by])) {
    const x = groupOf.get(a)!;
    const y = groupOf.get(b)!;
    if (x === y || apart(x, y)) continue;
    x.versions.push(...y.versions);
    // The weakest reason is the one shown.
    const reasons = [x.by, y.by, by];
    x.by = reasons.includes('title') ? 'title' : reasons.includes('answer') ? 'answer' : 'code';
    for (const v of y.versions) groupOf.set(v, x);
  }

  const byTitle = (x: Recording, y: Recording) =>
    x.versions[0].track.name.localeCompare(y.versions[0].track.name, undefined, { sensitivity: 'base' });
  const recordings = [...new Set(groupOf.values())].sort(byTitle);
  const inside: Duplicates['inside'] = [];
  for (const list of lists)
    for (const recording of recordings)
      if (copiesIn(recording, list.id) > 1) inside.push({ playlistId: list.id, recording });
  const across = recordings.filter((r) => new Set(r.versions.flatMap((v) => v.playlistIds)).size > 1);

  const unsure = new Map<string, UnsurePair>();
  for (const { a, b, rel } of pairs) {
    if (rel.is !== 'unsure') continue;
    const x = groupOf.get(a)!;
    const y = groupOf.get(b)!;
    const key = [x.key, y.key].sort().join('|');
    if (x === y || unsure.has(key) || apart(x, y)) continue;
    unsure.set(key, { key, a: x, b: y, why: rel.why, diffMs: Math.abs(a.track.durationMs - b.track.durationMs) });
  }
  return { inside, across, unsure: [...unsure.values()].sort((p, q) => byTitle(p.a, q.a)) };
}

/** How often a recording is in a playlist. */
export function copiesIn(r: Recording, playlistId: string): number {
  return r.versions.reduce((n, v) => n + v.playlistIds.filter((id) => id === playlistId).length, 0);
}

/** Stores an answer for every version of one side against every version of the other. */
export function withAnswer(answers: Answers, a: Version[], b: Version[], answer: 'same' | 'different'): Answers {
  const out = { ...answers };
  for (const x of a) for (const y of b) out[pairKey(x.track, y.track)] = answer;
  return out;
}

/** What the user decided about duplicates: the answers, and the playlists left out of the check. */
export interface DuplicateChoices {
  answers: Answers;
  skipped: string[];
}

/** Adds the choices from an export file to the ones here. A pair answered on both keeps the answer from here. */
export function mergeDuplicateChoices(mine: DuplicateChoices, theirs: DuplicateChoices): DuplicateChoices {
  return {
    answers: { ...theirs.answers, ...mine.answers },
    skipped: [...new Set([...mine.skipped, ...theirs.skipped])],
  };
}

/** What an export file says about duplicates, without anything damaged. undefined: nothing in it. */
export function parseDuplicateChoices(v: unknown): DuplicateChoices | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const { answers, skipped } = v as { answers?: unknown; skipped?: unknown };
  const pairs = answers && typeof answers === 'object' && !Array.isArray(answers) ? Object.entries(answers) : [];
  return {
    answers: Object.fromEntries(pairs.filter(([k, a]) => k.includes('|') && (a === 'same' || a === 'different'))),
    skipped: Array.isArray(skipped) ? skipped.filter((id): id is string => typeof id === 'string' && !!id) : [],
  };
}

/** The lists after songs were removed from a playlist; keepId: stays in it once. */
export function withoutCopies(lists: SongList[], playlistId: string, removeIds: string[], keepId?: string): SongList[] {
  return lists.map((l) => {
    if (l.id !== playlistId) return l;
    let kept = false;
    const tracks = l.tracks.filter((t) => {
      if (t.id !== keepId) return !removeIds.includes(t.id);
      if (kept) return false;
      return (kept = true);
    });
    return { ...l, tracks };
  });
}
