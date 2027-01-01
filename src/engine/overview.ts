import { CHECK_IDS } from './checks';
import { allItems, currentIndex, isPlan, isSpread, wasPlayed } from './party';
import { artistKeys, songKeys } from './songKey';
import type { CheckId, PartyItem, PartyState, PlanChecks, Track } from './types';

/** A song on the time axis of the overview. */
export interface Spot {
  item: PartyItem;
  startMs: number;
  endMs: number;
}

/**
 * The songs one after another by their length, from 0:00. A plan: all of them. A live party: the
 * songs that count as played, the current one and everything upcoming (skipped ones are left out).
 */
export function timeline(state: PartyState): Spot[] {
  const cur = isPlan(state) ? -1 : currentIndex(state);
  let at = 0;
  return allItems(state)
    .filter((item, i) => i >= cur || wasPlayed(item))
    .map((item) => {
      const startMs = at;
      at += Math.max(0, item.track.durationMs);
      return { item, startMs, endMs: at };
    });
}

export function lengthOf(spots: Spot[]): number {
  return spots.length ? spots[spots.length - 1].endMs : 0;
}

/** The song that plays at a time, or else the nearest one of these. */
export function nearestSpot(spots: Spot[], ms: number): Spot | null {
  let best: Spot | null = null;
  let distance = Infinity;
  for (const s of spots) {
    const d = ms < s.startMs ? s.startMs - ms : ms >= s.endMs ? ms - s.endMs : -1;
    if (d < distance) [best, distance] = [s, d];
  }
  return best;
}

/** True for songs the user placed: the upcoming manual list, spread songs and songs added by hand before. */
export function isByHand(state: PartyState, item: PartyItem): boolean {
  if (!item.auto || isSpread(item)) return true;
  return state.manual.findIndex((i) => i.key === item.key) > currentIndex(state);
}

/**
 * Which song to select after the list changed: the same one, or, when it left its place among the
 * auto songs or was removed, the song that is in its place now.
 */
export function songInPlace(before: PartyState, after: PartyState, key: string): string | null {
  const now = timeline(after);
  if (before.id !== after.id) return null;
  const inAuto = before.auto.findIndex((i) => i.key === key);
  const stays =
    now.some((s) => s.item.key === key) &&
    (inAuto < 0 || after.currentKey === key || after.auto.some((i) => i.key === key));
  if (stays) return key;
  const last = now[now.length - 1]?.item.key ?? null;
  if (inAuto >= 0) return after.auto[inAuto]?.key ?? last;
  const at = timeline(before).findIndex((s) => s.item.key === key);
  return (at >= 0 ? now[at]?.item.key : undefined) ?? last;
}

/** Smoothed values for a line: each known value averaged with its known neighbours, `reach` to each side. */
export function smoothed(values: (number | null)[], reach = 2): (number | null)[] {
  const known = values.flatMap((v, i) => (v === null ? [] : [{ v, i }]));
  const out: (number | null)[] = values.map(() => null);
  known.forEach(({ i }, k) => {
    const near = known.slice(Math.max(0, k - reach), k + reach + 1);
    out[i] = near.reduce((sum, n) => sum + n.v, 0) / near.length;
  });
  return out;
}

const STEPS_MIN = [5, 10, 15, 30, 60, 120, 180, 240, 360];
/** Marks for the time axis: 0:00, 0:30, … and the end, at most `most` steps. */
export function timeTicks(totalMs: number, most = 5): number[] {
  if (totalMs <= 0) return [0];
  // Half hours, unless the list is short or very long.
  const fits = STEPS_MIN.map((m) => m * 60_000).filter((ms) => totalMs / ms <= most);
  const half = 30 * 60_000;
  const step = totalMs > half * 1.5 ? (fits.find((ms) => ms >= half) ?? Math.ceil(totalMs / most)) : (fits[0] ?? half);
  const ticks: number[] = [];
  // None so close to the end that the two labels would touch.
  for (let t = 0; t <= totalMs - step * 0.5; t += step) ticks.push(t);
  return [...ticks, totalMs];
}

