import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  chosen,
  comparePlaylists,
  decide,
  endRound,
  look,
  pairId,
  restoreRound,
  setPutBack,
  setSending,
  songsToAdd,
  startRound,
  type Comparison,
  type Decided,
  type NewSongsState,
  type Options,
  type PlaylistRow,
  type Round,
  type View,
} from '../engine/newSongs';
import type { Track } from '../engine/types';
import { isSpotifyMade, SpotifyError, type PlaylistInfo } from '../lib/spotify';
import { KEYS } from '../lib/storage';
import { useAuth } from './auth';
import { useData, usePersisted } from './data';
import { dismissUndo, offerUndo } from './undo';

/** The playlists chosen last. The source may be somebody else's, so all of it is kept. */
interface Last {
  source: PlaylistInfo | null;
  targetId: string | null;
}

/** What the last "End & add" did. */
export interface RoundResult {
  target: PlaylistInfo;
  added: Track[];
  /** Chosen, but somebody had added them to the target meanwhile. */
  already: number;
  skipped: number;
  /** Songs of the round not listened to. */
  left: number;
  options: Options;
}

interface NewSongsValue {
  source: PlaylistInfo | null;
  target: PlaylistInfo | null;
  setSource: (p: PlaylistInfo) => void;
  setTarget: (p: PlaylistInfo) => void;
  /** Playlists that songs can be added to. */
  canAddTo: (p: PlaylistInfo) => boolean;
  /** Reads the two playlists, unless that was done just now. */
  read: (fresh?: boolean) => void;
  reading: boolean;
  error: string | null;
  /** Both playlists are read: what is new. */
  found: { comparison: Comparison; view: View } | null;
  /** Check a song although the target has it, or not after all. */
  putBack: (songId: string, on: boolean) => void;

  start: (options: Options) => void;
  round: (Round & { index: number }) | null;
  /** What was chosen in this round, by its songs, and the songs that will be added. */
  open: Decided[];
  waiting: number;
  choose: (what: Decided['what']) => void;
  back: () => void;
  /** The listening screen closes. All choices are kept. */
  leave: () => void;
  /** Adds the chosen songs to the target. Fails without losing a choice. */
  end: () => Promise<void>;
  ending: boolean;
  result: RoundResult | null;
}

const Context = createContext<NewSongsValue | null>(null);
const noop = () => undefined;
/** Playlists read this long ago are read again when the screen opens. */
const FRESH_MS = 60_000;

const NOT_READABLE =
  "Spotify doesn't let the app read the songs of this playlist. It may be private or deleted. Choose another one.";
const SPOTIFY_MADE =
  "This playlist was made by Spotify itself. Spotify doesn't let apps read the songs of those. Choose another one.";

