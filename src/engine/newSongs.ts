import { isUsed, songKeys } from './songKey';
import type { Track } from './types';

/**
 * Find new songs: listen through one playlist (the source) and copy what is missing to another one
 * (the target). Everything here is pure; state/newSongs.tsx reads, plays and adds the songs.
 */

/** A song of a playlist. playable: false for greyed-out songs and local files. */
export interface PlaylistRow {
  track: Track;
  playable: boolean;
}

/** Copies of one recording differ by a little silence at most (as in duplicates.ts). */
const SAME_LENGTH_MS = 2_000;
/** This many songs before the place are remembered, to find it again when the source has changed. */
const ANCHORS = 25;
/** So many pairs of playlists keep their place. */
const MAX_PAIRS = 50;

/** A song of the source that the target already has. */
export interface Match {
  track: Track;
  yours: PlaylistRow;
  /**
   * length: more than 2 s apart, maybe another version. same: the same Spotify track or recording
   * code. title: only title, main artist and length agree, so it may be another recording.
   */
  kind: 'length' | 'same' | 'title';
  /** How many seconds theirs is longer than yours (negative: shorter). */
  longerBy: number;
}

export interface Comparison {
  /** The songs of the source, each once. */
  songs: Track[];
  /** The ones the target already has, by song id. */
  matches: Map<string, Match>;
  /** Songs of the source that don't play in the user's country. */
  unplayable: number;
  targetIds: Set<string>;
}

const code = (t: Track) => t.isrc?.toUpperCase();
const seconds = (t: Track) => Math.round(t.durationMs / 1000);

function matchOf(track: Track, yours: PlaylistRow): Match {
  const sameId = track.id === yours.track.id;
  const kind =
    !sameId && Math.abs(track.durationMs - yours.track.durationMs) > SAME_LENGTH_MS
      ? 'length'
      : sameId || (code(track) && code(track) === code(yours.track))
        ? 'same'
        : 'title';
  return { track, yours, kind, longerBy: seconds(track) - seconds(yours.track) };
}

/** Which songs of the source the target already has: the same track, or a shared song key. */
export function comparePlaylists(source: PlaylistRow[], target: PlaylistRow[]): Comparison {
  const byKey = new Map<string, PlaylistRow[]>();
  for (const row of target)
    for (const key of [`id:${row.track.id}`, ...songKeys(row.track)]) {
      const list = byKey.get(key);
      if (list) list.push(row);
      else byKey.set(key, [row]);
    }
  const songs: Track[] = [];
  const seen = new Set<string>();
  const matches = new Map<string, Match>();
  let unplayable = 0;
  const RANK = { same: 0, title: 1, length: 2 };
  for (const { track, playable } of source) {
    if (!playable) {
      unplayable++;
      continue;
    }
    const keys = [`id:${track.id}`, ...songKeys(track)];
    if (keys.some((k) => seen.has(k))) continue;
    for (const k of keys) seen.add(k);
    songs.push(track);
    // Of several copies in the target, the closest one is shown.
    const best = keys
      .flatMap((k) => byKey.get(k) ?? [])
      .map((row) => matchOf(track, row))
      .sort(
        (a, b) =>
          Number(b.yours.track.id === track.id) - Number(a.yours.track.id === track.id) ||
          RANK[a.kind] - RANK[b.kind] ||
          Math.abs(a.longerBy) - Math.abs(b.longerBy) ||
          Number(b.yours.playable) - Number(a.yours.playable),
      )[0];
    if (best) matches.set(track.id, best);
  }
  return { songs, matches, unplayable, targetIds: new Set(target.map((r) => r.track.id)) };
}

export interface Decided {
  track: Track;
  what: 'copy' | 'skip';
  /** The target had this very track already: the user put it back and wants it once more. */
  again?: boolean;
}

/** What is remembered for one source and one target. */
export interface Pair {
  /** When it was last used. */
  at: number;
  /** Songs gone through so far: the 17 of 17/54. 0: nothing to continue. */
  done: number;
  /** The furthest song decided: it and those before it (nearest first), and its position. */
  place: { ids: string[]; index: number } | null;
  /** Songs to check although the target has them. */
  putBack: string[];
  /** Decided, but not ended yet: nothing of this is in Spotify. */
  open: Decided[];
  /** Copies chosen before the user started from the top again. */
  carried: Decided[];
  /** Skipped in an earlier round, heard again in this one and left undecided: they come up again when going on. */
  passed?: string[];
  /** An attempt to add these songs was started. had: how often each was in the target before it. */
  sending?: { ids: string[]; had: Record<string, number> };
}

