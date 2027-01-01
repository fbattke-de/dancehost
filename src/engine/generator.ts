import { addKeys, artistKeys, isUsed } from './songKey';
import { exprError, exprText, exprUsesBpm, matchesExpr } from './filterExpr';
import { hasTagFilter, matchesTags, tagFilterText } from './songTags';
import type {
  Blend,
  BlendKey,
  BlendTarget,
  GeneratorSource,
  PickSource,
  RecentPreference,
  Ruleset,
  RulesetEntry,
  Structure,
  Track,
} from './types';

export type Rng = () => number;

export interface GeneratorContext {
  rulesets: Record<string, Ruleset>;
  structures: Record<string, Structure>;
  blends?: Record<string, Blend>;
  /** Tracks of every playlist that may be needed, by playlist id. */
  pools: Record<string, Track[]>;
  backupPlaylistId: string | null;
  rng: Rng;
  /** Known tempo of a song, for mix entries with a BPM range. Unknown: null/undefined. */
  bpmOf?: (track: Track) => number | null | undefined;
  /** The song's tempo was set, tapped or confirmed by the user (for "only confirmed bpm"). */
  bpmConfirmed?: (track: Track) => boolean;
  /** The song's tags, for mix entries with a tag filter. */
  tagsOf?: (track: Track) => string[];
  /**
   * Artist spacing: two songs by the same artist are at least this many songs apart
   * (3: never twice within 3 songs in a row). 0 or 1: off.
   */
  artistSpacing?: number;
  /** Song keys of the parties and plans with these ids, for parties that avoid their songs. */
  avoidedKeys?: (ids: string[]) => Set<string>;
}

export function hasBpmRange(e: RulesetEntry): boolean {
  return (e.bpmMin ?? null) !== null || (e.bpmMax ?? null) !== null;
}

/** True if the tempo fits the entry's BPM range. Songs with unknown tempo never fit a range. */
export function inBpmRange(e: RulesetEntry, bpm: number | null | undefined): boolean {
  if (!hasBpmRange(e)) return true;
  if (bpm == null) return false;
  const b = Math.round(bpm);
  return (e.bpmMin == null || b >= e.bpmMin) && (e.bpmMax == null || b <= e.bpmMax);
}

/** True if the entry uses its expression filter rather than the simple one. */
export function usesExpr(e: RulesetEntry): boolean {
  return e.filterMode === 'expr';
}

/** True if the entry filters its playlist (by tempo or by song tags). */
export function hasFilter(e: RulesetEntry): boolean {
  return usesExpr(e) ? (e.expr?.length ?? 0) > 0 : hasBpmRange(e) || hasTagFilter(e);
}

/** True if the entry's filter looks at the tempo (songs with unknown tempo are left out). */
export function usesBpm(e: RulesetEntry): boolean {
  return usesExpr(e) ? exprUsesBpm(e.expr) : hasBpmRange(e);
}

/** True if a song passes the entry's filter, given its tags and tempo. */
export function entryMatches(
  e: RulesetEntry,
  songTags: string[],
  bpm: number | null | undefined,
  bpmConfirmed: boolean,
): boolean {
  if (!hasFilter(e)) return true;
  if (usesBpm(e) && (bpm == null || (e.onlyConfirmed && !bpmConfirmed))) return false;
  if (usesExpr(e)) return matchesExpr(e.expr, songTags, bpm);
  return inBpmRange(e, bpm) && matchesTags(e, songTags);
}

/** Short text of the entry's filter: "(slow OR blues) AND BPM < 120", "90–120 bpm, tagged easy". */
export function filterText(e: RulesetEntry, short = false): string {
  if (!hasFilter(e)) return '';
  if (usesExpr(e)) return exprText(e.expr) + (e.onlyConfirmed ? (short ? ' (confirmed)' : ', confirmed bpm') : '');
  const parts: string[] = [];
  if (hasBpmRange(e))
    parts.push(
      `${e.bpmMin ?? '…'}–${e.bpmMax ?? '…'} bpm${e.onlyConfirmed ? (short ? ' (confirmed)' : ', confirmed') : ''}`,
    );
  if (hasTagFilter(e)) parts.push(tagFilterText(e, short));
  return parts.join(short ? ' · ' : ', ');
}

