import { artistKeys, normalizeTitle } from './songKey';
import { groupByTitle, nearlySameTitle, readTitle } from './titles';
import type { Track } from './types';

/**
 * Finds the same recording more than once in the user's playlists. Spotify gives apps no audio, so
 * recordings are compared by their code (ISRC) and by title, main artist and length. Pairs these
 * can't settle are "unsure": the user listens and answers. The same song by different artists is a
 * group of versions: the user keeps them all or removes some.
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

/**
 * The user's answers. By pairKey: whether two tracks are the same recording. By versionKey: whether
 * all versions of a song are kept, or the two are different songs with the same title.
 */
export type Answers = Record<string, 'same' | 'different' | 'kept'>;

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
  why: 'length' | 'artist' | 'title';
  /** How far the lengths are apart. */
  diffMs: number;
}

/** One song in recordings by different artists. */
export interface VersionGroup {
  key: string;
  name: string;
  recordings: Recording[];
  /** How many different artists; "Count Basie" and "Count Basie Orchestra" are one. */
  artists: number;
  /** The user decided to keep all of them. */
  kept: boolean;
}

export interface Duplicates {
  /** Recordings that are in one playlist more than once, one entry per playlist. */
  inside: { playlistId: string; recording: Recording }[];
  /** Recordings that are in several playlists. */
  across: Recording[];
  /** Songs with two or more versions in one playlist (only those versions), one entry per playlist. */
  insideVersions: { playlistId: string; group: VersionGroup }[];
  /** Songs whose versions are in several playlists. */
  acrossVersions: VersionGroup[];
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

/** Where the answers about versions of a song are stored: apart from those about recordings. */
const versionKey = (a: Track, b: Track) => `song:${pairKey(a, b)}`;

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
  if (diff > MAYBE_LENGTH_MS) return null;
  const sameArtist = artistKeys(a)[0] === artistKeys(b)[0];
  if (normalizeTitle(a.name) !== normalizeTitle(b.name))
    return sameArtist && nearlySameTitle(readTitle(a.name), readTitle(b.name)) ? { is: 'unsure', why: 'title' } : null;
  if (sameArtist) return diff <= SAME_LENGTH_MS ? { is: 'same', by: 'title' } : { is: 'unsure', why: 'length' };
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

  // Only tracks that share a code, a title or (for similar titles) the main artist need comparing.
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
  const byArtist = new Map<string, Version[]>();
  for (const v of versions.values()) {
    const artist = artistKeys(v.track)[0];
    if (!artist) continue;
    const list = byArtist.get(artist);
    if (list) list.push(v);
    else byArtist.set(artist, [v]);
  }
  const pairs: { a: Version; b: Version; rel: NonNullable<Relation> }[] = [];
  for (const list of buckets.values())
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const rel = compare(list[i].track, list[j].track, answers);
        if (rel) pairs.push({ a: list[i], b: list[j], rel });
      }

  for (const list of byArtist.values())
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i].track;
        const b = list[j].track;
        if (Math.abs(a.durationMs - b.durationMs) > MAYBE_LENGTH_MS) continue;
        if (code(a) && code(a) === code(b)) continue; // compared above, like those with the same title
        if (!nearlySameTitle(readTitle(a.name), readTitle(b.name))) continue;
        if (normalizeTitle(a.name) === normalizeTitle(b.name)) continue;
        const rel = compare(a, b, answers);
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
  return {
    inside,
    across,
    ...findVersions(lists, recordings, answers),
    unsure: [...unsure.values()].sort((p, q) => byTitle(p.a, q.a)),
  };
}

/** Is there this answer for two recordings of a song? One pair of their tracks is enough. */
const answered = (answers: Answers, x: Recording, y: Recording, answer: 'kept' | 'different') =>
  x.versions.some((v) => y.versions.some((w) => answers[versionKey(v.track, w.track)] === answer));

