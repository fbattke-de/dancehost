import { newChecks } from './checks';
import { addKeys, artistKeys, isUsed, songKeys } from './songKey';
import {
  addedWithin,
  blendScale,
  blendSlot,
  canGenerate,
  GeneratorContext,
  patternFor,
  pickTrack,
  rulesetForSlot,
} from './generator';
import {
  PLAYED_THRESHOLD_MS,
  type BlendTarget,
  type GeneratorSource,
  type PartyItem,
  type PartyState,
  type RecentPreference,
  type Track,
} from './types';

export const DEFAULT_LOOKAHEAD = 20;

let counter = 0;
export function newKey(): string {
  counter = (counter + 1) % 1_000_000;
  return Date.now().toString(36) + '-' + counter.toString(36) + '-' + Math.random().toString(36).slice(2, 7);
}

export function createParty(
  name: string,
  source: GeneratorSource | null,
  planMs: number | null = null,
  recent: RecentPreference | null = null,
  avoid: string[] | null = null,
): PartyState {
  return {
    recent,
    avoid,
    blendFit: true,
    planMs: planMs && planMs > 0 ? planMs : null,
    id: newKey(),
    name,
    createdAt: Date.now(),
    manual: [],
    auto: [],
    currentKey: null,
    nextPatternIndex: 0,
    excludedSongKeys: [],
    source,
  };
}

/** All items in play order. */
export function allItems(state: PartyState): PartyItem[] {
  return [...state.manual, ...state.auto];
}

/** Index of the current song in the manual list, or -1 if nothing has played yet. */
export function currentIndex(state: PartyState): number {
  return state.currentKey ? state.manual.findIndex((i) => i.key === state.currentKey) : -1;
}

/** True for songs that are playing or already done: they can no longer be changed. */
export function isLocked(state: PartyState, key: string): boolean {
  const cur = currentIndex(state);
  const idx = state.manual.findIndex((i) => i.key === key);
  return idx >= 0 && idx <= cur;
}

/** Song keys auto-generation may not pick: everything in the party plus excluded songs. */
export function usedKeys(state: PartyState, extra: PartyItem[] = []): Set<string> {
  const used = new Set(state.excludedSongKeys);
  for (const item of state.manual) addKeys(item.track, used);
  for (const item of state.auto) addKeys(item.track, used);
  for (const item of extra) addKeys(item.track, used);
  return used;
}

function excludeTrack(state: PartyState, track: Track): string[] {
  const set = new Set(state.excludedSongKeys);
  for (const k of songKeys(track)) set.add(k);
  return [...set];
}

/**
 * Artist spacing: the artists of the songs within reach of position `at` of the list (the songs
 * before it and, for a slot in the middle, after it). Undefined when spacing is off.
 */
function artistsNear(list: PartyItem[], at: number, ctx: GeneratorContext, after: boolean): Set<string> | undefined {
  const reach = Math.floor(ctx.artistSpacing ?? 0) - 1;
  if (reach <= 0) return undefined;
  const near = [...list.slice(Math.max(0, at - reach), at), ...(after ? list.slice(at, at + reach) : [])];
  return new Set(near.flatMap((i) => artistKeys(i.track)));
}

/** Artists to avoid for a song added at the end of the list. */
function artistsBefore(state: PartyState, auto: PartyItem[], ctx: GeneratorContext): Set<string> | undefined {
  const list = [...state.manual, ...auto];
  return artistsNear(list, list.length, ctx, false);
}

/** Which mix an auto slot uses (and, for a blend, which keyframe target it came from). */
export interface Slot {
  rulesetId?: string;
  via?: BlendTarget;
}

/** True if the party's source can pick auto songs. */
export function generates(state: PartyState, ctx: GeneratorContext): boolean {
  return canGenerate(state.source, ctx.structures, ctx.blends);
}

/** The factor a blend's keyframe times are stretched by in this party (1 unless a fitted plan). */
export function partyBlendScale(state: PartyState, ctx: GeneratorContext): number {
  const blend = state.source?.kind === 'blend' ? ctx.blends?.[state.source.id] : undefined;
  return blend ? blendScale(blend, state.planMs, state.blendFit) : 1;
}