/** The songs a mix entry may pick from: its playlist, filtered by its BPM range and song tags. */
export function entryTracks(ctx: GeneratorContext, e: RulesetEntry): Track[] {
  const pool = ctx.pools[e.playlistId] ?? [];
  if (!hasFilter(e)) return pool;
  // Filtering a long playlist takes a moment and gives the same songs for every slot: once per context.
  let done = filtered.get(ctx);
  if (!done) filtered.set(ctx, (done = new Map()));
  const have = done.get(e);
  if (have?.pool === pool) return have.tracks;
  const bpm = usesBpm(e);
  const tracks = pool.filter((t) =>
    entryMatches(
      e,
      ctx.tagsOf?.(t) ?? [],
      bpm ? ctx.bpmOf?.(t) : null,
      bpm && e.onlyConfirmed ? !!ctx.bpmConfirmed?.(t) : true,
    ),
  );
  done.set(e, { pool, tracks });
  return tracks;
}
const filtered = new WeakMap<GeneratorContext, Map<RulesetEntry, { pool: Track[]; tracks: Track[] }>>();

export interface Pick {
  track: Track;
  source: PickSource;
  /** Playlist the song was taken from. */
  playlistId?: string;
  /** The mix entry that picked it. */
  entryIndex?: number;
  /** A song to avoid: nothing else was left. */
  avoided?: true;
}

/** The repeating list of ruleset ids for a mix or structure (empty for a blend: see blendSlot). */
export function patternFor(source: GeneratorSource | null, structures: Record<string, Structure>): string[] {
  if (!source || source.kind === 'blend') return [];
  if (source.kind === 'ruleset') return [source.id];
  const s = structures[source.id];
  if (!s) return [];
  const out: string[] = [];
  for (const step of s.steps) for (let i = 0; i < Math.max(0, step.count); i++) out.push(step.rulesetId);
  return out;
}

export function rulesetForSlot(pattern: string[], patternIndex: number): string | undefined {
  if (pattern.length === 0) return undefined;
  return pattern[((patternIndex % pattern.length) + pattern.length) % pattern.length];
}

/** Every mix a source may pick from (for a blend: those of all its keyframes). */
export function rulesetIdsOf(
  source: GeneratorSource | null,
  structures: Record<string, Structure>,
  blends: Record<string, Blend> = {},
): string[] {
  if (source?.kind !== 'blend') return [...new Set(patternFor(source, structures))];
  const keys = blends[source.id]?.keys ?? [];
  return [...new Set(keys.flatMap((k) => patternFor(k.target, structures)))];
}

/** True if the source can pick songs at all (it exists and has at least one mix). */
export function canGenerate(
  source: GeneratorSource | null,
  structures: Record<string, Structure>,
  blends: Record<string, Blend> = {},
): boolean {
  return rulesetIdsOf(source, structures, blends).length > 0;
}

/** Keyframes in time order (stable for equal times). */
export function sortedKeys(blend: Blend): BlendKey[] {
  return blend.keys
    .map((k, i) => ({ k, i }))
    .sort((a, b) => a.k.atMs - b.k.atMs || a.i - b.i)
    .map((x) => x.k);
}

/** Time of the last keyframe (ms), 0 for a blend without keyframes. */
export function blendLengthMs(blend: Blend): number {
  return blend.keys.reduce((m, k) => Math.max(m, k.atMs), 0);
}

/** Factor the keyframe times are multiplied by: stretched to the plan's play time when fitting. */
export function blendScale(blend: Blend, planMs: number | null | undefined, fit: boolean | undefined): number {
  const len = blendLengthMs(blend);
  if (!planMs || planMs <= 0 || fit === false || len <= 0) return 1;
  return planMs / len;
}

/** Smooth step from 0 to 1: the change starts and ends gently. */
export function smooth(f: number): number {
  const x = Math.max(0, Math.min(1, f));
  return x * x * (3 - 2 * x);
}

/** The two keyframe targets around a play time and the share (0…1) of the later one. */
export function blendAt(
  blend: Blend,
  atMs: number,
  scale = 1,
): { from: BlendTarget; to: BlendTarget; toShare: number } | null {
  const keys = sortedKeys(blend);
  if (keys.length === 0) return null;
  const first = keys[0];
  if (atMs <= first.atMs * scale) return { from: first.target, to: first.target, toShare: 0 };
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i].atMs * scale;
    const b = keys[i + 1].atMs * scale;
    if (atMs < b) {
      const from = keys[i].target;
      const to = keys[i + 1].target;
      if (sameTarget(from, to)) return { from, to, toShare: 0 };
      return { from, to, toShare: b > a ? smooth((atMs - a) / (b - a)) : 1 };
    }
  }
  const last = keys[keys.length - 1].target;
  return { from: last, to: last, toShare: 0 };
}

export function sameTarget(a: BlendTarget, b: BlendTarget): boolean {
  return a.kind === b.kind && a.id === b.id;
}

/**
 * The mix for one auto slot of a blend: picks the earlier or later keyframe's target by the
 * share at the slot's play time, then that structure's step for the slot (or the mix itself).
 */
