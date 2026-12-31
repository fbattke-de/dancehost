import type { Backup } from '../lib/backup';
import { clientId, isCustomClientId } from '../lib/auth';
import { Platform } from 'react-native';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { renameTagInExpr } from '../engine/filterExpr';
import { mergeDuplicateChoices, type Answers } from '../engine/duplicates';
import { mergeNewSongs, NO_NEW_SONGS, type NewSongsState } from '../engine/newSongs';
import { renameTag, tagsOf as tagsOfSong, withTag, type SongTags } from '../engine/songTags';
import type { Blend, Ruleset, Structure, Track } from '../engine/types';
import { isSpotifyMade, SpotifyError, type LastChosen, type PlaylistInfo } from '../lib/spotify';
import { forgetPool, readPool, savePool } from '../lib/poolStore';
import { KEYS, readJSON, setJSON } from '../lib/storage';
import { restoreItems, restoreKeys, restoreSongTags, restoreWords } from '../engine/restore';
import { useAuth } from './auth';
import { offerUndo } from './undo';

export interface Settings {
  backupPlaylistId: string | null;
  backupPlaylistName: string | null;
  /** How many songs to keep planned after the current one. */
  lookahead: number;
  /** Queue the next song in Spotify shortly before the current one ends. */
  prefetchNext: boolean;
  /** Auto songs by the same artist are at least this many songs apart (1: off). */
  artistSpacing: number;
  /** Look up and show song tempo from free online sources. */
  showBpm?: boolean;
  /** Name for playlists saved to Spotify; {date}, {isodate} and {name} are filled in. */
  nameTemplate?: string;
  /** Rules tab: which list is shown. */
  rulesTab?: 'mixes' | 'structures' | 'blends';
  /** Party list: 'detailed' adds a line under auto songs (mix › playlist · filters · song tags). */
  songDetails?: 'compact' | 'detailed';
  /** What the detailed line shows (all on unless switched off). */
  detailPlaylist?: boolean;
  detailBpmFilter?: boolean;
  detailTags?: boolean;
  /** Keep the screen on while a party plays (not set: see SCREEN_ON_DEFAULT). */
  keepScreenOn?: boolean;
}

export const DEFAULT_TAGS = [
  'slow',
  'medium',
  'fast',
  'easy',
  'hard',
  'beginner',
  'advanced',
  'blue',
  'red',
  'yellow',
  'regular',
  'blues',
];

const DEFAULT_SETTINGS: Settings = {
  backupPlaylistId: null,
  backupPlaylistName: null,
  lookahead: 20,
  prefetchNext: true,
  artistSpacing: 3,
  showBpm: true,
};

export interface DataValue {
  loaded: boolean;
  playlists: PlaylistInfo[];
  playlistsLoading: boolean;
  playlistsError: string | null;
  /** HTTP status of the failed playlist request (403: account not allowed to use this Spotify app). */
  playlistsErrorStatus: number | null;
  refreshPlaylists: () => Promise<void>;
  playlistName: (id: string) => string;
  /**
   * Whether Spotify lets the app read the playlist's songs: true or false once known (from a read
   * attempt, or because Spotify itself made the playlist), undefined while unknown.
   */
  canReadSongs: (id: string) => boolean | undefined;
  /** The user's own playlists and collaborative ones (also while the user isn't known yet). */
  isMine: (p: PlaylistInfo) => boolean;

  /** Tags per song (by song identity). */
  songTags: SongTags;
  /** The tags of a song, in the order of the tag list. */
  tagsOf: (track: Track) => string[];
  /** Adds (on) or removes a tag on songs (adds the tag to the tag list if new). Several songs: with undo. */
  setSongTag: (tracks: Track[], tag: string, on: boolean) => void;
  /** All tags, in the user's order. */
  tagCatalog: string[];
  /** When the newest song was added to each playlist (looked up on demand), ms since 1970. */
  lastAdded: Record<string, number>;
  loadLastAdded: (ids: string[]) => void;
  myUserId: string | null;
  /** Adds a tag to the tag list; returns the tag as stored (trimmed, lower case), or null. */
  addTagToCatalog: (tag: string) => string | null;
  /** Deletes a tag from the list, from all songs and from all mix filters. */
  removeTagFromCatalog: (tag: string) => void;
  /** Renames a tag everywhere (list, songs, mix filters). */
  renameTagInCatalog: (from: string, to: string) => void;