/** Chooses the mix for a new auto slot at position patternIndex, starting atMs into the party. */
export function slotFor(state: PartyState, ctx: GeneratorContext, patternIndex: number, atMs: number): Slot {
  const source = state.source;
  if (!source) return {};
  if (source.kind === 'blend') {
    const blend = ctx.blends?.[source.id];
    return blend ? blendSlot(ctx, blend, patternIndex, atMs, partyBlendScale(state, ctx)) : {};
  }
  return { rulesetId: rulesetForSlot(patternFor(source, ctx.structures), patternIndex) };
}

/** Play time of the first n songs of a list (ms). */
function msOf(list: PartyItem[], n = list.length): number {
  let sum = 0;
  for (let i = 0; i < n && i < list.length; i++) sum += list[i].track.durationMs;
  return sum;
}

/** When each song of `list` starts (ms of play time), after the songs `before` it. */
export function startTimes(before: PartyItem[], list: PartyItem[]): number[] {
  let at = msOf(before);
  return list.map((i) => {
    const start = at;
    at += i.track.durationMs;
    return start;
  });
}

/** The slot an existing auto song had, for replacing it with the same mix. */
function keepSlot(state: PartyState, ctx: GeneratorContext, item: PartyItem, atMs: number): Slot {
  if (item.rulesetId) return { rulesetId: item.rulesetId, via: item.via };
  return slotFor(state, ctx, item.patternIndex ?? 0, atMs);
}

/** The mark for a recently added song, in a party that prefers those. */
function newMark(state: PartyState, track: Track): { isNew?: true } {
  return state.recent && addedWithin(track, state.recent.days) ? { isNew: true } : {};
}

function makeAutoItem(
  state: PartyState,
  ctx: GeneratorContext,
  slot: Slot,
  patternIndex: number,
  used: Set<string>,
  avoidArtists?: Set<string>,
): PartyItem | null {
  const rid = slot.rulesetId;
  const pick = pickTrack(ctx, rid, used, avoidArtists, state.recent, songsToAvoid(state, ctx));
  if (!pick) return null;
  addKeys(pick.track, used);
  return {
    key: newKey(),
    track: pick.track,
    auto: true,
    rulesetId: rid,
    ...(slot.via ? { via: slot.via } : {}),
    patternIndex,
    playlistId: pick.playlistId,
    ...(pick.entryIndex != null ? { entryIndex: pick.entryIndex } : {}),
    source: pick.source,
    ...newMark(state, pick.track),
    ...(pick.avoided ? { playedBefore: true } : {}),
    playedMs: 0,
  };
}

/** The parties and plans a party avoids songs from, as far as they still exist. Never the party itself. */
export function avoidedParties(ids: string[] | null | undefined, parties: PartyState[], self?: string): PartyState[] {
  return ids?.length ? parties.filter((p) => p.id !== self && ids.includes(p.id)) : [];
}

/** The songs of a party or plan that others avoid: those played for at least 20 seconds, or a plan's whole list. */
export function songsPlayedOrPlanned(state: PartyState): Track[] {
  return isPlan(state) ? planTracks(state) : playedTracks(state);
}

/** All keys of the songs of these parties and plans, and how many different songs they are. */
export function avoidedSongs(parties: PartyState[]): { keys: Set<string>; count: number } {
  const keys = new Set<string>();
  let count = 0;
  for (const track of parties.flatMap(songsPlayedOrPlanned)) {
    if (!isUsed(track, keys)) count++;
    addKeys(track, keys);
  }
  return { keys, count };
}

/** Looks up the song keys of parties to avoid (GeneratorContext.avoidedKeys); each list is read once. */
export function avoidedKeysOf(parties: PartyState[]): (ids: string[]) => Set<string> {
  const done = new Map<string, Set<string>>();
  return (ids) => {
    const list = ids.join(' ');
    let keys = done.get(list);
    if (!keys) done.set(list, (keys = avoidedSongs(avoidedParties(ids, parties)).keys));
    return keys;
  };
}

