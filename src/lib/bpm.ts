/**
 * Optional tempo (BPM) lookup. Spotify no longer gives new apps audio features, so this asks
 * free services that need no account: ReccoBeats (by Spotify track id, works in the browser)
 * and, on phones only, Deezer (by ISRC). Anything that fails is ignored: the app then shows no BPM.
 */
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import type { Track } from '../engine/types';
import { readJSON, setJSON } from './storage';

const STORAGE_KEY = 'spotifyparty.bpm.v1';
const BATCH = 20;
const TIMEOUT_MS = 6000;
/** After a failed request, wait this long before asking again. */
const BACKOFF_MS = 5 * 60_000;
/** Songs without data are asked again after this long. */
const MISSING_TTL_MS = 14 * 24 * 3600_000;

/** manual: set by the user; never looked up again. */
type Entry = {
  bpm: number | null;
  at: number;
  manual?: boolean;
  confirmed?: boolean;
};

const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
const pending = new Map<string, Track>();
const inFlight = new Set<string>();
let loaded = false;
/** False when the stored tempos could not be read: then they must not be overwritten either. */
let savable = true;
let loading: Promise<void> | null = null;
let backoffUntil = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function load(): Promise<void> {
  if (!loading) {
    loading = readJSON<Record<string, Entry>>(STORAGE_KEY, {}).then(({ ok, value: obj }) => {
      savable = ok;
      for (const [k, v] of Object.entries(obj)) if (!cache.has(k)) cache.set(k, v);
      loaded = true;
      notify();
    });
  }
  return loading;
}

function notify() {
  for (const l of listeners) l();
}

function scheduleSave() {
  if (saveTimer || !savable) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void setJSON(STORAGE_KEY, Object.fromEntries(cache));
  }, 2000);
}

async function fetchJson(url: string): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

async function fromReccoBeats(tracks: Track[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const url = `https://api.reccobeats.com/v1/audio-features?ids=${tracks.map((t) => t.id).join(',')}`;
  const json = (await fetchJson(url)) as any;
  for (const f of json?.content ?? []) {
    const id = typeof f?.href === 'string' ? f.href.split('/track/')[1]?.split('?')[0] : undefined;
    if (id && typeof f.tempo === 'number' && f.tempo > 0) out.set(id, f.tempo);
  }
  return out;
}

async function fromDeezer(track: Track): Promise<number | null> {
  // Deezer's API does not allow browser requests, so only phones use it.
  if (Platform.OS === 'web' || !track.isrc) return null;
  const json = (await fetchJson(`https://api.deezer.com/track/isrc:${encodeURIComponent(track.isrc)}`)) as any;
  return typeof json?.bpm === 'number' && json.bpm > 0 ? json.bpm : null;
}

/** Looks up the songs on screen, a batch at a time. */
async function flush() {
  timer = null;
  if (Date.now() < backoffUntil) return;
  const batch = [...pending.values()].slice(0, BATCH);
  for (const t of batch) {
    pending.delete(t.id);
    inFlight.add(t.id);
  }
  if (batch.length === 0) return;
  await lookUpBatch(batch, false).finally(() => batch.forEach((t) => inFlight.delete(t.id)));
  if (pending.size > 0) timer = setTimeout(flush, 300);
}

function request(track: Track) {
  if (!track.id || inFlight.has(track.id) || pending.has(track.id)) return;
  if (!needsLookup(track) || Date.now() < backoffUntil) return;
  pending.set(track.id, track);
  if (!timer) timer = setTimeout(flush, 150);
}

/** The song's tempo rounded to whole BPM, or null while unknown. */
export function useBpm(track: Track, enabled: boolean): number | null {
  const [, force] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const l = () => force((n) => n + 1);
    listeners.add(l);
    load().then(() => request(track));
    return () => {
      listeners.delete(l);
    };
  }, [track, enabled]);
  if (!enabled || !loaded) return null;
  const bpm = cache.get(track.id)?.bpm;
  return bpm ? Math.round(bpm) : null;
}

/** Tempo from the cache (call ensureBpm first): number, null if no source knows it, undefined if not looked up. */
export function bpmOf(trackId: string): number | null | undefined {
  const e = cache.get(trackId);
  return e ? e.bpm : undefined;
}

const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Batches are looked up one at a time, so several callers take turns and none waits for all of another's songs. */
let lookups: Promise<unknown> = Promise.resolve();
function takeTurn<T>(fn: () => Promise<T>): Promise<T> {
  const job = lookups.then(fn);
  lookups = job.catch(() => undefined);
  return job;
}