export interface NewSongsState {
  /** Song keys of the songs skipped, per target playlist. */
  skips: Record<string, string[]>;
  /** By pairId. */
  pairs: Record<string, Pair>;
}

export const NO_NEW_SONGS: NewSongsState = { skips: {}, pairs: {} };

export const pairId = (sourceId: string, targetId: string) => `${sourceId}>${targetId}`;
const withPassed = (pair: Pair, passed: string[]): Pair => {
  const next = { ...pair, passed };
  if (!passed.length) delete (next as Pair).passed;
  return next;
};
const newPair = (): Pair => ({ at: 0, done: 0, place: null, putBack: [], open: [], carried: [] });

/** The songs to add when the user ends, in the order they were listened to. */
export function chosen(pair: Pair | undefined): Decided[] {
  return pair ? [...pair.carried, ...pair.open.filter((d) => d.what === 'copy')] : [];
}

/** Where the place is in the source as it is now; -1 without one. */
function placeIn(songs: Track[], place: Pair['place']): number {
  if (!place) return -1;
  const at = new Map(songs.map((t, i) => [t.id, i]));
  for (const id of place.ids) if (at.has(id)) return at.get(id)!;
  return Math.min(place.index, songs.length - 1);
}

export interface View {
  /** Not decided yet, with the ones put back. */
  fresh: Track[];
  /** Skipped before. */
  skipped: Track[];
  /** Those of them that come after the place where the user stopped, or were left undecided since. */
  skippedAfter: Track[];
  /** Left out, because the target has them. */
  left: Match[];
  putBack: Set<string>;
  /** Chosen, but not added yet. */
  waiting: number;
  /** Songs gone through before; 0 if there is nothing to continue. */
  done: number;
}

/** What is new, skipped and left out, from what is remembered. */
export function look(c: Comparison, state: NewSongsState, sourceId: string, targetId: string): View {
  const pair = state.pairs[pairId(sourceId, targetId)];
  const decided = new Set(pair?.open.map((d) => d.track.id));
  const copies = chosen(pair);
  const copyIds = new Set(copies.map((d) => d.track.id));
  const copyKeys = new Set(copies.flatMap((d) => songKeys(d.track)));
  const skips = new Set(state.skips[targetId]);
  for (const d of pair?.open ?? []) if (d.what === 'skip') for (const k of songKeys(d.track)) skips.add(k);
  const wanted = new Set(pair?.putBack);
  const passed = new Set(pair?.passed);
  const placeAt = placeIn(c.songs, pair?.place ?? null);

  const view: View = {
    fresh: [],
    skipped: [],
    skippedAfter: [],
    left: [],
    putBack: new Set(),
    waiting: copies.length,
    done: 0,
  };
  c.songs.forEach((track, i) => {
    if (copyIds.has(track.id)) return;
    const match = c.matches.get(track.id);
    if (match && !wanted.has(track.id)) return void view.left.push(match);
    // Put back and not decided yet: it comes up, whatever was skipped or chosen under the same name.
    const back = !!match && !decided.has(track.id);
    if (back) view.putBack.add(track.id);
    else if (isUsed(track, copyKeys)) return;
    if (back || !isUsed(track, skips)) return void view.fresh.push(track);
    view.skipped.push(track);
    if ((i > placeAt || passed.has(track.id)) && !decided.has(track.id)) view.skippedAfter.push(track);
  });
  if (pair && pair.done > 0 && view.fresh.length + view.skippedAfter.length > 0) view.done = pair.done;
  return view;
}

export interface Options {
  /** Go on after the place where the user stopped, instead of from the top. */
  goOn: boolean;
  /** Also the songs skipped before. */
  skipped: boolean;
}