function songsToAvoid(state: PartyState, ctx: GeneratorContext): Set<string> | undefined {
  const ids = state.avoid?.filter((id) => id !== state.id);
  return ids?.length ? ctx.avoidedKeys?.(ids) : undefined;
}

/** True for a party in plan-ahead mode. */
export function isPlan(state: PartyState): boolean {
  return !!state.planMs && state.planMs > 0;
}

/** Total play time of all songs in the list (ms). */
export function totalMs(state: PartyState): number {
  return allItems(state).reduce((sum, i) => sum + i.track.durationMs, 0);
}

const MAX_PLAN_SONGS = 1000;

/**
 * Plan-ahead mode: drops auto songs from the end while the list is still long enough without
 * them, then appends auto songs until the total play time reaches the plan's play time.
 */
function fillToPlan(state: PartyState, ctx: GeneratorContext): PartyState {
  const target = state.planMs ?? 0;
  const auto = [...state.auto];
  let total = totalMs(state);
  let next = state.nextPatternIndex;
  // Drop auto songs from the end; spread manual songs always stay.
  for (let i = auto.length - 1; i >= 0; i--) {
    if (isSpread(auto[i])) continue;
    if (total - auto[i].track.durationMs < target) break;
    total -= auto[i].track.durationMs;
    next = auto[i].patternIndex ?? next;
    auto.splice(i, 1);
  }
  if (generates(state, ctx)) {
    const used = usedKeys({ ...state, auto });
    while (total < target && state.manual.length + auto.length < MAX_PLAN_SONGS) {
      const slot = slotFor(state, ctx, next, total);
      const item = makeAutoItem(state, ctx, slot, next, used, artistsBefore(state, auto, ctx));
      if (!item) break;
      auto.push(item);
      total += item.track.durationMs;
      next++;
    }
  }
  return { ...state, auto, nextPatternIndex: next };
}

/** Turns "fit blend to play time" on or off. Only new songs follow; see regenerateFrom. */
export function setBlendFit(state: PartyState, fit: boolean, ctx: GeneratorContext): PartyState {
  return planned({ ...state, blendFit: fit }, ctx);
}

/** Changes the play time of a plan and refills or trims its auto songs. */
export function setPlanMs(state: PartyState, planMs: number, ctx: GeneratorContext): PartyState {
  return fillToPlan({ ...state, planMs: Math.max(0, planMs) }, ctx);
}

/**
 * Appends auto songs until at least `lookahead` songs are waiting after the current one.
 * In plan-ahead mode: fills (or trims) the auto songs to the plan's play time instead.
 */
export function topUp(state: PartyState, ctx: GeneratorContext, lookahead = DEFAULT_LOOKAHEAD): PartyState {
  if (isPlan(state)) return fillToPlan(state, ctx);
  if (!generates(state, ctx)) return state;
  const waiting = state.manual.length - 1 - currentIndex(state) + state.auto.length;
  if (waiting >= lookahead) return state;
  const used = usedKeys(state);
  const auto = [...state.auto];
  let next = state.nextPatternIndex;
  let at = totalMs(state);
  for (let i = waiting; i < lookahead; i++) {
    const item = makeAutoItem(state, ctx, slotFor(state, ctx, next, at), next, used, artistsBefore(state, auto, ctx));
    if (!item) break;
    auto.push(item);
    at += item.track.durationMs;
    next++;
  }
  return { ...state, auto, nextPatternIndex: next };
}

export function addManual(state: PartyState, track: Track): PartyState {
  const item: PartyItem = { key: newKey(), track, auto: false, playedMs: 0 };
  return { ...state, manual: [...state.manual, item], excludedSongKeys: excludeTrack(state, track) };
}

export function removeManual(state: PartyState, key: string): PartyState {
  if (isLocked(state, key)) return state;
  return { ...state, manual: state.manual.filter((i) => i.key !== key) };
}

