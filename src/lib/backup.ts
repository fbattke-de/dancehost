import { readChecks } from '../engine/checks';
import { parseDuplicateChoices, type DuplicateChoices } from '../engine/duplicates';
import { parseNewSongs, type NewSongsState } from '../engine/newSongs';
import type { Blend, PartyItem, PartyState, Ruleset, Structure } from '../engine/types';
import type { SharedBpm, StoredBpm } from './bpm';
import type { LastChosen, PlaylistInfo } from './spotify';

/** Everything the app's setup consists of, as stored in an export file. */
export interface Backup {
  app: 'spotifyparty';
  version: 1;
  exportedAt: string;
  settings: Record<string, unknown>;
  rulesets: Ruleset[];
  structures: Structure[];
  /** Missing in files from before blends existed. */
  blends?: Blend[];
  /** Playlist tags of versions up to 0.8 (no longer used; kept so old files still read). */
  tags: Record<string, string[]>;
  /** Tags per song (by song identity). Missing in files from before 0.81. */
  songTags?: Record<string, string[]>;
  tagCatalog: string[];
  clientId?: string | null;
  /** All parties and plans on the device. Missing in files from before 0.8. */
  parties?: PartyState[];
  /** All known song tempos, by Spotify track id. Missing in files from before 0.8. */
  tempos?: Record<string, StoredBpm>;
  /** Find new songs: songs skipped and unfinished rounds. Missing in files from before 0.87. */
  newSongs?: NewSongsState;
  /** Find new songs: the playlists chosen last. Missing in files from before 0.88. */
  newSongsLast?: LastChosen;
  /** Duplicate songs: answers and playlists left out. Missing in files from before 0.88. */
  duplicates?: DuplicateChoices;
}

/** Merges parties from a file into the ones on the device (see mergeParties). */
export interface PartyMerge {
  parties: PartyState[];
  added: number;
  updated: number;
}

/**
 * Parties from a file are added to the ones on the device. A party that is on both keeps the
 * newer version; the parties open or playing right now (keep) are never replaced.
 */
export function mergeParties(mine: PartyState[], theirs: PartyState[], keep: (string | null)[]): PartyMerge {
  const byId = new Map(mine.map((p) => [p.id, p]));
  let added = 0;
  let updated = 0;
  for (const p of theirs) {
    const have = byId.get(p.id);
    if (!have) {
      byId.set(p.id, p);
      added++;
    } else if (!keep.includes(p.id) && (p.updatedAt ?? p.createdAt) > (have.updatedAt ?? have.createdAt)) {
      byId.set(p.id, p);
      updated++;
    }
  }
  const parties = [...byId.values()].sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt));
  return { parties, added, updated };
}

function parseLastChosen(v: unknown): LastChosen | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const { source, targetId, fromStart } = v as {
    source?: Partial<PlaylistInfo> | null;
    targetId?: unknown;
    fromStart?: unknown;
  };
  const isText = (x: unknown): x is string => typeof x === 'string';
  const ok = !!source && [source.id, source.name, source.ownerId, source.ownerName].every(isText);
  return {
    source: ok
      ? ({ ...source, trackCount: Number.isFinite(source.trackCount) ? source.trackCount : 0 } as PlaylistInfo)
      : null,
    targetId: isText(targetId) && targetId ? targetId : null,
    ...(typeof fromStart === 'boolean' ? { fromStart } : {}),
  };
}

export function backupFileName(date = new Date()): string {
  const d = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return `dancehost-setup-${d}.json`;
}