/** The songs still to come with these options, in the order of the source. */
export function songsToCheck(c: Comparison, view: View, o: Options): Track[] {
  const more = !o.skipped ? [] : o.goOn && view.done ? view.skippedAfter : view.skipped;
  if (!more.length) return view.fresh;
  const ids = new Set([...view.fresh, ...more].map((t) => t.id));
  return c.songs.filter((t) => ids.has(t.id));
}

export interface RoundSong {
  track: Track;
  /** Skipped in an earlier round. */
  skippedBefore: boolean;
}

/** One time listening through. At its start, the first songs in it are the ones in Pair.open. */
export interface Round {
  sourceId: string;
  targetId: string;
  songs: RoundSong[];
  /** Songs counted before the first one here: song i is number before + i + 1. */
  before: number;
  options: Options;
}

function withPair(state: NewSongsState, id: string, pair: Pair | null): NewSongsState {
  const pairs = { ...state.pairs };
  if (pair) pairs[id] = pair;
  else delete pairs[id];
  // The oldest places are forgotten, but nothing the user still has to add.
  const old = Object.keys(pairs)
    .filter((k) => k !== id && !chosen(pairs[k]).length)
    .sort((a, b) => pairs[a].at - pairs[b].at);
  for (const k of old.slice(0, Math.max(0, Object.keys(pairs).length - MAX_PAIRS))) delete pairs[k];
  return { ...state, pairs };
}

/** The skips of a target after these decisions: a copied song is no longer skipped. */
function withSkips(state: NewSongsState, targetId: string, decided: Decided[]): NewSongsState {
  const keys = new Set(state.skips[targetId]);
  const each = (what: Decided['what'], fn: (key: string) => void) =>
    decided.filter((d) => d.what === what).forEach((d) => songKeys(d.track).forEach(fn));
  each('skip', (k) => keys.add(k));
  each('copy', (k) => keys.delete(k));
  const skips = { ...state.skips };
  if (keys.size) skips[targetId] = [...keys];
  else delete skips[targetId];
  return { ...state, skips };
}

/** Starts listening, or goes on where the user stopped. */
export function startRound(
  state: NewSongsState,
  c: Comparison,
  sourceId: string,
  targetId: string,
  options: Options,
  now: number,
): { state: NewSongsState; round: Round } {
  const id = pairId(sourceId, targetId);
  const view = look(c, state, sourceId, targetId);
  const goOn = options.goOn && view.done > 0;
  const skippedIds = new Set(view.skipped.map((t) => t.id));
  const next = songsToCheck(c, view, options).map((track) => ({ track, skippedBefore: skippedIds.has(track.id) }));
  let pair: Pair = { ...(state.pairs[id] ?? newPair()), at: now };
  let after = state;
  if (!goOn) {
    // From the top: what was decided but not ended stays decided.
    after = withSkips(
      state,
      targetId,
      pair.open.filter((d) => d.what === 'skip'),
    );
    pair = withPassed({ ...pair, carried: chosen(pair), open: [], done: 0, place: null }, []);
  }
  const songs = [...pair.open.map((d) => ({ track: d.track, skippedBefore: false })), ...next];
  return {
    state: withPair(after, id, pair),
    round: { sourceId, targetId, songs, before: pair.done - pair.open.length, options: { ...options, goOn } },
  };
}

/** What was chosen for a song of the round. Songs that ended without a tap have nothing. */
export const choiceOf = (open: Decided[], track: Track | undefined) => open.find((d) => d.track.id === track?.id)?.what;

/** Copy or skip for song `index` of the round; again for one decided before. */
export function decide(
  state: NewSongsState,
  c: Comparison,
  round: Round,
  index: number,
  what: Decided['what'],
  now: number,
): NewSongsState {
  const id = pairId(round.sourceId, round.targetId);
  const pair = state.pairs[id] ?? newPair();
  const song = round.songs[index];
  if (!song) return state;
  const { track } = song;
  // In the order of the round, also when songs in between are undecided.
  const earlier = new Set(round.songs.slice(0, index).map((s) => s.track.id));
  const others = pair.open.filter((d) => d.track.id !== track.id);
  const first = others.length === pair.open.length;
  const open: Decided[] = [
    ...others.filter((d) => earlier.has(d.track.id)),
    { track, what, ...(c.targetIds.has(track.id) ? { again: true } : {}) },
    ...others.filter((d) => !earlier.has(d.track.id)),
  ];
  let place = pair.place;
  const at = c.songs.findIndex((t) => t.id === track.id);
  if (first && at > placeIn(c.songs, place))
    place = {
      ids: c.songs
        .slice(Math.max(0, at - ANCHORS + 1), at + 1)
        .map((t) => t.id)
        .reverse(),
      index: at,
    };
  const next = { ...pair, at: now, open, place, done: pair.done + (first ? 1 : 0) };
  const passed = (pair.passed ?? []).filter((x) => x !== track.id);
  return withPair(state, id, withPassed(next, passed));
}