/** Moves an upcoming manual song to a new index among the manual list (never before the current song). */
export function moveManual(state: PartyState, key: string, toIndex: number): PartyState {
  if (isLocked(state, key)) return state;
  const from = state.manual.findIndex((i) => i.key === key);
  if (from < 0) return state;
  const minIndex = currentIndex(state) + 1;
  const manual = [...state.manual];
  const [item] = manual.splice(from, 1);
  const to = Math.max(minIndex, Math.min(manual.length, toIndex));
  manual.splice(to, 0, item);
  return { ...state, manual };
}

/**
 * Moves an auto song to the end of the manual list. Its auto slot is refilled in place
 * with a new song chosen by the same ruleset (the same step of the structure).
 */
export function moveAutoToManual(
  state: PartyState,
  key: string,
  ctx: GeneratorContext,
  lookahead?: number,
): PartyState {
  const idx = state.auto.findIndex((i) => i.key === key);
  if (idx < 0) return state;
  const item = state.auto[idx];
  if (isSpread(item)) {
    const back: PartyState = {
      ...state,
      manual: [...state.manual, { ...item, spread: false }],
      auto: state.auto.filter((i) => i.key !== key),
    };
    return isPlan(back) ? fillToPlan(back, ctx) : topUp(back, ctx, lookahead);
  }
  const moved: PartyState = {
    ...state,
    manual: [...state.manual, item],
    auto: state.auto.filter((i) => i.key !== key),
    excludedSongKeys: excludeTrack(state, item.track),
  };
  const list = [...moved.manual, ...moved.auto];
  const around = artistsNear(list, moved.manual.length + idx, ctx, true);
  const slot = keepSlot(state, ctx, item, msOf(list, moved.manual.length + idx));
  const replacement = makeAutoItem(state, ctx, slot, item.patternIndex ?? 0, usedKeys(moved), around);
  if (!replacement) return topUp(moved, ctx, lookahead);
  const auto = [...moved.auto];
  auto.splice(idx, 0, replacement);
  return planned({ ...moved, auto }, ctx);
}

/** Removes an auto song and puts a new one, chosen with the same ruleset, in its place. */
export function removeAuto(state: PartyState, key: string, ctx: GeneratorContext): PartyState {
  const idx = state.auto.findIndex((i) => i.key === key);
  if (idx < 0) return state;
  const removed = state.auto[idx];
  const excluded = excludeTrack(state, removed.track);
  const without: PartyState = { ...state, auto: state.auto.filter((i) => i.key !== key), excludedSongKeys: excluded };
  // A spread manual song takes its slot with it: nothing replaces it.
  if (isSpread(removed)) return planned(without, ctx);
  const used = usedKeys(without);
  const list = [...without.manual, ...without.auto];
  const around = artistsNear(list, without.manual.length + idx, ctx, true);
  const slot = keepSlot(state, ctx, removed, msOf(list, without.manual.length + idx));
  const replacement = makeAutoItem(state, ctx, slot, removed.patternIndex ?? 0, used, around);
  const auto = [...without.auto];
  if (replacement) auto.splice(idx, 0, replacement);
  return planned({ ...without, auto }, ctx);
}

/** The upcoming auto songs that are the same song as `track` (any version of it). Spread manual songs don't count. */
export function autoCopies(state: PartyState, track: Track): PartyItem[] {
  const keys = new Set(songKeys(track));
  return state.auto.filter((i) => !isSpread(i) && isUsed(i.track, keys));
}

/** After the user added `track` by hand: replaces its upcoming auto copies, so it doesn't play twice. */
export function replaceCopies(state: PartyState, track: Track, ctx: GeneratorContext, lookahead?: number): PartyState {
  let out = state;
  for (const copy of autoCopies(state, track)) out = removeAuto(out, copy.key, ctx);
  return topUp(out, ctx, lookahead);
}

/**
 * Puts a song the user chose into an auto slot. Only the song changes: the slot keeps its mix and its
 * place in the structure or blend, and is replaced or regenerated like any other. The song that was
 * there is not picked again.
 */