export function blendSlot(
  ctx: GeneratorContext,
  blend: Blend,
  patternIndex: number,
  atMs: number,
  scale = 1,
): { rulesetId?: string; via?: BlendTarget } {
  const at = blendAt(blend, atMs, scale);
  if (!at) return {};
  const via = at.toShare > 0 && ctx.rng() < at.toShare ? at.to : at.from;
  return { rulesetId: rulesetForSlot(patternFor(via, ctx.structures), patternIndex), via };
}

/** Playlist ids needed to generate songs for a source (rulesets plus backup). */
export function playlistsNeeded(
  source: GeneratorSource | null,
  rulesets: Record<string, Ruleset>,
  structures: Record<string, Structure>,
  backupPlaylistId: string | null,
  blends: Record<string, Blend> = {},
): string[] {
  const ids = new Set<string>();
  for (const rid of rulesetIdsOf(source, structures, blends)) {
    for (const e of rulesets[rid]?.entries ?? []) ids.add(e.playlistId);
  }
  if (backupPlaylistId) ids.add(backupPlaylistId);
  return [...ids];
}

function randomOf<T>(items: T[], rng: Rng): T {
  return items[Math.floor(rng() * items.length) % items.length];
}

function weightedPick<T extends { weight: number }>(items: T[], rng: Rng): T {
  const total = items.reduce((s, i) => s + i.weight, 0);
  if (total <= 0) return randomOf(items, rng);
  let r = rng() * total;
  for (const item of items) {
    r -= item.weight;
    if (r < 0) return item;
  }
  return items[items.length - 1];
}

function nearbyArtist(track: Track, avoid: Set<string> | undefined): boolean {
  return !!avoid && avoid.size > 0 && artistKeys(track).some((a) => avoid.has(a));
}

/** True if the song was added to its playlist within the last `days` days. */
export function addedWithin(track: Track, days: number, now = Date.now()): boolean {
  const at = track.addedAt ? Date.parse(track.addedAt) : NaN;
  return at >= now - days * 86_400_000;
}

/** The mix entries that can give songs, each with its songs: the filtered ones, or the whole playlist. */
export function mixSongs(
  ctx: GeneratorContext,
  rulesetId: string | undefined,
  whole = false,
): { track: Track; playlistId: string; entryIndex: number }[] {
  const entries = (rulesetId ? ctx.rulesets[rulesetId]?.entries : undefined) ?? [];
  return entries.flatMap((e, entryIndex) =>
    (whole ? (ctx.pools[e.playlistId] ?? []) : e.percent > 0 ? entryTracks(ctx, e) : []).map((track) => ({
      track,
      playlistId: e.playlistId,
      entryIndex,
    })),
  );
}

/** How many different songs of a source's mixes, with their filters, pass a test. */
function countSongs(ctx: GeneratorContext, source: GeneratorSource | null, test: (t: Track) => boolean): number {
  const seen = new Set<string>();
  let n = 0;
  for (const rid of rulesetIdsOf(source, ctx.structures, ctx.blends))
    for (const { track } of mixSongs(ctx, rid)) {
      if (!test(track) || isUsed(track, seen)) continue;
      addKeys(track, seen);
      n++;
    }
  return n;
}

/** How many different songs of a source's mixes, with their filters, were added in the last `days` days. */
export function countRecent(ctx: GeneratorContext, source: GeneratorSource | null, days: number): number {
  return countSongs(ctx, source, (t) => addedWithin(t, days));
}

/** How many different songs of a source's mixes, with their filters, are none of these. */
export function countOthers(ctx: GeneratorContext, source: GeneratorSource | null, avoided: Set<string>): number {
  return countSongs(ctx, source, (t) => !isUsed(t, avoided));
}

/**
 * Picks one song for a slot using a ruleset. Order of preference:
 * 1. an unused song from the ruleset's playlists, weighted by percentage
 *    (playlists that are used up drop out and the others share their weight),
 * 2. an unused song from the backup playlist (rather one that isn't to be avoided),
 * 3. any song from the backup playlist (or, without a backup, from the ruleset), repeating.
 * avoidArtists: artists of the songs right around the slot (artist spacing). Songs by them are left
 * out at each step, unless that step has nothing else: spacing gives way before the mix does.
 * recent: this share of the picks are recently added songs, while the mix has any. The playlist is
 * still chosen by the mix's percentages; if it has no new song left, one of the others gives it.
 * avoid: songs of other parties. The mix gives them only once it has no other unused song, even by an
 * artist who is close, but still before the backup.
 */