/**
 * Song `index` ended without a choice. New songs come up again by themselves, as long as nothing is
 * decided; one that was skipped in an earlier round has to be remembered for that.
 */
export function passBy(state: NewSongsState, round: Round, index: number, now: number): NewSongsState {
  const id = pairId(round.sourceId, round.targetId);
  const pair = state.pairs[id] ?? newPair();
  const song = round.songs[index];
  if (!song?.skippedBefore || choiceOf(pair.open, song.track) || pair.passed?.includes(song.track.id)) return state;
  return withPair(state, id, { ...pair, at: now, passed: [...(pair.passed ?? []), song.track.id] });
}

export function setPutBack(state: NewSongsState, sourceId: string, targetId: string, songId: string, on: boolean) {
  const id = pairId(sourceId, targetId);
  const pair = state.pairs[id] ?? newPair();
  const putBack = [...pair.putBack.filter((x) => x !== songId), ...(on ? [songId] : [])];
  return withPair(state, id, { ...pair, putBack });
}

/**
 * Which of the chosen songs to add to the target as it is now. Songs that were added to it meanwhile
 * are left out, except those of an earlier attempt of ours, which are only counted.
 */
export function songsToAdd(pair: Pair, target: PlaylistRow[]): Track[] {
  const ids = new Set(target.map((r) => r.track.id));
  const keys = new Set(target.flatMap((r) => songKeys(r.track)));
  const sent = new Set(pair.sending?.ids);
  return chosen(pair)
    .filter(({ track, again }) => {
      if (again || sent.has(track.id)) return true;
      return !ids.has(track.id) && (pair.putBack.includes(track.id) || !isUsed(track, keys));
    })
    .map((d) => d.track);
}

/** Remembers what is about to be added, so that a later attempt adds only what is missing. */
export function setSending(state: NewSongsState, id: string, tracks: Track[], target: PlaylistRow[]): NewSongsState {
  const pair = state.pairs[id];
  if (!pair) return state;
  const had: Record<string, number> = {};
  for (const { id: song } of tracks) {
    const n = pair.sending?.ids.includes(song)
      ? (pair.sending.had[song] ?? 0)
      : target.filter((r) => r.track.id === song).length;
    if (n) had[song] = n;
  }
  return withPair(state, id, { ...pair, sending: { ids: tracks.map((t) => t.id), had } });
}

/** The chosen songs are in the target now. finished: the round has no songs left. */
export function endRound(state: NewSongsState, sourceId: string, targetId: string, finished: boolean, now: number) {
  const id = pairId(sourceId, targetId);
  const pair = state.pairs[id];
  if (!pair) return state;
  const decided = [...pair.carried, ...pair.open];
  const ids = new Set(decided.map((d) => d.track.id));
  const putBack = pair.putBack.filter((x) => !ids.has(x));
  const next = withSkips(state, targetId, decided);
  if (finished && !putBack.length) return withPair(next, id, null);
  const at = finished ? { done: 0, place: null } : { done: pair.done, place: pair.place };
  const passed = finished ? [] : (pair.passed ?? []);
  return withPair(next, id, withPassed({ ...at, at: now, putBack, open: [], carried: [] }, passed));
}

/** Takes endRound back: the choices wait to be added again. What was changed since then stays. */
export function restoreRound(now: NewSongsState, before: NewSongsState, after: NewSongsState, id: string) {
  const targetId = id.slice(id.indexOf('>') + 1);
  const was = new Set(before.skips[targetId]);
  const became = new Set(after.skips[targetId]);
  const untouched = now.pairs[id] === after.pairs[id];
  // With the choices back, the skips of the round are choices again too.
  const keys = new Set(now.skips[targetId]);
  if (untouched) for (const k of became) if (!was.has(k)) keys.delete(k);
  for (const k of was) if (!became.has(k)) keys.add(k);
  const skips = { ...now.skips };
  if (keys.size) skips[targetId] = [...keys];
  else delete skips[targetId];
  const pair = before.pairs[id];
  if (!untouched || !pair) return { ...now, skips };
  return { skips, pairs: { ...now.pairs, [id]: { ...pair, sending: undefined } } };
}