  // Deleting or changing any of these, also the tags above, shows the undo bar.
  rulesets: Ruleset[];
  saveRuleset: (r: Ruleset) => void;
  deleteRuleset: (id: string) => void;
  structures: Structure[];
  saveStructure: (s: Structure) => void;
  deleteStructure: (id: string) => void;
  blends: Blend[];
  saveBlend: (b: Blend) => void;
  deleteBlend: (id: string) => void;

  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;

  /** Find new songs: songs skipped and unfinished rounds. */
  newSongs: NewSongsState;
  updateNewSongs: (updater: (prev: NewSongsState) => NewSongsState) => void;
  /** Find new songs: the playlists chosen last. */
  newSongsLast: LastChosen;
  updateNewSongsLast: (updater: (prev: LastChosen) => LastChosen) => void;

  /** Duplicate songs: the user's answers, and the playlists left out of the check. */
  dupAnswers: Answers;
  updateDupAnswers: (updater: (prev: Answers) => Answers) => void;
  dupSkip: string[];
  updateDupSkip: (updater: (prev: string[]) => string[]) => void;

  /** Everything here that the user made or chose, for an export file (parties and tempos are added by the caller). */
  exportBackup: () => Backup;
  /** Replaces settings, rulesets, structures, blends and song tags with those from an export file, and adds its skipped songs and duplicate answers. Returns its undo. */
  importBackup: (b: Backup) => () => void;

  /**
   * Songs of a playlist, loaded once per app session (again after clearPools or a refresh of the
   * playlists). Without a connection: the songs saved on the phone, if it was ever read.
   */
  getPool: (playlistId: string) => Promise<Track[]>;
  /** Playlists are read again when needed next; without a connection the songs read before are used. */
  clearPools: () => void;
  /** Songs were taken out of a playlist in Spotify (or added: a negative count): read it again when needed next. */
  songsRemoved: (playlistId: string, count: number) => void;
}

/** Renames (or with null, removes) a tag in the tag filters of all mixes. */
function renameInMixes(rulesets: Ruleset[], from: string, to: string | null): Ruleset[] {
  return rulesets.map((r) =>
    r.entries.some((e) => e.tags?.includes(from) || e.expr?.some((t) => t.k === 'tag' && t.tag === from))
      ? {
          ...r,
          entries: r.entries.map((e) => {
            const expr = e.expr ? renameTagInExpr(e.expr, from, to) : undefined;
            if (!e.tags?.includes(from)) return expr ? { ...e, expr } : e;
            const tags = [...new Set(e.tags.flatMap((t) => (t !== from ? [t] : to ? [to] : [])))];
            const next = tags.length ? { ...e, tags } : { ...e, tags: undefined, tagMode: undefined };
            return expr ? { ...next, expr } : next;
          }),
        }
      : r,
  );
}

/** Removes the keyframes that use a deleted mix or structure. */
function dropTarget(blends: Blend[], kind: 'ruleset' | 'structure', id: string): Blend[] {
  return blends.map((b) => ({ ...b, keys: b.keys.filter((k) => !(k.target.kind === kind && k.target.id === id)) }));
}

/** Without a connection, playlists are asked for again after this long. */
const OFFLINE_RETRY_MS = 5 * 60_000;

/**
 * The Android app goes on in the background with the screen off. A web page stops then, and on
 * iOS the direct connection to Spotify only lasts while the app is in front.
 */
export const SCREEN_ON_DEFAULT = Platform.OS !== 'android';

