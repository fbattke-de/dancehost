import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  findDuplicates,
  withAnswer,
  withVersionAnswer,
  withoutCopies,
  type Answers,
  type Duplicates,
  type Recording,
  type SongList,
  type Version,
  type VersionGroup,
} from '../engine/duplicates';
import { takeOverBpm } from '../lib/bpm';
import { SpotifyError, type PlaylistInfo } from '../lib/spotify';
import { KEYS } from '../lib/storage';
import { useAuth } from './auth';
import { useData, usePersisted } from './data';
import { restoreKeys } from '../engine/restore';
import { dismissUndo, offerUndo } from './undo';

/** Versions of a song to take out of a playlist. */
export interface Removal {
  playlistId: string;
  versions: Version[];
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the last check found, for the Playlists tab (also after a restart). */
interface Summary {
  userId: string | null;
  inside: number;
  across: number;
  unsure: number;
  perPlaylist: Record<string, number>;
}

interface DuplicatesValue {
  /** null until the first check since the app started. */
  found: (Duplicates & { at: number; songs: number; playlists: number }) | null;
  progress: { done: number; total: number } | null;
  error: string | null;
  summary: Summary | null;
  /** The playlists that can be checked: the user's own and collaborative ones. */
  candidates: PlaylistInfo[];
  skipped: string[];
  setSkipped: (id: string, skip: boolean) => void;
  /** fresh: read all playlists from Spotify again. */
  check: (fresh: boolean) => Promise<void>;
  answer: (a: Version[], b: Version[], answer: 'same' | 'different') => void;
  /** Takes versions out of a playlist in Spotify; the kept one (stays once) takes over tags and tempo. */
  remove: (playlistId: string, remove: Version[], keep?: Version) => Promise<void>;
  /** Keep all versions of a song and don't show them again; keep false: show them again. */
  keepVersions: (group: VersionGroup, keep: boolean) => void;
  /** These recordings are other songs than the rest of the group. */
  notThisSong: (group: VersionGroup, different: Recording[]) => void;
  /**
   * Takes versions of a song out of playlists and remembers that the kept ones stay. Returns what
   * went wrong if only some playlists could be changed; fails if none could.
   */
  removeVersions: (group: VersionGroup, removals: Removal[], kept: Recording[]) => Promise<string | null>;
}

const Context = createContext<DuplicatesValue | null>(null);
const noop = () => undefined;

export function DuplicatesProvider({ children }: { children: React.ReactNode }) {
  const { client } = useAuth();
  const data = useData();
  const { dupAnswers: answers, updateDupAnswers: setAnswers, dupSkip: skipped, updateDupSkip: setSkip } = data;
  const [summary, setSummary] = usePersisted<Summary | null>(KEYS.dupSummary, null, noop);
  const [scan, setScan] = useState<{ at: number; lists: SongList[] } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  const candidates = data.playlists.filter((p) => data.isMine(p) && data.canReadSongs(p.id) !== false);

  const check = async (fresh: boolean) => {
    if (running.current) return;
    running.current = true;
    setError(null);
    if (fresh) data.clearPools();
    const todo = candidates.filter((p) => !skipped.includes(p.id));
    const lists: (SongList | null)[] = todo.map(() => null);
    const failed: { name: string; message: string }[] = [];
    let next = 0;
    let done = 0;
    setProgress({ done, total: todo.length });
    const worker = async () => {
      while (next < todo.length) {
        const i = next++;
        const p = todo[i];
        try {
          lists[i] = { id: p.id, name: p.name, tracks: await data.getPool(p.id) };
        } catch (e) {
          // Spotify doesn't let the app read it: it can't be checked, and the Playlists tab says so.
          if (!(e instanceof SpotifyError && (e.status === 403 || e.status === 404)))
            failed.push({ name: p.name, message: e instanceof Error ? e.message : String(e) });
        }
        setProgress({ done: ++done, total: todo.length });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    const read = lists.filter((l) => l !== null);
    if (failed.length)
      setError(
        `${failed.length === 1 ? `“${failed[0].name}”` : `${failed.length} playlists`} could not be checked: ${failed[0].message}`,
      );
    // Nothing could be read: keep the last result.
    if (read.length || !failed.length) setScan({ at: Date.now(), lists: read });
    setProgress(null);
    running.current = false;
  };

  const found = useMemo(() => {
    if (!scan) return null;
    const lists = scan.lists.filter((l) => !skipped.includes(l.id));
    return {
      ...findDuplicates(lists, answers),
      at: scan.at,
      songs: lists.reduce((n, l) => n + l.tracks.length, 0),
      playlists: lists.length,
    };
  }, [scan, answers, skipped]);

  const userId = data.myUserId;
  useEffect(() => {
    if (!found) return;
    const perPlaylist: Record<string, number> = {};
    const inside = [...found.inside, ...found.insideVersions.filter((i) => !i.group.kept)];
    const across = [...found.across, ...found.acrossVersions.filter((g) => !g.kept)];
    for (const i of inside) perPlaylist[i.playlistId] = (perPlaylist[i.playlistId] ?? 0) + 1;
    const { unsure } = found;
    setSummary(() => ({
      userId,
      inside: inside.length,
      across: across.length,
      unsure: unsure.length,
      perPlaylist,
    }));
  }, [found, userId, setSummary]);

  /** Changes the answers; returns how to take just this change back. */
  const changeAnswers = (change: (prev: Answers) => Answers) => {
    let before: Answers = {};
    let after: Answers = {};
    setAnswers((prev) => {
      before = prev;
      return (after = change(prev));
    });
    return () => setAnswers((now) => restoreKeys(now, before, after));
  };

  const answer = (a: Version[], b: Version[], is: 'same' | 'different') =>
    void offerUndo(
      `“${a[0].track.name}”: ${is === 'same' ? 'same song' : 'different songs'}`,
      changeAnswers((prev) => withAnswer(prev, a, b, is)),
    );

  const keepVersions = ({ name, recordings }: VersionGroup, keep: boolean) =>
    void offerUndo(
      keep ? `“${name}”: kept all ${recordings.length} versions` : `“${name}” is shown again`,
      changeAnswers((prev) => withVersionAnswer(prev, recordings, recordings, keep ? 'kept' : null)),
    );

  const notThisSong = ({ name, recordings }: VersionGroup, different: Recording[]) =>
    void offerUndo(
      `“${name}”: ${different.length === 1 ? 'one is a different song' : `${different.length} are different songs`}`,
      changeAnswers((prev) => withVersionAnswer(prev, different, recordings, 'different')),
    );

  /** Takes songs out of one playlist; returns how to put them back. */
  const takeOut = async (playlistId: string, versions: Version[], keep?: Version) => {
    const ids = versions.map((v) => v.track.id);
    const removed = await client.removeCopies(playlistId, ids, keep?.track.id);
    const undos: (() => void)[] = [];
    if (keep) {
      const had = data.tagsOf(keep.track);
      const tags = new Set(versions.flatMap((v) => data.tagsOf(v.track)).filter((t) => !had.includes(t)));
      for (const t of tags) data.setSongTag([keep.track], t, true);
      undos.push(await takeOverBpm(ids, keep.track.id), () => {
        for (const t of tags) data.setSongTag([keep.track], t, false);
      });
    }
    const inPlaylist = (v: Version) => v.playlistIds.filter((id) => id === playlistId).length;
    const count = versions.reduce((n, v) => n + inPlaylist(v), 0) + (keep ? inPlaylist(keep) - 1 : 0);
    data.songsRemoved(playlistId, count);
    const inScan = scan?.lists.find((l) => l.id === playlistId);
    setScan((s) => s && { ...s, lists: withoutCopies(s.lists, playlistId, ids, keep?.track.id) });
    return async () => {
      // Nothing else goes back if Spotify doesn't take the songs.
      await client.restoreCopies(removed);
      for (const undo of undos) undo();
      data.songsRemoved(playlistId, -count);
      setScan((s) => s && { ...s, lists: s.lists.map((l) => (l.id === playlistId && inScan ? inScan : l)) });
    };
  };

  const remove = async (playlistId: string, versions: Version[], keep?: Version) => {
    // An older removal is not offered any more while this one runs.
    dismissUndo();
    offerUndo(`Removed from “${data.playlistName(playlistId)}”`, await takeOut(playlistId, versions, keep));
  };

  const removeVersions = async ({ name }: VersionGroup, removals: Removal[], kept: Recording[]) => {
    dismissUndo();
    const done: { playlist: string; undo: () => Promise<void> }[] = [];
    const failed: string[] = [];
    let reason = '';
    for (const { playlistId, versions } of removals) {
      const playlist = `“${data.playlistName(playlistId)}”`;
      try {
        done.push({ playlist, undo: await takeOut(playlistId, versions) });
      } catch (e) {
        failed.push(playlist);
        reason = message(e);
      }
    }
    if (!done.length) throw new Error(reason);
    const where = (names: string[]) => names.join(', ');
    const forget = changeAnswers((prev) => withVersionAnswer(prev, kept, kept, 'kept'));
    offerUndo(
      done.length === 1 ? `Removed from ${done[0].playlist}` : `“${name}”: removed from ${done.length} playlists`,
      async () => {
        const missing: string[] = [];
        let why = '';
        for (const { playlist, undo } of done)
          try {
            await undo();
          } catch (e) {
            missing.push(playlist);
            why = message(e);
          }
        if (missing.length < done.length) forget();
        if (missing.length) throw new Error(`Not put back in ${where(missing)}: ${why}`);
      },
    );
    return failed.length
      ? `Removed from ${where(done.map((d) => d.playlist))}, but not from ${where(failed)}: ${reason}`
      : null;
  };

  const value: DuplicatesValue = {
    found,
    progress,
    error,
    // Another account's result says nothing about this one.
    summary: summary && (!userId || !summary.userId || summary.userId === userId) ? summary : null,
    candidates,
    skipped,
    setSkipped: (id, skip) =>
      setSkip((prev) => (skip ? [...prev.filter((x) => x !== id), id] : prev.filter((x) => x !== id))),
    check,
    answer,
    remove,
    keepVersions,
    notThisSong,
    removeVersions,
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useDuplicates(): DuplicatesValue {
  const v = useContext(Context);
  if (!v) throw new Error('useDuplicates outside DuplicatesProvider');
  return v;
}