export function NewSongsProvider({ children }: { children: React.ReactNode }) {
  const { client } = useAuth();
  const data = useData();
  const { newSongs: state, updateNewSongs: update } = data;
  const [last, setLast] = usePersisted<Last>(KEYS.newSongsLast, { source: null, targetId: null }, noop);
  const [rows, setRows] = useState<Record<string, { list: PlaylistRow[]; at: number }>>({});
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState<(Round & { index: number }) | null>(null);
  const [ending, setEnding] = useState(false);
  const [result, setResult] = useState<RoundResult | null>(null);
  const undoId = useRef<number | null>(null);
  const seq = useRef(0);
  const busy = useRef(false);

  const known = (id: string | null | undefined) => data.playlists.find((p) => p.id === id);
  const source = known(last.source?.id) ?? last.source;
  const canAddTo = (p: PlaylistInfo) => data.isMine(p) && data.canReadSongs(p.id) !== false;
  const target = known(last.targetId) ?? null;
  const sourceId = source?.id;
  const targetId = target?.id;

  const read = async (fresh = false) => {
    const id = ++seq.current;
    setError(null);
    setReading(false);
    if (!source || !target) return;
    if (isSpotifyMade(source)) return setError(SPOTIFY_MADE);
    const todo = [source, target].filter((p) => fresh || !(Date.now() - (rows[p.id]?.at ?? 0) < FRESH_MS));
    if (!todo.length) return;
    setReading(true);
    try {
      const lists = await Promise.all(todo.map((p) => client.playlistRows(p.id)));
      if (id !== seq.current) return;
      const at = Date.now();
      setRows((prev) => ({
        // Only the two in use are kept.
        ...Object.fromEntries(Object.entries(prev).filter(([k]) => k === source.id || k === target.id)),
        ...Object.fromEntries(todo.map((p, i) => [p.id, { list: lists[i], at }])),
      }));
    } catch (e) {
      if (id !== seq.current) return;
      const refused = e instanceof SpotifyError && (e.status === 403 || e.status === 404);
      setError(refused ? NOT_READABLE : e instanceof Error ? e.message : String(e));
    } finally {
      if (id === seq.current) setReading(false);
    }
  };

  // Another playlist was chosen on the start screen.
  const wantsRead = useRef(false);
  useEffect(() => {
    if (wantsRead.current) void read();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, targetId]);

  const a = sourceId ? rows[sourceId]?.list : undefined;
  const b = targetId ? rows[targetId]?.list : undefined;
  const comparison = useMemo(() => (a && b ? comparePlaylists(a, b) : null), [a, b]);
  const found = useMemo(
    () =>
      comparison && sourceId && targetId ? { comparison, view: look(comparison, state, sourceId, targetId) } : null,
    [comparison, state, sourceId, targetId],
  );
  const id = sourceId && targetId ? pairId(sourceId, targetId) : '';
  const pair = state.pairs[id];

  const end = async () => {
    if (busy.current || !source || !target || !found) return;
    busy.current = true;
    setEnding(true);
    // An older change is not offered for undo any more while this one runs.
    dismissUndo();
    const picked = chosen(pair);
    const skipped = pair?.open.filter((d) => d.what === 'skip').length ?? 0;
    const left = round
      ? round.songs.length - (pair?.open.length ?? 0)
      : found.view.fresh.length + found.view.skippedAfter.length;
    let added: Track[] = [];
    let had: Record<string, number> = {};
    let rest: PlaylistRow[] = [];
    try {
      if (pair && (picked.length || pair.sending)) {
        // Read now: the target may have changed since.
        const now = await client.playlistRows(target.id);
        added = songsToAdd(pair, now);
        had = setSending(state, id, added, now).pairs[id].sending!.had;
        update((prev) => setSending(prev, id, added, now));
        // Songs that arrived with an attempt that failed, but were decided differently since.
        const gone = pair.sending?.ids.filter((x) => !added.some((t) => t.id === x)) ?? [];
        if (gone.length) await client.takeOut(target.id, gone, pair.sending!.had);
        const ids = added.map((t) => t.id);
        await client.addSongs(
          target.id,
          ids,
          had,
          now.map((r) => r.track.id),
        );
        rest = now.filter(({ track: { id: x } }) => (!gone.includes(x) && !ids.includes(x)) || had[x]);
        const list = [...rest, ...added.map((track) => ({ track, playable: true }))];
        setRows((prev) => ({ ...prev, [target.id]: { list, at: Date.now() } }));
        data.songsRemoved(target.id, -added.length);
      }
      const done: { before?: NewSongsState; after?: NewSongsState } = {};
      const at = Date.now();
      update((prev) => {
        done.before = prev;
        return (done.after = endRound(prev, source.id, target.id, left === 0, at));
      });
      setResult({
        target,
        added,
        already: picked.length - added.length,
        skipped,
        left,
        options: { goOn: true, skipped: !!round?.options.skipped },
      });
      setRound(null);
      const n = added.length;
      if (n)
        undoId.current = offerUndo(n === 1 ? 'Added 1 song' : `Added ${n} songs`, async () => {
          await client.takeOut(
            target.id,
            added.map((t) => t.id),
            had,
          );
          setRows((prev) => ({ ...prev, [target.id]: { list: rest, at: 0 } }));
          data.songsRemoved(target.id, n);
          // The choices are back as they were, not added yet.
          update((now) => restoreRound(now, done.before!, done.after!, id));
          setResult(null);
        });
    } catch (e) {
      // Some may have arrived.
      data.songsRemoved(target.id, 0);
      throw e;
    } finally {
      busy.current = false;
      setEnding(false);
    }
  };

  const value: NewSongsValue = {
    source,
    target: target && canAddTo(target) ? target : null,
    setSource: (p) => setLast((prev) => ({ ...prev, source: p })),
    setTarget: (p) => setLast((prev) => ({ ...prev, targetId: p.id })),
    canAddTo,
    read: (fresh) => {
      wantsRead.current = true;
      void read(fresh);
    },
    reading,
    error,
    found: error ? null : found,
    putBack: (songId, on) => {
      if (sourceId && targetId) update((prev) => setPutBack(prev, sourceId, targetId, songId, on));
    },
    start: (options) => {
      if (!found || !sourceId || !targetId) return;
      // Undo would bring back choices that this round starts without.
      dismissUndo(undoId.current);
      const now = Date.now();
      const next = startRound(state, found.comparison, sourceId, targetId, options, now);
      update((prev) => startRound(prev, found.comparison, sourceId, targetId, options, now).state);
      setResult(null);
      setRound({ ...next.round, index: next.state.pairs[id].open.length });
    },
    round,
    open: pair?.open ?? [],
    waiting: chosen(pair).length,
    choose: (what) => {
      if (!round || !found || ending || round.index >= round.songs.length) return;
      const now = Date.now();
      update((prev) => decide(prev, found.comparison, round, round.index, what, now));
      setRound({ ...round, index: round.index + 1 });
    },
    back: () => {
      if (round && !ending && round.index > 0) setRound({ ...round, index: round.index - 1 });
    },
    leave: () => setRound(null),
    end,
    ending,
    result,
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useNewSongs(): NewSongsValue {
  const v = useContext(Context);
  if (!v) throw new Error('useNewSongs outside NewSongsProvider');
  return v;
}