const NOTHING_CHOSEN: LastChosen = { source: null, targetId: null };

export const DataContext = createContext<DataValue | null>(null);

export function usePersisted<T>(
  key: string,
  fallback: T,
  onLoaded: () => void,
): [T, (updater: (prev: T) => T) => void] {
  const [value, setValue] = useState<T>(fallback);
  const loadedRef = useRef(false);
  useEffect(() => {
    void readJSON(key, fallback).then(({ ok, value: v }) => {
      // Not readable right now: work with the fallback, but never save it over what is stored.
      loadedRef.current = ok;
      setValue(v);
      onLoaded();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const update = useCallback(
    (updater: (prev: T) => T) => {
      setValue((prev) => {
        const next = updater(prev);
        if (loadedRef.current) void setJSON(key, next);
        return next;
      });
    },
    [key],
  );
  return [value, update];
}

type Update<T> = (updater: (prev: T) => T) => void;

/** Changes a stored value; returns how to take just this change back (see engine/restore). */
function changeWithUndo<T>(update: Update<T>, change: (prev: T) => T, restore: (now: T, before: T, after: T) => T) {
  let done: { before: T; after: T } | null = null;
  update((prev) => {
    done = { before: prev, after: change(prev) };
    return done.after;
  });
  return () => update((now) => (done ? restore(now, done.before, done.after) : now));
}
const removeItem = <T extends { id: string }>(update: Update<T[]>, id: string) =>
  changeWithUndo(update, (prev) => prev.filter((x) => x.id !== id), restoreItems);
/** Saves a new item, or a new version of one: that can be taken back. */
function saveItem<T extends { id: string; name: string }>(word: string, list: T[], update: Update<T[]>, item: T) {
  const old = list.find((x) => x.id === item.id);
  if (!old) return update((prev) => [...prev, item]);
  if (JSON.stringify(old) === JSON.stringify(item)) return;
  const undo = changeWithUndo(update, (prev) => prev.map((x) => (x.id === item.id ? item : x)), restoreItems);
  offerUndo(old.name === item.name ? `${word} “${item.name}” changed` : `${word} renamed to “${item.name}”`, undo);
}
const restoreSettings = (now: Settings, before: Settings, after: Settings) =>
  restoreKeys<unknown>({ ...now }, { ...before }, { ...after }) as unknown as Settings;
const all = (undos: (() => void)[]) => () => undos.forEach((undo) => undo());

export function DataProvider({ children }: { children: React.ReactNode }) {
  const { client, loggedIn, user } = useAuth();
  const [loadCount, setLoadCount] = useState(0);
  const onLoaded = useCallback(() => setLoadCount((c) => c + 1), []);

  const [songTags, setSongTags] = usePersisted<SongTags>(KEYS.songTags, {}, onLoaded);
  const [tagCatalog, setTagCatalog] = usePersisted<string[]>(KEYS.tagCatalog, DEFAULT_TAGS, onLoaded);
  const [rulesets, setRulesets] = usePersisted<Ruleset[]>(KEYS.rulesets, [], onLoaded);
  const [structures, setStructures] = usePersisted<Structure[]>(KEYS.structures, [], onLoaded);
  const [blends, setBlends] = usePersisted<Blend[]>(KEYS.blends, [], onLoaded);
  const [storedSettings, setSettings] = usePersisted<Settings>(KEYS.settings, DEFAULT_SETTINGS, onLoaded);
  // Settings saved by an older version (or imported) may lack newer keys: fill them with defaults.
  const settings = useMemo(() => ({ ...DEFAULT_SETTINGS, ...storedSettings }), [storedSettings]);
  const [playlists, setPlaylists] = usePersisted<PlaylistInfo[]>(KEYS.playlistCache, [], onLoaded);
  const [newSongs, updateNewSongs] = usePersisted<NewSongsState>(KEYS.newSongs, NO_NEW_SONGS, onLoaded);
  const [newSongsLast, updateNewSongsLast] = usePersisted<LastChosen>(KEYS.newSongsLast, NOTHING_CHOSEN, onLoaded);
  const [dupAnswers, updateDupAnswers] = usePersisted<Answers>(KEYS.dupAnswers, {}, onLoaded);
  const [dupSkip, updateDupSkip] = usePersisted<string[]>(KEYS.dupSkip, [], onLoaded);
  const [playlistsLoading, setPlaylistsLoading] = useState(false);
  const [playlistsError, setPlaylistsError] = useState<string | null>(null);
  const [playlistsErrorStatus, setPlaylistsErrorStatus] = useState<number | null>(null);
  /**
   * The songs of playlists read so far. stale: read again when needed next, but after a failed try
   * (no connection) not before retryAt, so picking songs without internet doesn't wait each time.
   */
  const pools = useRef(new Map<string, { songs: Promise<Track[]>; stale: boolean; at: number; retryAt?: number }>());
  const clearPools = useCallback((olderThanMs = 0) => {
    for (const p of pools.current.values())
      if (Date.now() - p.at >= olderThanMs) {
        p.stale = true;
        p.retryAt = undefined;
      }
  }, []);
  const [readable, setReadable] = useState<Record<string, boolean>>({});
  const [lastAdded, setLastAdded] = useState<Record<string, number>>({});
  const lastAddedFor = useRef<Record<string, number>>({}); // song count when looked up
  const loadLastAdded = useCallback(
    (ids: string[]) => {
      const todo = ids
        .map((id) => playlists.find((p) => p.id === id))
        .filter((p): p is PlaylistInfo => !!p && lastAddedFor.current[p.id] !== p.trackCount);
      if (!todo.length) return;
      for (const p of todo) lastAddedFor.current[p.id] = p.trackCount;
      let i = 0;
      const worker = async () => {
        while (i < todo.length) {
          const p = todo[i++];
          try {
            const at = await client.lastAdded(p.id, p.trackCount);
            setLastAdded((prev) => ({ ...prev, [p.id]: at ? Date.parse(at) : 0 }));
          } catch {
            setLastAdded((prev) => ({ ...prev, [p.id]: 0 }));
          }
        }
      };
      void Promise.all([worker(), worker(), worker(), worker()]);
    },
    [client, playlists],
  );

  const refreshPlaylists = useCallback(async () => {
    setPlaylistsLoading(true);
    setPlaylistsError(null);
    setPlaylistsErrorStatus(null);
    try {
      const list = await client.myPlaylists();
      setPlaylists(() => list);
      clearPools(30_000); // Not those read just now, while the app started.
      setReadable({});
    } catch (e) {
      setPlaylistsError(e instanceof Error ? e.message : String(e));
      setPlaylistsErrorStatus(e instanceof SpotifyError ? e.status : null);
    } finally {
      setPlaylistsLoading(false);
    }
  }, [client, setPlaylists, clearPools]);

  useEffect(() => {
    if (loggedIn) void refreshPlaylists();
  }, [loggedIn, refreshPlaylists]);

  const getPool = useCallback(
    (playlistId: string) => {
      const have = pools.current.get(playlistId);
      if (have && (!have.stale || Date.now() < (have.retryAt ?? 0))) return have.songs;
      const load = client.playlistTracks(playlistId).then(
        (tracks) => {
          setReadable((r) => ({ ...r, [playlistId]: true }));
          void savePool(playlistId, tracks);
          return tracks;
        },
        async (e) => {
          const refused = e instanceof SpotifyError && (e.status === 403 || e.status === 404);
          if (refused) {
            setReadable((r) => ({ ...r, [playlistId]: false }));
            void forgetPool(playlistId);
          }
          // No connection: the songs read before, now or in an earlier session, are better than none.
          const before = refused ? null : ((await have?.songs.catch(() => null)) ?? (await readPool(playlistId)));
          const current = pools.current.get(playlistId);
          if (before) {
            if (current?.songs === load) {
              current.stale = true;
              current.retryAt = Date.now() + OFFLINE_RETRY_MS;
            }
            return before;
          }
          if (current?.songs === load) pools.current.delete(playlistId);
          throw e;
        },
      );
      pools.current.set(playlistId, { songs: load, stale: false, at: Date.now() });
      return load;
    },
    [client],
  );

  /** Renames a tag everywhere, or with null deletes it. Returns its undo. */
  const changeTag = (from: string, to: string | null) =>
    all([
      changeWithUndo(
        setTagCatalog,
        (prev) => [...new Set(prev.flatMap((t) => (t !== from ? [t] : to ? [to] : [])))],
        restoreWords,
      ),
      changeWithUndo(setSongTags, (prev) => renameTag(prev, from, to), restoreSongTags),
      changeWithUndo(setRulesets, (prev) => renameInMixes(prev, from, to), restoreItems),
    ]);

  const value: DataValue = {
    loaded: loadCount >= 11,
    playlists,
    playlistsLoading,
    playlistsError,
    playlistsErrorStatus,
    refreshPlaylists,
    playlistName: (id) =>
      playlists.find((p) => p.id === id)?.name ??
      rulesets.flatMap((r) => r.entries).find((e) => e.playlistId === id)?.playlistName ??
      (settings.backupPlaylistId === id ? settings.backupPlaylistName : null) ??
      'Unknown playlist',
    canReadSongs: (id) => {
      if (id in readable) return readable[id];
      const p = playlists.find((x) => x.id === id);
      return p && isSpotifyMade(p) ? false : undefined;
    },
    isMine: (p) => !p.ownerId || !user?.id || p.ownerId === user.id || !!p.collaborative,

    songTags,
    tagsOf: (track) => tagsOfSong(songTags, track, tagCatalog),
    setSongTag: (tracks, tag, on) => {
      if (on) setTagCatalog((prev) => (prev.includes(tag) ? prev : [...prev, tag]));
      const undo = changeWithUndo(setSongTags, (prev) => withTag(prev, tracks, tag, on), restoreSongTags);
      // For one song, tapping the tag again does the same.
      if (tracks.length > 1) offerUndo(`“${tag}” ${on ? 'added to' : 'removed from'} ${tracks.length} songs`, undo);
    },
    tagCatalog,
    lastAdded,
    loadLastAdded,
    myUserId: user?.id ?? null,
    addTagToCatalog: (tag) => {
      const t = tag.trim().toLowerCase();
      if (!t) return null;
      setTagCatalog((prev) => (prev.includes(t) ? prev : [...prev, t]));
      return t;
    },
    removeTagFromCatalog: (tag) => {
      offerUndo(`Tag “${tag}” deleted`, changeTag(tag, null));
    },
    renameTagInCatalog: (from, to) => {
      const t = to.trim().toLowerCase();
      if (!t || t === from) return;
      const merged = tagCatalog.includes(t);
      offerUndo(`Tag “${from}” ${merged ? 'merged into' : 'renamed to'} “${t}”`, changeTag(from, t));
    },

    rulesets,
    saveRuleset: (r) => saveItem('Mix', rulesets, setRulesets, r),
    deleteRuleset: (id) =>
      offerUndo(
        `Mix “${rulesets.find((r) => r.id === id)?.name}” deleted`,
        all([
          removeItem(setRulesets, id),
          changeWithUndo(
            setStructures,
            (prev) => prev.map((s) => ({ ...s, steps: s.steps.filter((st) => st.rulesetId !== id) })),
            restoreItems,
          ),
          changeWithUndo(setBlends, (prev) => dropTarget(prev, 'ruleset', id), restoreItems),
        ]),
      ),
    structures,
    saveStructure: (s) => saveItem('Structure', structures, setStructures, s),
    deleteStructure: (id) =>
      offerUndo(
        `Structure “${structures.find((s) => s.id === id)?.name}” deleted`,
        all([
          removeItem(setStructures, id),
          changeWithUndo(setBlends, (prev) => dropTarget(prev, 'structure', id), restoreItems),
        ]),
      ),
    blends,
    saveBlend: (b) => saveItem('Blend', blends, setBlends, b),
    deleteBlend: (id) =>
      offerUndo(`Blend “${blends.find((b) => b.id === id)?.name}” deleted`, removeItem(setBlends, id)),

    settings,
    updateSettings: (patch) => {
      const undo = changeWithUndo(setSettings, (prev) => ({ ...prev, ...patch }), restoreSettings);
      if (settings.backupPlaylistId && patch.backupPlaylistId !== undefined)
        if (patch.backupPlaylistId !== settings.backupPlaylistId)
          offerUndo(`Backup playlist ${patch.backupPlaylistId ? 'changed' : 'removed'}`, undo);
    },

    newSongs,
    updateNewSongs,
    newSongsLast,
    updateNewSongsLast,
    dupAnswers,
    updateDupAnswers,
    dupSkip,
    updateDupSkip,

    exportBackup: () => ({
      app: 'spotifyparty',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: { ...settings },
      rulesets,
      structures,
      blends,
      tags: {},
      songTags,
      tagCatalog,
      newSongs,
      newSongsLast,
      duplicates: { answers: dupAnswers, skipped: dupSkip },
      clientId: isCustomClientId() ? clientId() : null,
    }),
    importBackup: (b) => {
      const imported = { ...DEFAULT_SETTINGS, ...(b.settings as Partial<Settings>) };
      const undos = [
        changeWithUndo(setSettings, () => imported, restoreSettings),
        changeWithUndo(setRulesets, () => b.rulesets, restoreItems),
        changeWithUndo(setStructures, () => b.structures, restoreItems),
        changeWithUndo(setBlends, () => b.blends ?? [], restoreItems),
        changeWithUndo(setTagCatalog, () => (b.tagCatalog.length ? b.tagCatalog : DEFAULT_TAGS), restoreWords),
      ];
      // Files from before song tags (0.8 and older) keep the song tags on this device.
      if (b.songTags) undos.push(changeWithUndo(setSongTags, () => b.songTags!, restoreSongTags));
      if (b.newSongs)
        undos.push(
          changeWithUndo(
            updateNewSongs,
            (prev) => mergeNewSongs(prev, b.newSongs!),
            // Used since: what came with the file does no harm.
            (now, before, after) => (now === after ? before : now),
          ),
        );
      if (b.newSongsLast) {
        const { source, targetId, fromStart } = b.newSongsLast;
        undos.push(
          changeWithUndo(
            updateNewSongsLast,
            (prev) => ({
              ...(fromStart === undefined ? {} : { fromStart }),
              ...prev,
              source: prev.source ?? source,
              targetId: prev.targetId ?? targetId,
            }),
            (now, before, after) => (now === after ? before : now),
          ),
        );
      }
      if (b.duplicates) {
        const theirs = b.duplicates;
        undos.push(
          changeWithUndo(
            updateDupAnswers,
            (prev) => mergeDuplicateChoices({ answers: prev, skipped: [] }, theirs).answers,
            restoreKeys,
          ),
          changeWithUndo(
            updateDupSkip,
            (prev) => mergeDuplicateChoices({ answers: {}, skipped: prev }, theirs).skipped,
            restoreWords,
          ),
        );
      }
      return all(undos);
    },

    getPool,
    clearPools: () => clearPools(),
    songsRemoved: (playlistId, count) => {
      const pool = pools.current.get(playlistId);
      if (pool) {
        pool.stale = true;
        pool.retryAt = undefined;
      }
      setPlaylists((prev) =>
        prev.map((p) => (p.id === playlistId ? { ...p, trackCount: Math.max(0, p.trackCount - count) } : p)),
      );
    },
  };

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData(): DataValue {
  const v = useContext(DataContext);
  if (!v) throw new Error('useData outside DataProvider');
  return v;
}