const needsLookup = (t: Track) => {
  const hit = cache.get(t.id);
  return !hit || (hit.bpm === null && Date.now() - hit.at >= MISSING_TTL_MS);
};

/**
 * Looks up one batch; false when the service can't be reached (then nobody asks again for a while).
 * thorough: for a mix, which needs every tempo: tries three times, and goes easy on Deezer.
 */
async function lookUpBatch(tracks: Track[], thorough: boolean): Promise<boolean> {
  if (Date.now() < backoffUntil) return false;
  // Another caller may have looked some of them up meanwhile.
  const batch = tracks.filter(needsLookup);
  if (batch.length === 0) return true;
  let found: Map<string, number> | null = null;
  const attempts = thorough ? 3 : 1;
  for (let attempt = 1; attempt <= attempts && !found; attempt++) {
    try {
      found = await fromReccoBeats(batch);
    } catch {
      if (attempt < attempts) await sleepMs(1500 * attempt);
    }
  }
  if (!found) {
    backoffUntil = Date.now() + BACKOFF_MS;
    return false;
  }
  for (const t of batch) {
    let bpm = found.get(t.id) ?? null;
    if (bpm === null && Platform.OS !== 'web' && t.isrc) {
      bpm = await fromDeezer(t).catch(() => null);
      if (thorough) await sleepMs(120); // stay well inside Deezer's rate limit
    }
    // A tempo the user set while the lookup ran stays.
    if (needsLookup(t)) cache.set(t.id, { bpm, at: Date.now() });
  }
  scheduleSave();
  notify();
  return true;
}

/**
 * Looks up the tempo of every song not yet in the cache, for BPM-filtered mixes. Results are
 * stored on the device, so each song is only asked for once (songs nobody knows: again after
 * two weeks). onProgress gets (done, total). Never throws: songs that could not be looked up
 * stay unknown.
 */
export async function ensureBpm(tracks: Track[], onProgress?: (done: number, total: number) => void): Promise<void> {
  await load();
  const todo = [...new Map(tracks.filter((t) => t.id).map((t) => [t.id, t])).values()].filter(needsLookup);
  if (todo.length === 0 || Date.now() < backoffUntil) return;
  onProgress?.(0, todo.length);
  for (let i = 0; i < todo.length; i += BATCH) {
    if (!(await takeTurn(() => lookUpBatch(todo.slice(i, i + BATCH), true)))) return;
    onProgress?.(Math.min(i + BATCH, todo.length), todo.length);
  }
}

/** Stores tempos and returns how to take that back; a tempo changed again since stays. */
function store(entries: Map<string, Entry>): () => void {
  const before = new Map([...entries.keys()].map((id) => [id, cache.get(id)]));
  const write = (list: Iterable<[string, Entry | undefined]>) => {
    for (const [id, e] of list) {
      if (e) cache.set(id, e);
      else cache.delete(id);
    }
    scheduleSave();
    notify();
  };
  if (entries.size) write(entries);
  return () => write([...before].filter(([id]) => cache.get(id) === entries.get(id)));
}

/**
 * Corrects a song's tempo by hand (e.g. when a source reports double or half the real BPM).
 * Stored on the device and never overwritten by a lookup. null removes the correction.
 * Returns the undo.
 */
export async function setBpm(trackId: string, bpm: number | null): Promise<() => void> {
  await load();
  if (bpm !== null) return store(new Map([[trackId, { bpm: Math.round(bpm), at: Date.now(), manual: true }]]));
  const old = cache.get(trackId);
  cache.delete(trackId);
  scheduleSave();
  notify();
  return () => void (old && !cache.has(trackId) && store(new Map([[trackId, old]])));
}

/**
 * Confirms the tempo an online source gave for a song: kept like a value set by hand (never
 * replaced by a lookup) and marked as confirmed. Returns the undo.
 */
export async function confirmBpm(trackId: string): Promise<() => void> {
  await load();
  const e = cache.get(trackId);
  return store(new Map(e?.bpm == null ? [] : [[trackId, { ...e, manual: true, confirmed: true, at: Date.now() }]]));
}

/**
 * A duplicate of the song was removed: the copy that stays takes over its tempo, unless the user
 * already set one for it. Returns the undo.
 */
export async function takeOverBpm(fromIds: string[], toId: string): Promise<() => void> {
  await load();
  const own = cache.get(toId);
  if (own?.manual) return () => undefined;
  const from = fromIds.map((id) => cache.get(id)).filter((e): e is Entry => e?.bpm != null);
  const best = from.find((e) => e.manual) ?? (own?.bpm == null ? from[0] : undefined);
  return store(new Map(best ? [[toId, { ...best }]] : []));
}