export function chooseAuto(
  state: PartyState,
  key: string,
  choice: { track: Track; playlistId: string; entryIndex: number },
  ctx: GeneratorContext,
): PartyState {
  const idx = state.auto.findIndex((i) => i.key === key);
  if (idx < 0 || isSpread(state.auto[idx])) return state;
  const { isNew: _, playedBefore: __, ...slot } = state.auto[idx];
  // A new key: a song already waiting in Spotify's queue under the old one is not this song.
  const item: PartyItem = {
    ...slot,
    ...choice,
    key: newKey(),
    source: 'rules',
    ...newMark(state, choice.track),
    playedMs: 0,
  };
  const auto = [...state.auto];
  auto.splice(idx, 1, item);
  return planned({ ...state, auto, excludedSongKeys: excludeTrack(state, slot.track) }, ctx);
}

/**
 * Replaces the selected auto song and every auto song after it with newly chosen songs.
 * The new songs differ from the replaced ones.
 */
export function regenerateFrom(state: PartyState, key: string, ctx: GeneratorContext): PartyState {
  const idx = state.auto.findIndex((i) => i.key === key);
  if (idx < 0) return state;
  const tail = state.auto.slice(idx);
  const discarded = tail.filter((i) => !isSpread(i));
  if (discarded.length === 0) return state;
  // Spread manual songs keep their places; only the auto songs around them are new.
  const kept: PartyState = { ...state, auto: [...state.auto.slice(0, idx), ...tail.filter(isSpread)] };
  const used = usedKeys(kept, discarded);
  const start = discarded[0].patternIndex ?? state.nextPatternIndex;
  const auto = state.auto.slice(0, idx);
  let next = start;
  let at = msOf(state.manual) + msOf(auto);
  for (const old of tail) {
    if (isSpread(old)) {
      auto.push(old);
      at += old.track.durationMs;
      continue;
    }
    // Nothing to pick from (the playlists can't be read right now): keep the old song.
    const item =
      makeAutoItem(state, ctx, slotFor(state, ctx, next, at), next, used, artistsBefore(state, auto, ctx)) ?? old;
    auto.push(item);
    at += item.track.durationMs;
    next++;
  }
  return planned({ ...state, auto, nextPatternIndex: next }, ctx);
}

/** A manual song placed among the auto songs ("spread"). */
export function isSpread(item: PartyItem): boolean {
  return !!item.spread;
}

/** Spread songs never go into the next this many songs. */
const SPREAD_MIN_AHEAD = 2;

/**
 * Where a spread song may go in the auto list: not among the next 2 songs, and not right next
 * to another spread song. Falls back to fewer rules when the list is too short.
 */
function spreadSlots(state: PartyState, auto: PartyItem[], from: number, to: number): number[] {
  const manualAhead = state.manual.length - 1 - currentIndex(state);
  const lo = Math.max(from, SPREAD_MIN_AHEAD - manualAhead, 0);
  const hi = Math.min(to, auto.length);
  const all: number[] = [];
  for (let i = lo; i <= hi; i++) all.push(i);
  const apart = all.filter((i) => !(auto[i - 1] && isSpread(auto[i - 1])) && !(auto[i] && isSpread(auto[i])));
  if (apart.length > 0) return apart;
  if (all.length > 0) return all;
  return [auto.length];
}

/**
 * Moves an upcoming manual song to a random spot among the auto songs. It keeps its slot there
 * when auto songs around it are replaced or regenerated. Returns the new state and the song's
 * position among the upcoming songs (1 = next).
 */
export function spreadManual(
  state: PartyState,
  key: string,
  rng: () => number = Math.random,
): { state: PartyState; position: number } {
  const idx = state.manual.findIndex((i) => i.key === key);
  if (idx < 0 || isLocked(state, key)) return { state, position: 0 };
  const item = { ...state.manual[idx], spread: true };
  const without: PartyState = { ...state, manual: state.manual.filter((i) => i.key !== key) };
  const slots = spreadSlots(without, without.auto, 0, without.auto.length);
  const at = slots[Math.floor(rng() * slots.length) % slots.length];
  const auto = [...without.auto];
  auto.splice(at, 0, item);
  const next: PartyState = { ...without, auto };
  return { state: next, position: upcomingItems(next).findIndex((i) => i.key === key) + 1 };
}