/** Round bpm values for the chart's lines, and the range it shows. */
export function bpmAxis(values: number[]): { min: number; max: number; ticks: number[] } {
  const lo = values.length ? Math.min(...values) : 80;
  const hi = values.length ? Math.max(...values) : 160;
  const step = [5, 10, 20, 25, 50, 100].find((s) => (hi - lo) / s <= 4) ?? 100;
  const min = Math.floor((lo - step * 0.2) / step) * step;
  const max = Math.ceil((hi + step * 0.2) / step) * step;
  const ticks: number[] = [];
  for (let t = min; t <= max; t += step) ticks.push(t);
  return { min, max, ticks };
}

/** Songs in a row without something, and when that is. */
export interface Gap {
  fromMs: number;
  toMs: number;
  keys: string[];
}

/** Every stretch of songs for which `has` is false, including the start and the end of the plan. */
export function gaps(spots: Spot[], has: (s: Spot) => boolean): Gap[] {
  const out: Gap[] = [];
  let open: Gap | null = null;
  for (const s of spots) {
    if (has(s)) open = null;
    else if (open) {
      open.toMs = s.endMs;
      open.keys.push(s.item.key);
    } else out.push((open = { fromMs: s.startMs, toMs: s.endMs, keys: [s.item.key] }));
  }
  return out;
}

/** The longest of them, or null when every song has it. */
export function longestGap(spots: Spot[], has: (s: Spot) => boolean): Gap | null {
  let best: Gap | null = null;
  for (const g of gaps(spots, has)) if (!best || g.toMs - g.fromMs > best.toMs - best.fromMs) best = g;
  return best;
}

/** One row of the Mixes view. */
export interface MixRow {
  kind: 'mix' | 'hand' | 'backup' | 'repeat';
  /** For a mix: its id. */
  id?: string;
  spots: Spot[];
}

/**
 * A row per mix (those of the source first, also without songs, then others that songs came from),
 * the songs added by hand, and backup and repeated songs if there are any. Mixes that were deleted
 * share the row without an id.
 */
export function mixRows(spots: Spot[], sourceMixes: string[], exists: (id: string) => boolean): MixRow[] {
  const mixes = new Map<string | undefined, Spot[]>(sourceMixes.filter(exists).map((id) => [id, []]));
  const rest: Record<'hand' | 'backup' | 'repeat', Spot[]> = { hand: [], backup: [], repeat: [] };
  for (const s of spots) {
    const { item } = s;
    if (!item.auto || isSpread(item)) rest.hand.push(s);
    else if (item.source === 'backup' || item.source === 'repeat') rest[item.source].push(s);
    else {
      const id = item.rulesetId && exists(item.rulesetId) ? item.rulesetId : undefined;
      mixes.set(id, [...(mixes.get(id) ?? []), s]);
    }
  }
  return [
    ...[...mixes].map(([id, list]): MixRow => ({ kind: 'mix', id, spots: list })),
    ...(['hand', 'backup', 'repeat'] as const)
      .filter((kind) => rest[kind].length > 0)
      .map((kind): MixRow => ({ kind, spots: rest[kind] })),
  ];
}

/** Fewer songs with a known tempo have no sensible quarter. */
export const MIN_TEMPOS = 4;

/** Limits for "fast" and "slow" from the tempos of a plan or party. null: too few are known. */
export interface TempoQuarters {
  /** Songs with a known tempo. */
  count: number;
  fast: number | null;
  slow: number | null;
}

export const countFaster = (bpms: number[], limit: number) => bpms.filter((b) => b > limit).length;
export const countSlower = (bpms: number[], limit: number) => bpms.filter((b) => b < limit).length;