/** The tempo came from an online source and was confirmed by the user. */
export function isConfirmedBpm(trackId: string): boolean {
  return !!cache.get(trackId)?.confirmed;
}

/** A tempo the user set, tapped or confirmed, as written to an export file. */
export type SharedBpm = { bpm: number; confirmed?: boolean };

/**
 * A known tempo as written to a setup export. online: found online, not set or confirmed by the user;
 * at: when the user set or confirmed it (missing in files from before 0.88).
 */
export type StoredBpm = { bpm: number; confirmed?: boolean; online?: boolean; at?: number };

/** Every known tempo (set, tapped, confirmed or found online), by Spotify track id. */
export async function exportAllBpm(): Promise<Record<string, StoredBpm>> {
  await load();
  const out: Record<string, StoredBpm> = {};
  for (const [id, e] of cache) {
    if (e.bpm == null) continue;
    out[id] = e.manual
      ? { bpm: e.bpm, ...(e.confirmed ? { confirmed: true } : {}), at: e.at }
      : { bpm: e.bpm, online: true };
  }
  return out;
}

export type BpmImport = { added: number; kept: number; undo: () => void };

/**
 * Adds the tempos of a setup export. Tempos set, tapped or confirmed in the file are added like
 * a friend's (see importManualBpm); tempos found online only fill songs without any tempo here.
 */
export async function importAllBpm(entries: Record<string, StoredBpm>): Promise<BpmImport> {
  const manual: Record<string, SharedBpm & { at?: number }> = {};
  const online = new Map<string, Entry>();
  let kept = 0;
  await load();
  for (const [id, v] of Object.entries(entries)) {
    if (!v.online) {
      manual[id] = v;
      continue;
    }
    if (cache.get(id)?.bpm != null) {
      kept++;
      continue;
    }
    online.set(id, { bpm: Math.round(v.bpm), at: Date.now() });
  }
  const undo = store(online);
  const r = await importManualBpm(manual);
  return {
    added: online.size + r.added,
    kept: kept + r.kept,
    undo: () => {
      undo();
      r.undo();
    },
  };
}

/** The tempos the user set, tapped or confirmed (not plain online lookups), by Spotify track id. */
export async function exportManualBpm(): Promise<Record<string, SharedBpm>> {
  await load();
  const out: Record<string, SharedBpm> = {};
  for (const [id, e] of cache) {
    if (e.manual && e.bpm != null) out[id] = e.confirmed ? { bpm: e.bpm, confirmed: true } : { bpm: e.bpm };
  }
  return out;
}

/**
 * Adds tempos from an export file to the ones on this device. Tempos the user already set,
 * tapped or confirmed here are kept; songs with no tempo or only an online one take the file's
 * value. Returns how many were added and how many were kept.
 */
export async function importManualBpm(entries: Record<string, SharedBpm & { at?: number }>): Promise<BpmImport> {
  await load();
  const added = new Map<string, Entry>();
  let kept = 0;
  for (const [id, v] of Object.entries(entries)) {
    if (!id || typeof v?.bpm !== 'number' || !(v.bpm >= 20 && v.bpm <= 400)) continue;
    if (cache.get(id)?.manual) {
      kept++;
      continue;
    }
    added.set(id, {
      bpm: Math.round(v.bpm),
      // Never later than now, so that a phone with a wrong date can't put a song on top for good.
      at: Math.min(v.at ?? Date.now(), Date.now()),
      manual: true,
      ...(v.confirmed ? { confirmed: true } : {}),
    });
  }
  return { added: added.size, kept, undo: store(added) };
}

/** Waits until the tempos stored on this device are loaded. */
export function loadStoredBpm(): Promise<void> {
  return load();
}

/** When the user last set, tapped or confirmed this song's tempo (ms), or null if never. */
export function manualBpmAt(trackId: string): number | null {
  const e = cache.get(trackId);
  return e?.manual ? e.at : null;
}

export function isManualBpm(trackId: string): boolean {
  return !!cache.get(trackId)?.manual;
}

/** Re-renders when any tempo changes; the number changes with it (for useMemo). */
export function useBpmChanges(): number {
  const [n, count] = useState(0);
  useEffect(() => {
    const l = () => count((x) => x + 1);
    listeners.add(l);
    void load().then(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return n;
}

/** Re-renders when any tempo changes; returns the raw value for one song (see bpmOf). */
export function useBpmValue(trackId: string | undefined): number | null | undefined {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    void load().then(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return trackId ? bpmOf(trackId) : undefined;
}