/**
 * Puts a manual song (spread or not) among the auto songs, right before the song `beforeKey`, or at
 * the end (null). It keeps that place when the auto songs around it change.
 */
export function placeManual(state: PartyState, key: string, beforeKey: string | null): PartyState {
  const spread = state.auto.find((i) => i.key === key);
  const item = spread ?? state.manual.find((i) => i.key === key);
  if (!item || (spread ? !isSpread(spread) : isLocked(state, key))) return state;
  const auto = state.auto.filter((i) => i.key !== key);
  const at = beforeKey === null ? auto.length : auto.findIndex((i) => i.key === beforeKey);
  if (at < 0) return state;
  auto.splice(at, 0, { ...item, spread: true });
  return { ...state, manual: state.manual.filter((i) => i.key !== key), auto };
}

/** Spreads all upcoming manual songs evenly, each at a random spot within its share of the auto songs. */
export function spreadAllManual(state: PartyState, rng: () => number = Math.random): PartyState {
  const items = state.manual.slice(currentIndex(state) + 1);
  if (items.length === 0) return state;
  const keys = new Set(items.map((i) => i.key));
  let out: PartyState = { ...state, manual: state.manual.filter((i) => !keys.has(i.key)) };
  const n = items.length;
  const len = out.auto.length;
  items.forEach((item, j) => {
    // Share j of the original auto songs, shifted by the songs already placed before it.
    const from = Math.floor((j * len) / n) + j;
    const to = Math.floor(((j + 1) * len) / n) + j;
    const slots = spreadSlots(out, out.auto, from, to);
    const at = slots[Math.floor(rng() * slots.length) % slots.length];
    const auto = [...out.auto];
    auto.splice(at, 0, { ...item, spread: true });
    out = { ...out, auto };
  });
  return out;
}

/** Moves every spread song back to the end of the manual list, in list order. Their spots close: no new auto songs. */
export function bringBackSpread(state: PartyState): PartyState {
  const spread = state.auto.filter(isSpread);
  if (spread.length === 0) return state;
  return {
    ...state,
    manual: [...state.manual, ...spread.map((i) => ({ ...i, spread: false }))],
    auto: state.auto.filter((i) => !isSpread(i)),
  };
}

/** In plan-ahead mode, brings the list back to the plan's play time after an edit. */
function planned(state: PartyState, ctx: GeneratorContext): PartyState {
  return isPlan(state) ? fillToPlan(state, ctx) : state;
}

/**
 * Changes the ruleset or structure (and the preference for recent songs and the parties to avoid) and regenerates all auto songs. Spread manual songs keep their
 * places among them.
 */
export function setSource(
  state: PartyState,
  source: GeneratorSource | null,
  ctx: GeneratorContext,
  lookahead?: number,
  recent: RecentPreference | null = state.recent ?? null,
  avoid: string[] | null = state.avoid ?? null,
): PartyState {
  let out: PartyState = { ...state, source, recent, avoid, auto: [], nextPatternIndex: 0 };
  const last = state.auto.findLastIndex(isSpread);
  if (last >= 0) {
    const kept = state.auto.filter(isSpread);
    const used = usedKeys(out, kept);
    const auto: PartyItem[] = [];
    let index = 0;
    let at = totalMs(out);
    for (const old of state.auto.slice(0, last + 1)) {
      const item = isSpread(old)
        ? old
        : generates(out, ctx)
          ? makeAutoItem(out, ctx, slotFor(out, ctx, index, at), index, used, artistsBefore(out, auto, ctx))
          : null;
      if (!item) continue;
      auto.push(item);
      at += item.track.durationMs;
      if (item !== old) index++;
    }
    out = { ...out, auto, nextPatternIndex: index };
  }
  return topUp(out, ctx, lookahead);
}