/** The limits with a quarter of the songs above and below, as near as songs of the same tempo allow. */
export function tempoQuarters(bpms: number[]): TempoQuarters {
  if (bpms.length < MIN_TEMPOS) return { count: bpms.length, fast: null, slow: null };
  const sorted = [...bpms].sort((a, b) => a - b);
  const n = sorted.length;
  let fast: number | null = null;
  let slow: number | null = null;
  let [fastOff, slowOff] = [Infinity, Infinity];
  for (let first = 0; first < n;) {
    let next = first;
    while (next < n && sorted[next] === sorted[first]) next++;
    // `first` songs are slower than this tempo, n - next are faster.
    const f = Math.abs(n - next - n / 4);
    const s = Math.abs(first - n / 4);
    if (f <= fastOff) [fast, fastOff] = [sorted[first], f];
    if (s < slowOff) [slow, slowOff] = [sorted[first], s];
    first = next;
  }
  return { count: n, fast, slow };
}

/** Something that stands out. keys: the songs concerned, in play order. */
export type Finding = { keys: string[]; fromMs: number; toMs: number } & (
  | { id: 'fast' | 'slow'; limit: number }
  | { id: 'jump'; from: number; to: number }
  | { id: 'tempo'; missing: number; unconfirmed: number }
  | { id: 'tag'; tag: string; minutes: number }
  | { id: 'artistOften'; artist: string; limit: number }
  | { id: 'artistClose'; artist: string; apart: number }
  | { id: 'leftovers'; kind: 'backup' | 'repeat' | 'playedBefore' }
  | { id: 'twice'; otherVersion: boolean }
);

export interface CheckInput {
  spots: Spot[];
  checks: PlanChecks;
  /** The limits in use for "fast" and "slow"; null while they aren't known. */
  fast: number | null;
  slow: number | null;
  /** Whole bpm, or null without a known tempo. */
  bpmOf: (t: Track) => number | null;
  confirmed: (t: Track) => boolean;
  tagsOf: (t: Track) => string[];
  /** The Artist spacing setting (1: off). */
  artistSpacing: number;
}

/** A tempo change smaller than this never stands out. */
export const MIN_JUMP_BPM = 30;

/** Groups of songs that share something; one song can be in several groups. */
function groupsOf(spots: Spot[], namesOf: (t: Track) => [key: string, name: string][]) {
  const groups = new Map<string, { name: string; at: number[] }>();
  spots.forEach((s, i) => {
    for (const [key, name] of new Map(namesOf(s.item.track))) {
      const g = groups.get(key);
      if (g) g.at.push(i);
      else groups.set(key, { name, at: [i] });
    }
  });
  return [...groups.values()];
}

/** The artists of a song: what they are compared by, and how they are written. */
const artistsOf = (t: Track): [string, string][] => {
  const keys = artistKeys(t);
  const names = t.artists.filter((a) => a.trim());
  return keys.map((k, i) => [k, keys.length === names.length ? names[i] : k]);
};

/** Artists who share exactly the same songs are one finding: "A, B". */
function together(groups: { name: string; at: number[] }[]) {
  const byPlaces = new Map<string, { name: string; at: number[] }>();
  for (const g of groups) {
    const same = byPlaces.get(g.at.join());
    if (same) same.name += `, ${g.name}`;
    else byPlaces.set(g.at.join(), { ...g });
  }
  return [...byPlaces.values()];
}

/** The same song, also as another version: songs that share any identity key. */
function sameSongs(spots: Spot[]): number[][] {
  const groupOf = new Map<string, number[]>();
  const groups = new Set<number[]>();
  spots.forEach((s, i) => {
    const known = new Set(songKeys(s.item.track).flatMap((k) => (groupOf.has(k) ? [groupOf.get(k)!] : [])));
    // This song may join two groups that had nothing in common so far.
    for (const g of known) groups.delete(g);
    const mine = [...[...known].flat(), i].sort((x, y) => x - y);
    groups.add(mine);
    for (const j of mine) for (const k of songKeys(spots[j].item.track)) groupOf.set(k, mine);
  });
  return [...groups].filter((g) => g.length > 1);
}