/** How many of the recordings are by artists that have nothing to do with each other. */
function countArtists(recordings: Recording[]): number {
  const found: Track[] = [];
  // Those with the fewest artists first: a duet of two singers is not a third artist.
  const tracks = recordings.map((r) => r.versions[0].track).sort((a, b) => a.artists.length - b.artists.length);
  for (const t of tracks) if (!found.some((f) => relatedArtists(f, t))) found.push(t);
  return found.length;
}

/** The recordings as versions of one song, or null if they are all by the same artist. */
function asVersions(recordings: Recording[], answers: Answers): VersionGroup | null {
  const artists = countArtists(recordings);
  if (artists < 2) return null;
  const names = recordings.map((r) => r.versions[0].track.name);
  const artist = (r: Recording) => r.versions[0].track.artists.join(', ');
  return {
    key: `song:${recordings.map((r) => r.key).sort()[0]}`,
    // The plain title, without "Remastered" and the like.
    name: names.reduce((a, b) => (b.length < a.length ? b : a)),
    recordings: [...recordings].sort((x, y) => artist(x).localeCompare(artist(y), undefined, { sensitivity: 'base' })),
    artists,
    kept: recordings.every((x, i) => recordings.slice(i + 1).every((y) => answered(answers, x, y, 'kept'))),
  };
}

function findVersions(
  lists: SongList[],
  recordings: Recording[],
  answers: Answers,
): Pick<Duplicates, 'insideVersions' | 'acrossVersions'> {
  const named = recordings.filter((r) => artistKeys(r.versions[0].track).length);
  const songs = groupByTitle(
    named.map((r) => ({ item: r, names: [...new Set(r.versions.map((v) => v.track.name))] })),
  ).flatMap((group) => (countArtists(group) < 2 ? [] : splitDifferent(group, answers)));
  const all = songs.flatMap((s) => asVersions(s, answers) ?? []);
  const byName = (x: VersionGroup, y: VersionGroup) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base' });
  all.sort(byName);
  const insideVersions: Duplicates['insideVersions'] = [];
  for (const list of lists)
    for (const song of all) {
      const here = song.recordings.filter((r) => copiesIn(r, list.id));
      const group = here.length > 1 && asVersions(here, answers);
      if (group) insideVersions.push({ playlistId: list.id, group: { ...group, name: song.name, key: song.key } });
    }
  const playlists = (g: VersionGroup) =>
    new Set(g.recordings.flatMap((r) => r.versions.flatMap((v) => v.playlistIds))).size;
  return { insideVersions, acrossVersions: all.filter((g) => playlists(g) > 1) };
}

/** Takes the songs out that the user said are different ones. */
function splitDifferent(recordings: Recording[], answers: Answers): Recording[][] {
  const differs = (x: Recording, y: Recording) => answered(answers, x, y, 'different');
  const marks = new Map(recordings.map((x) => [x, recordings.filter((y) => y !== x && differs(x, y)).length]));
  const out: Recording[][] = [];
  // The one that differs from the most comes last, so that a version added later joins the others.
  for (const x of [...recordings].sort((a, b) => marks.get(a)! - marks.get(b)!)) {
    const fitting = out.filter((g) => !g.some((y) => differs(x, y))).sort((a, b) => b.length - a.length);
    if (fitting.length) fitting[0].push(x);
    else out.push([x]);
  }
  return out.filter((g) => g.length > 1);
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

/** Stores an answer for each of the recordings and every other one; null takes "kept" back. */
export function withVersionAnswer(
  answers: Answers,
  recordings: Recording[],
  others: Recording[],
  answer: 'kept' | 'different' | null,
): Answers {
  const out = { ...answers };
  for (const x of recordings)
    for (const y of others) {
      if (x === y) continue;
      for (const v of x.versions)
        for (const w of y.versions) {
          const key = versionKey(v.track, w.track);
          if (answer) out[key] = answer;
          else delete out[key];
        }
    }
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
    answers: Object.fromEntries(
      pairs.filter(
        ([k, a]) => k.includes('|') && (a === 'different' || a === (k.startsWith('song:') ? 'kept' : 'same')),
      ),
    ),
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