/** The song after the current one, or the first song if nothing has played yet. */
export function nextItem(state: PartyState): PartyItem | null {
  const cur = currentIndex(state);
  if (cur + 1 < state.manual.length) return state.manual[cur + 1];
  return state.auto[0] ?? null;
}

export function currentItem(state: PartyState): PartyItem | null {
  const cur = currentIndex(state);
  return cur >= 0 ? state.manual[cur] : null;
}

/**
 * Makes `key` the current song. An auto song becomes part of the fixed list when it starts,
 * so songs added manually afterwards are played after it.
 */
export function startItem(state: PartyState, key: string, ctx?: GeneratorContext, lookahead?: number): PartyState {
  const cur = currentIndex(state);
  let manual = state.manual;
  let auto = state.auto;
  const autoIdx = auto.findIndex((i) => i.key === key);
  const manualIdx = manual.findIndex((i) => i.key === key);
  if (autoIdx >= 0) {
    // Songs jumped over stay in the list and play afterwards.
    const item = { ...auto[autoIdx], spread: false };
    if (cur + 1 < manual.length) manual = [...manual.slice(0, cur + 1), item, ...manual.slice(cur + 1)];
    else manual = [...manual, item];
    auto = auto.filter((i) => i.key !== key);
  } else if (manualIdx > cur + 1) {
    const item = manual[manualIdx];
    const rest = manual.filter((i) => i.key !== key);
    manual = [...rest.slice(0, cur + 1), item, ...rest.slice(cur + 1)];
  } else if (manualIdx < 0) {
    return state;
  }
  const item = manual.find((i) => i.key === key)!;
  const next: PartyState = {
    ...state,
    manual,
    auto,
    currentKey: key,
    excludedSongKeys: excludeTrack(state, item.track),
  };
  return ctx ? topUp(next, ctx, lookahead) : next;
}

/** Upcoming songs in play order: the rest of the manual list, then the auto songs. */
export function upcomingItems(state: PartyState): PartyItem[] {
  return [...state.manual.slice(currentIndex(state) + 1), ...state.auto];
}

/** Turns "end party" mode on (n more songs after the current one) or off (null). */
export function setEndAfter(state: PartyState, n: number | null): PartyState {
  return { ...state, endAfter: n === null ? null : Math.max(0, Math.floor(n)) };
}

/** Counts one more song started while in "end party" mode. */
export function countEndSong(state: PartyState): PartyState {
  if (state.endAfter == null) return state;
  return { ...state, endAfter: Math.max(0, state.endAfter - 1) };
}

/** True when the current song is the last one of the party. */
export function isLastSong(state: PartyState): boolean {
  return state.endAfter === 0;
}

/**
 * "End party" mode: the key of the last song that will play, to mark the end of the party in the list.
 * Null while that song isn't in the list yet (more auto songs are still to be picked).
 */
export function lastSongKey(state: PartyState): string | null {
  if (state.endAfter == null) return null;
  if (state.endAfter === 0) return currentItem(state)?.key ?? null;
  const upcoming = upcomingItems(state);
  if (upcoming.length < state.endAfter && state.source) return null;
  return (upcoming[state.endAfter - 1] ?? upcoming[upcoming.length - 1] ?? currentItem(state))?.key ?? null;
}

/**
 * What is left in "end party" mode: the songs still to play (current one included, if any)
 * and the time left in ms, given how far the current song has played.
 */
export function endPlan(state: PartyState, currentProgressMs = 0): { songs: number; ms: number } | null {
  if (state.endAfter == null) return null;
  const cur = currentItem(state);
  const rest = upcomingItems(state).slice(0, state.endAfter);
  const curMs = cur ? Math.max(0, cur.track.durationMs - currentProgressMs) : 0;
  return { songs: rest.length + (cur ? 1 : 0), ms: curMs + rest.reduce((sum, i) => sum + i.track.durationMs, 0) };
}