export function pickTrack(
  ctx: GeneratorContext,
  rulesetId: string | undefined,
  used: Set<string>,
  avoidArtists?: Set<string>,
  recent?: RecentPreference | null,
  avoid?: Set<string>,
): Pick | null {
  const ruleset = rulesetId ? ctx.rulesets[rulesetId] : undefined;
  const avoided = (t: Track) => !!avoid && isUsed(t, avoid);
  const mark = (t: Track): { avoided?: true } => (avoided(t) ? { avoided: true } : {});
  const ruleEntries = (spaced: boolean, others: boolean) =>
    (ruleset?.entries ?? [])
      .map((e, entryIndex) => ({
        weight: e.percent,
        playlistId: e.playlistId,
        entryIndex,
        candidates: entryTracks(ctx, e).filter(
          (t) => !isUsed(t, used) && !(spaced && nearbyArtist(t, avoidArtists)) && !(others && avoided(t)),
        ),
      }))
      .filter((e) => e.candidates.length > 0 && e.weight > 0);
  let entries = ruleEntries(true, true);
  if (entries.length === 0) entries = ruleEntries(false, true);
  if (entries.length === 0 && avoid?.size) {
    entries = ruleEntries(true, false);
    if (entries.length === 0) entries = ruleEntries(false, false);
  }
  if (entries.length > 0) {
    let entry = weightedPick(entries, ctx.rng);
    if (recent && ctx.rng() * 100 < recent.percent) {
      const added = entries
        .map((e) => ({ ...e, candidates: e.candidates.filter((t) => addedWithin(t, recent.days)) }))
        .filter((e) => e.candidates.length > 0);
      const { playlistId, entryIndex } = entry;
      if (added.length > 0)
        entry =
          added.find((e) => e.playlistId === playlistId && e.entryIndex === entryIndex) ?? weightedPick(added, ctx.rng);
    }
    const track = randomOf(entry.candidates, ctx.rng);
    return { track, source: 'rules', playlistId: entry.playlistId, entryIndex: entry.entryIndex, ...mark(track) };
  }

  const backup = ctx.backupPlaylistId ? (ctx.pools[ctx.backupPlaylistId] ?? []) : [];
  const allUnused = backup.filter((t) => !isUsed(t, used));
  const others = allUnused.filter((t) => !avoided(t));
  const unusedBackup = others.length > 0 ? others : allUnused;
  const spacedBackup = unusedBackup.filter((t) => !nearbyArtist(t, avoidArtists));
  const freshBackup = spacedBackup.length > 0 ? spacedBackup : unusedBackup;
  const backupId = ctx.backupPlaylistId ?? undefined;
  if (freshBackup.length > 0) {
    const track = randomOf(freshBackup, ctx.rng);
    return { track, source: 'backup', playlistId: backupId, ...mark(track) };
  }

  if (backup.length > 0) return { track: randomOf(backup, ctx.rng), source: 'repeat', playlistId: backupId };
  const all = (ruleset?.entries ?? []).flatMap((e, entryIndex) =>
    entryTracks(ctx, e).map((track) => ({ track, playlistId: e.playlistId, entryIndex })),
  );
  if (all.length > 0) return { ...randomOf(all, ctx.rng), source: 'repeat' };
  return null;
}

/** Problems with a ruleset, or an empty list if it is valid. */
export function validateRuleset(r: Ruleset): string[] {
  const errors: string[] = [];
  if (r.entries.length === 0) errors.push('Add at least one playlist.');
  const sum = r.entries.reduce((s, e) => s + e.percent, 0);
  if (Math.round(sum) !== 100) errors.push(`Percentages add up to ${sum}%, they must add up to 100%.`);
  if (r.entries.some((e) => e.percent <= 0)) errors.push('Every playlist needs more than 0%.');
  for (const e of r.entries) {
    const err = usesExpr(e) ? exprError(e.expr) : null;
    if (err) {
      errors.push(`A filter is not finished: ${err}`);
      break;
    }
  }
  if (r.entries.some((e) => e.bpmMin != null && e.bpmMax != null && e.bpmMin > e.bpmMax))
    errors.push('A BPM range has its lowest value above its highest.');
  return errors;
}

/**
 * Sets one entry's percentage and adjusts the others proportionally so the
 * total stays at 100. Results are whole numbers.
 */
export function rebalance(percents: number[], index: number, value: number): number[] {
  const n = percents.length;
  if (n === 0) return [];
  if (n === 1) return [100];
  const v = Math.max(0, Math.min(100, Math.round(value)));
  const rest = 100 - v;
  const others = percents.map((p, i) => (i === index ? 0 : Math.max(0, p)));
  const otherSum = others.reduce((s, p) => s + p, 0);
  const raw = others.map((p, i) => (i === index ? 0 : otherSum > 0 ? (p / otherSum) * rest : rest / (n - 1)));
  const out = raw.map((x) => Math.floor(x));
  let remainder = rest - out.reduce((s, x, i) => (i === index ? s : s + x), 0);
  // Hand out the rounding remainder to the largest fractional parts.
  const order = raw
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .filter((o) => o.i !== index)
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; remainder > 0 && order.length > 0; k++, remainder--) out[order[k % order.length].i]++;
  out[index] = v;
  return out;
}