/** Puts what an export file has with what is on the device: skips add up, the newer place wins. */
export function mergeNewSongs(mine: NewSongsState, theirs: NewSongsState): NewSongsState {
  const skips = { ...mine.skips };
  for (const [k, v] of Object.entries(theirs.skips)) skips[k] = [...new Set([...(skips[k] ?? []), ...v])];
  const pairs = { ...mine.pairs };
  for (const [k, v] of Object.entries(theirs.pairs))
    if (!pairs[k] || (!chosen(pairs[k]).length && v.at > pairs[k].at)) pairs[k] = v;
  return { skips, pairs };
}

/** What an export file says about new songs, without anything damaged. undefined: nothing in it. */
export function parseNewSongs(v: unknown): NewSongsState | undefined {
  const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
  const texts = (x: unknown) => (Array.isArray(x) ? x.filter((t): t is string => typeof t === 'string' && !!t) : []);
  const count = (x: unknown) => (typeof x === 'number' && Number.isInteger(x) && x >= 0 ? x : 0);
  if (!isObject(v)) return undefined;
  const out: NewSongsState = { skips: {}, pairs: {} };
  for (const [k, keys] of Object.entries(isObject(v.skips) ? v.skips : {}))
    if (texts(keys).length) out.skips[k] = texts(keys);
  const decided = (x: unknown): Decided[] =>
    (Array.isArray(x) ? (x as Decided[]) : []).filter(
      (d) =>
        isObject(d) &&
        (d.what === 'copy' || d.what === 'skip') &&
        isObject(d.track) &&
        [d.track.id, d.track.uri, d.track.name].every((t) => typeof t === 'string' && !!t) &&
        Array.isArray(d.track.artists) &&
        d.track.artists.every((a) => typeof a === 'string') &&
        Number.isFinite(d.track.durationMs),
    );
  for (const [k, p] of Object.entries(isObject(v.pairs) ? v.pairs : {})) {
    if (!isObject(p) || !k.includes('>')) continue;
    const open = decided(p.open);
    const place = isObject(p.place) ? { ids: texts(p.place.ids), index: count(p.place.index) } : null;
    const pair: Pair = {
      at: count(p.at),
      done: Math.max(count(p.done), open.length),
      place,
      putBack: texts(p.putBack),
      open,
      carried: decided(p.carried).filter((d) => d.what === 'copy'),
    };
    out.pairs[k] = withPassed(pair, texts(p.passed));
  }
  return out;
}

/** The song being listened to, as Spotify last reported it playing: when it will be over. */
export interface Playing {
  uri: string;
  endsAt: number;
  durationMs: number;
}
/** With Spotify's crossfade, the next song starts this long before the end. */
const CROSSFADE_MS = 5_000;
/** Spotify's reports are this exact. */
const ABOUT_MS = 1_500;

/**
 * Has the song played to its end, going by what Spotify reports now? Not when it was paused, moved,
 * or left for another song before that.
 */
export function songEnded(
  song: Playing,
  pb: { isPlaying: boolean; progressMs: number; trackUri: string | null },
  now: number,
): boolean {
  const { endsAt, durationMs } = song;
  if (pb.trackUri !== song.uri) {
    // Another song: it must have started when this one was over, not before.
    const since = pb.isPlaying && pb.trackUri ? now - pb.progressMs : now;
    return since >= endsAt - CROSSFADE_MS;
  }
  // Set to repeat: it plays from the beginning again.
  if (pb.isPlaying)
    return now >= endsAt - 500 && pb.progressMs < Math.min(durationMs / 2, now - endsAt + ABOUT_MS + 1_000);
  const atAnEnd = pb.progressMs <= 1_000 || pb.progressMs >= durationMs - 1_000;
  return atAnEnd && now >= endsAt - ABOUT_MS;
}
