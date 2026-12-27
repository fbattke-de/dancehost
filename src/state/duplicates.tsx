import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  findDuplicates,
  withAnswer,
  withoutCopies,
  type Answers,
  type Duplicates,
  type SongList,
  type Version,
} from '../engine/duplicates';
import { takeOverBpm } from '../lib/bpm';
import { SpotifyError, type PlaylistInfo } from '../lib/spotify';
import { KEYS } from '../lib/storage';
import { useAuth } from './auth';
import { useData, usePersisted } from './data';
import { restoreKeys } from '../engine/restore';
import { dismissUndo, offerUndo } from './undo';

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
}

const Context = createContext<DuplicatesValue | null>(null);
const noop = () => undefined;

export function DuplicatesProvider({ children }: { children: React.ReactNode }) {
  const { client } = useAuth();
  const data = useData();
  const [answers, setAnswers] = usePersisted<Answers>(KEYS.dupAnswers, {}, noop);
  const [skipped, setSkip] = usePersisted<string[]>(KEYS.dupSkip, [], noop);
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
    for (const i of found.inside) perPlaylist[i.playlistId] = (perPlaylist[i.playlistId] ?? 0) + 1;
    const { inside, across, unsure } = found;
    setSummary(() => ({
      userId,
      inside: inside.length,
      across: across.length,
      unsure: unsure.length,
      perPlaylist,
    }));
  }, [found, userId, setSummary]);

  const answer = useCallback(
    (a: Version[], b: Version[], is: 'same' | 'different') => {
      let before: Answers = {};
      let after: Answers = {};
      setAnswers((prev) => {
        before = prev;
        return (after = withAnswer(prev, a, b, is));
      });
      offerUndo(`“${a[0].track.name}”: ${is === 'same' ? 'same song' : 'different songs'}`, () =>
        setAnswers((now) => restoreKeys(now, before, after)),
      );
    },
    [setAnswers],
  );

  const remove = async (playlistId: string, versions: Version[], keep?: Version) => {
    const ids = versions.map((v) => v.track.id);
    // An older removal is not offered any more while this one runs.
    dismissUndo();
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
    offerUndo(`Removed from “${data.playlistName(playlistId)}”`, async () => {
      // Nothing else goes back if Spotify doesn't take the songs.
      await client.restoreCopies(removed);
      for (const undo of undos) undo();
      data.songsRemoved(playlistId, -count);
      setScan((s) => s && { ...s, lists: s.lists.map((l) => (l.id === playlistId && inScan ? inScan : l)) });
    });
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
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useDuplicates(): DuplicatesValue {
  const v = useContext(Context);
  if (!v) throw new Error('useDuplicates outside DuplicatesProvider');
  return v;
}