export function addPlayed(state: PartyState, key: string, ms: number): PartyState {
  if (ms <= 0) return state;
  return {
    ...state,
    manual: state.manual.map((i) => (i.key === key ? { ...i, playedMs: i.playedMs + ms } : i)),
  };
}

export function wasPlayed(item: PartyItem): boolean {
  return item.playedMs >= PLAYED_THRESHOLD_MS;
}

/**
 * A plan turned into a normal (live) party: same songs, manual and auto parts kept, nothing played.
 * Auto songs then follow the usual "songs planned ahead" count once the party plays.
 */
export function planToLive(state: PartyState, name: string): PartyState {
  return {
    ...state,
    id: newKey(),
    name,
    createdAt: Date.now(),
    updatedAt: undefined,
    planMs: null,
    currentKey: null,
    savedUrl: null,
    endAfter: null,
    manual: state.manual.map((i) => ({ ...i, key: newKey(), playedMs: 0 })),
    auto: state.auto.map((i) => ({ ...i, key: newKey(), playedMs: 0 })),
  };
}

/** A plan's whole list, in order, for saving to Spotify. */
export function planTracks(state: PartyState): Track[] {
  return allItems(state).map((i) => i.track);
}

/** Songs to save as a Spotify playlist: those listened to for at least 20 seconds, in party order. */
export function playedTracks(state: PartyState): Track[] {
  return state.manual.filter(wasPlayed).map((i) => i.track);
}

/** True if any upcoming auto song came from the backup playlist or is a repeat. */
export function usesBackup(state: PartyState): boolean {
  return state.auto.some((i) => i.source === 'backup' || i.source === 'repeat');
}

/**
 * A fresh copy of a party for playing it again, looking just like it: the manual list (songs
 * played, the current one and the upcoming manual songs) and the auto list stay as they are, with
 * where each song came from. Songs skipped before 20 s are left out. Nothing is marked as played.
 */
export function copyForReplay(state: PartyState, name: string): PartyState {
  const cur = currentIndex(state);
  const fresh = (i: PartyItem): PartyItem => ({ ...i, key: newKey(), playedMs: 0 });
  const manual = state.manual.filter((i, idx) => idx >= cur || wasPlayed(i)).map(fresh);
  const auto = state.auto.map(fresh);
  let out: PartyState = {
    ...createParty(name, state.source),
    blendFit: state.blendFit,
    recent: state.recent,
    avoid: state.avoid,
    checks: state.checks,
    manual,
    auto,
    nextPatternIndex: state.nextPatternIndex,
  };
  for (const i of [...manual, ...auto]) out = { ...out, excludedSongKeys: excludeTrack(out, i.track) };
  return out;
}

/**
 * The parties and plans a copy with the same setup avoids unless the user chooses others: the one it
 * comes from, and those that one avoids.
 */
export function avoidForCopy(state: PartyState): string[] {
  return [...new Set([state.id, ...(state.avoid ?? [])])];
}

/** A new party or plan with the setup of another one, still empty. avoid: see avoidForCopy; null for none. */
export function sameSetup(state: PartyState, name: string, avoid: string[] | null = avoidForCopy(state)): PartyState {
  return {
    ...createParty(name, state.source, state.planMs ?? null, state.recent, avoid?.length ? avoid : null),
    blendFit: state.blendFit,
    ...(state.checks ? { checks: newChecks(state.checks) } : {}),
  };
}

/** A copy of a plan with its whole list, as a new plan to change. */
export function copyPlan(state: PartyState, name: string): PartyState {
  return {
    ...state,
    id: newKey(),
    name,
    createdAt: Date.now(),
    updatedAt: undefined,
    savedUrl: null,
    currentKey: null,
    endAfter: null,
  };
}

/**
 * A party as a new plan: the songs that were played (or, if none were, all its songs) become the
 * plan's list, and its play time is their length, so no auto songs are added until it is raised.
 */
export function partyAsPlan(state: PartyState, name: string): PartyState {
  const copy = copyForReplay(state, name);
  const total = totalMs(copy);
  return { ...copy, planMs: Math.max(total, 60_000) };
}