/** Reads an export file. Throws an Error with a readable message when the file doesn't fit. */
export function parseBackup(text: string): Backup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  const b = data as Partial<Backup>;
  if (!b || typeof b !== 'object' || b.app !== 'spotifyparty') throw new Error('This is not a DanceHost export file.');
  if ((data as { kind?: string }).kind === 'tempos')
    throw new Error('This is a song tempo file. Load it with Song tempos › Import tempos.');
  if (b.version !== 1) throw new Error(`Unknown export version ${String(b.version)}.`);
  const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const isText = (v: unknown): v is string => typeof v === 'string';
  const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const named = (x: { id: string; name: string } | null) => !!x && isText(x.id) && isText(x.name);
  const rulesets = arr<Ruleset>(b.rulesets)
    .filter((r) => named(r) && Array.isArray(r.entries))
    .map((r) => ({ ...r, entries: r.entries.filter((e) => e && isText(e.playlistId) && isNumber(e.percent)) }));
  const structures = arr<Structure>(b.structures).filter(
    (s) => named(s) && Array.isArray(s.steps) && s.steps.every((x) => !!x && typeof x === 'object'),
  );
  const blends = arr<Blend>(b.blends).filter(
    (x) => named(x) && Array.isArray(x.keys) && x.keys.every((k) => !!k && !!k.target && isText(k.target.id)),
  );
  const tags: Record<string, string[]> = {};
  if (b.tags && typeof b.tags === 'object') {
    for (const [k, v] of Object.entries(b.tags)) if (Array.isArray(v)) tags[k] = v.filter((t) => typeof t === 'string');
  }
  let songTags: Record<string, string[]> | undefined;
  if (b.songTags && typeof b.songTags === 'object') {
    songTags = {};
    for (const [k, v] of Object.entries(b.songTags))
      if (Array.isArray(v)) {
        const list = v.filter((t): t is string => typeof t === 'string' && !!t);
        if (list.length) songTags[k] = list;
      }
  }
  const parties = arr<PartyState>(b.parties).filter(
    (p) =>
      p &&
      typeof p.id === 'string' &&
      typeof p.name === 'string' &&
      typeof p.createdAt === 'number' &&
      Array.isArray(p.manual) &&
      Array.isArray(p.auto),
  );
  // A damaged song would break the party's screen at every start: leave it out.
  const items = (list: PartyItem[]) =>
    list
      .filter(
        (i) =>
          i &&
          isText(i.key) &&
          i.track &&
          isText(i.track.uri) &&
          isText(i.track.name) &&
          Array.isArray(i.track.artists) &&
          i.track.artists.every(isText) &&
          isNumber(i.track.durationMs),
      )
      .map((i) => (isNumber(i.playedMs) ? i : { ...i, playedMs: 0 }));
  const cleanParties = parties.map((p) => {
    const manual = items(p.manual);
    return {
      ...p,
      manual,
      auto: items(p.auto),
      currentKey: manual.some((i) => i.key === p.currentKey) ? p.currentKey : null,
      nextPatternIndex: isNumber(p.nextPatternIndex) ? p.nextPatternIndex : 0,
      excludedSongKeys: arr<string>(p.excludedSongKeys).filter(isText),
      source: p.source && isText(p.source.id) && isText(p.source.kind) ? p.source : null,
      recent: p.recent && isNumber(p.recent.days) && isNumber(p.recent.percent) ? p.recent : null,
      avoid: Array.isArray(p.avoid) ? p.avoid.filter(isText) : null,
      checks: p.checks ? readChecks(p.checks) : null,
    };
  });
  const st: Record<string, unknown> = b.settings && typeof b.settings === 'object' ? { ...b.settings } : {};
  for (const k of ['lookahead', 'artistSpacing'] as const)
    if (k in st && !(isNumber(st[k]) && (st[k] as number) >= 0 && (st[k] as number) <= 200)) delete st[k];
  if ('planChecks' in st) st.planChecks = readChecks(st.planChecks);
  if ('nameTemplate' in st && !isText(st.nameTemplate)) delete st.nameTemplate;
  const tempos: Record<string, StoredBpm> = {};
  if (b.tempos && typeof b.tempos === 'object') {
    for (const [k, v] of Object.entries(b.tempos)) {
      if (!v || typeof v !== 'object' || typeof v.bpm !== 'number' || !(v.bpm >= 20 && v.bpm <= 400)) continue;
      tempos[k] = {
        bpm: v.bpm,
        ...(v.confirmed ? { confirmed: true } : {}),
        ...(v.online ? { online: true } : {}),
        ...(isNumber(v.at) && v.at > 0 ? { at: v.at } : {}),
      };
    }
  }
  return {
    app: 'spotifyparty',
    version: 1,
    exportedAt: typeof b.exportedAt === 'string' ? b.exportedAt : '',
    settings: st,
    rulesets,
    structures,
    blends,
    tags,
    tagCatalog: arr<string>(b.tagCatalog).filter((t) => typeof t === 'string'),
    clientId: typeof b.clientId === 'string' ? b.clientId : null,
    songTags,
    parties: cleanParties,
    tempos,
    newSongs: parseNewSongs(b.newSongs),
    newSongsLast: parseLastChosen(b.newSongsLast),
    duplicates: parseDuplicateChoices(b.duplicates),
  };
}

/** A file of song tempos the user set, tapped or confirmed, to share with a friend. */
export interface TempoFile {
  app: 'spotifyparty';
  kind: 'tempos';
  version: 1;
  exportedAt: string;
  bpm: Record<string, SharedBpm>;
}

export function tempoFileName(date = new Date()): string {
  const d = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return `dancehost-tempos-${d}.json`;
}

export function makeTempoFile(bpm: Record<string, SharedBpm>): TempoFile {
  return { app: 'spotifyparty', kind: 'tempos', version: 1, exportedAt: new Date().toISOString(), bpm };
}

/** Reads a tempo file. Throws an Error with a readable message when the file doesn't fit. */
export function parseTempoFile(text: string): Record<string, SharedBpm> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  const b = data as Partial<TempoFile>;
  if (!b || typeof b !== 'object' || b.app !== 'spotifyparty') throw new Error('This is not a DanceHost file.');
  if (b.kind !== 'tempos')
    throw new Error('This is a setup file, not a song tempo file. Load it with Backup › Import setup.');
  const out: Record<string, SharedBpm> = {};
  for (const [k, v] of Object.entries(b.bpm ?? {})) {
    if (v && typeof v === 'object' && typeof (v as SharedBpm).bpm === 'number')
      out[k] = (v as SharedBpm).confirmed
        ? { bpm: (v as SharedBpm).bpm, confirmed: true }
        : { bpm: (v as SharedBpm).bpm };
  }
  return out;
}