/** Everything that stands out, in the order of the checks and then of the plan. */
export function runChecks(input: CheckInput): Finding[] {
  const { spots, checks, bpmOf } = input;
  const bpms = spots.map((s) => bpmOf(s.item.track));
  const at = (places: number[]) => ({
    keys: places.map((i) => spots[i].item.key),
    fromMs: spots[places[0]].startMs,
    toMs: spots[places[places.length - 1]].endMs,
  });
  const where = (test: (s: Spot, i: number) => boolean) => spots.flatMap((s, i) => (test(s, i) ? [i] : []));

  const inARow = (id: 'fast' | 'slow', limit: number | null, most: number): Finding[] =>
    limit === null
      ? []
      : gaps(spots, (s) => {
          const b = bpmOf(s.item.track);
          return b === null || (id === 'fast' ? b <= limit : b >= limit);
        })
          .filter((run) => run.keys.length > most)
          .map((run) => ({ id, limit, ...run }));

  const find: Record<CheckId, () => Finding[]> = {
    fast: () => inARow('fast', input.fast, checks.fastRow),
    slow: () => inARow('slow', input.slow, checks.slowRow),
    jump: () => {
      const known = bpms.filter((b): b is number => b !== null);
      const span = known.length ? Math.max(...known) - Math.min(...known) : 0;
      return bpms.flatMap((to, i) => {
        const from = i > 0 ? bpms[i - 1] : null;
        if (from === null || to === null) return [];
        const by = Math.abs(to - from);
        if (by < MIN_JUMP_BPM || by <= (span * checks.jumpShare) / 100) return [];
        return [{ id: 'jump' as const, from, to, ...at([i - 1, i]) }];
      });
    },
    tempo: () => {
      const places = where((s, i) => bpms[i] === null || !input.confirmed(s.item.track));
      if (!places.length) return [];
      const missing = places.filter((i) => bpms[i] === null).length;
      return [{ id: 'tempo', missing, unconfirmed: places.length - missing, ...at(places) }];
    },
    tag: () =>
      checks.tagGaps.flatMap(({ tag, minutes }) =>
        gaps(spots, (s) => input.tagsOf(s.item.track).includes(tag))
          .filter((g) => g.toMs - g.fromMs > minutes * 60_000)
          .map((g) => ({ id: 'tag' as const, tag, minutes, ...g })),
      ),
    artistOften: () =>
      together(groupsOf(spots, artistsOf).filter((g) => g.at.length > checks.artistMax)).map((g) => ({
        id: 'artistOften',
        artist: g.name,
        limit: checks.artistMax,
        ...at(g.at),
      })),
    artistClose: () => {
      const apart = checks.artistApart ?? input.artistSpacing;
      const close = groupsOf(spots, artistsOf).flatMap(({ name, at: places }) => {
        // Songs by this artist that follow each other too soon, as one group each.
        const runs: number[][] = [];
        places.forEach((p, i) => {
          if (i > 0 && p - places[i - 1] < apart) runs[runs.length - 1].push(p);
          else runs.push([p]);
        });
        return runs.filter((r) => r.length > 1).map((r) => ({ name, at: r }));
      });
      return together(close)
        .sort((a, b) => a.at[0] - b.at[0])
        .map((g) => ({ id: 'artistClose', artist: g.name, apart, ...at(g.at) }));
    },
    leftovers: () =>
      (['backup', 'repeat', 'playedBefore'] as const).flatMap((kind) => {
        const places = where(({ item }) =>
          kind === 'playedBefore' ? !!item.playedBefore : item.auto && !isSpread(item) && item.source === kind,
        );
        return places.length ? [{ id: 'leftovers' as const, kind, ...at(places) }] : [];
      }),
    twice: () =>
      sameSongs(spots)
        .sort((a, b) => a[0] - b[0])
        .map((places) => ({
          id: 'twice',
          otherVersion: new Set(places.map((i) => spots[i].item.track.uri)).size > 1,
          ...at(places),
        })),
  };
  return CHECK_IDS.filter((id) => !checks.off.includes(id)).flatMap((id) => find[id]());
}
