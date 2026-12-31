import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { followLive, followPreview, NOTHING_SEEN, POLL_MS, PREFETCH_MS, seen, type Seen } from '../engine/follow';
import type { GeneratorContext } from '../engine/generator';
import * as P from '../engine/party';
import { numberedName } from '../engine/names';
import type { GeneratorSource, PartyItem, PartyState, RecentPreference, Track } from '../engine/types';
import { restoreItems } from '../engine/restore';
import { mergeParties } from '../lib/backup';
import { describe } from '../lib/errors';
import { startPartyService, stopPartyService } from '../lib/partyService';
import { Player, type PlayerMode } from '../lib/player';
import { PlaylistIncomplete, SpotifyError, type Device, type PlaybackState } from '../lib/spotify';
import { KEYS, setJSON } from '../lib/storage';
import { isNoDevice } from '../lib/wakeSpotify';
import { useAuth } from './auth';
import { buildContext } from './context';
import { SCREEN_ON_DEFAULT, useData } from './data';
import { loadParties, type PartySaver } from './partyStorage';
import { dismissUndo, offerUndo, UNDO_MS } from './undo';

export { UNDO_MS } from './undo';

interface PartyValue {
  /** Several playback checks in a row failed; the app keeps retrying. */
  connectionLost: boolean;
  /** Check playback right now (after a lost connection, or when the app comes back). */
  retryNow: () => void;
  /** Plan-ahead mode: the song being listened to (the plan itself doesn't change). */
  previewKey: string | null;
  /** Plays a song of the plan; at = fraction of the song to start at (0.25 = 25 % in). */
  previewPlay: (key: string, at?: number) => Promise<void>;
  /** Next (d = 1) or previous (d = -1) song of the plan. */
  previewStep: (d: 1 | -1, at?: number) => Promise<void>;
  previewToggle: () => Promise<void>;
  /** Plays any song, starting at positionMs (direct connection on Android/iOS when available). */
  playTrackAt: (uri: string, positionMs: number) => Promise<boolean>;
  /** Moves to a position in the song that plays. False (and `error` set) when that failed. */
  jumpTo: (positionMs: number) => Promise<boolean>;
  previewStop: () => Promise<void>;
  /** 'direct': the Android/iOS app controls the Spotify app on the phone; 'online': through the internet. */
  playerMode: PlayerMode;
  /** Why the direct connection isn't used (Android/iOS app only). */
  directError: string | null;
  retryDirect: () => void;
  /** The party (or plan) shown. Changes to the song list go to this one. */
  party: PartyState;
  /** The party Spotify follows is the one shown. Play, skip and "play now" make the shown one live. */
  isLive: boolean;
  /** Another party that is playing right now while this one is shown. */
  otherPlaying: { id: string; name: string } | null;
  /** All parties stored on the device, newest first. */
  parties: PartyState[];
  openParty: (id: string) => void;
  /** planMs: plan-ahead mode, filled up to this play time (ms); null for a live party. */
  createParty: (
    name: string,
    source: GeneratorSource | null,
    planMs?: number | null,
    recent?: RecentPreference | null,
  ) => Promise<void>;
  /** Plan-ahead mode: changes the play time and refills or trims the auto songs. */
  setPlanMs: (ms: number) => Promise<void>;
  /** Plan with a blend: stretch the blend over the plan's play time (new songs follow). */
  setBlendFit: (fit: boolean) => Promise<void>;
  /** Plan-ahead mode: copies the plan into a new live party and opens it. */
  startPlanAsLive: () => Promise<void>;
  playAgain: (id: string) => Promise<void>;
  reuseSetup: (id: string) => Promise<void>;
  /** A plan copied with its whole list, as a new plan. */
  copyPlan: (id: string) => Promise<void>;
  /** A party as a new plan: its played songs become the plan's list. */
  useAsPlan: (id: string) => Promise<void>;
  deleteParty: (id: string) => void;
  /** Renames a party or plan (the open one or any other). */
  renameParty: (id: string, name: string) => void;
  /** Adds parties from a setup file (a party on both keeps the newer version; the open one is kept). */
  importParties: (list: PartyState[]) => { added: number; updated: number; undo: () => void };
  loaded: boolean;
  busy: boolean;
  /** While auto songs are being picked: playlists loaded so far. */
  loadProgress: { done: number; total: number } | null;
  error: string | null;
  clearError: () => void;
  /** Playlists that could not be read (for example because Spotify itself made them). */
  poolWarnings: string[];
  /** Progress while song tempos are looked up for BPM-filtered mixes. */
  bpmProgress: { done: number; total: number } | null;

  /** Changes where auto songs come from and the preference for recent songs, and picks all upcoming ones again. */
  setSource: (source: GeneratorSource | null, recent?: RecentPreference | null) => Promise<void>;
  refill: () => Promise<void>;
  /** group: songs added together with the same group undo together. */
  addSong: (track: Track, group?: string) => void;
  removeManual: (key: string) => void;
  moveManual: (key: string, delta: number) => void;
  keepAuto: (key: string) => Promise<void>;
  /** Moves an upcoming manual song to a random spot among the auto songs. */
  spreadManual: (key: string) => void;
  /** Spreads all upcoming manual songs evenly among the auto songs. */
  spreadAll: () => void;
  /** Moves all spread songs back to the manual list. */
  bringBack: () => void;
  replaceAuto: (key: string) => Promise<void>;
  /** Puts a song the user chose into an auto slot; the slot stays as it is otherwise. */
  chooseAuto: (key: string, choice: { track: Track; playlistId: string; entryIndex: number }) => Promise<void>;
  /** Puts a manual song among the auto songs, before the song beforeKey (null: at the end). */
  placeManual: (key: string, beforeKey: string | null) => void;
  regenerateFrom: (key: string) => Promise<void>;

  playback: PlaybackState | null;
  devices: Device[];
  deviceId: string | null;
  setDeviceId: (id: string | null) => void;
  loadDevices: () => Promise<void>;
  play: () => Promise<void>;
  pause: () => Promise<void>;
  skip: () => Promise<void>;
  restart: () => Promise<void>;
  /** "End party" mode: stop after n more songs, or null to cancel. */
  setEndAfter: (n: number | null) => void;
  /** True right after "end party" mode stopped the playback. */
  ended: boolean;
  clearEnded: () => void;
  playNow: (key: string) => Promise<void>;
  saveToSpotify: (name: string, isPublic?: boolean) => Promise<{ count: number; url?: string }>;
}

const PartyContext = createContext<PartyValue | null>(null);

/** A check still running after this long counts as hung, and the next one starts anyway. */
const STUCK_POLL_MS = 60_000;
/** While nothing of a party plays, Spotify is only asked this often (saves battery). */
const IDLE_POLL_MS = 10_000;
/** After something the user did, checks stay frequent for this long. */
const BUSY_AFTER_ACTION_MS = 60_000;
/** Other music for this long: the party isn't what plays any more (no service, screen may turn off). */
const UNRELATED_MS = 10 * 60_000;
/** A song that could not be started is tried again after these times. */
const RETRY_PLAY_MS = [2_000, 4_000, 8_000, 15_000, 30_000];
/** Queueing the next song failed: try again after this long, up to so many times per song. */
const RETRY_QUEUE_MS = 10_000;
const QUEUE_TRIES = 3;
/** Spotify's queue shows a newly queued song only after a moment. */
const QUEUE_SHOWS_MS = 1_500;
/** Spotify lists at most this many waiting songs. */
const QUEUE_LIST_MAX = 20;
/** How long starting a song may wait for Spotify's queue; then it starts directly. */
const QUEUE_READ_MS = 1_200;
/** Passing leftover songs starts this much earlier than a plain switch, so the skips arrive before the song ends. */
const SKIP_EARLY_MS = 600;
/** A look at the queue taken just before the end of a song is good for this long. */
const PEEK_MS = 4_000;
/** Two taps on "next" closer than this are one. */
const DOUBLE_TAP_MS = 800;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function PartyProvider({ children }: { children: React.ReactNode }) {
  const { client, loggedIn, clientId } = useAuth();
  // Android/iOS app: control the Spotify app on the phone directly; online (Web API) otherwise or as fallback.
  const [playerMode, setPlayerMode] = useState<{ mode: PlayerMode; error: string | null }>({
    mode: Player.directAvailable() ? 'direct' : 'online',
    error: null,
  });
  const player = useMemo(
    () => new Player(client, clientId, (mode, error) => setPlayerMode({ mode, error })),
    [client, clientId],
  );
  useEffect(() => () => player.disconnect(), [player]);
  const data = useData();
  const [party, setPartyState] = useState<PartyState>(() => P.createParty('Party', null));
  const partyRef = useRef(party);
  const [parties, setPartiesState] = useState<PartyState[]>([]);
  const partiesRef = useRef(parties);
  const setParties = useCallback((list: PartyState[]) => {
    partiesRef.current = list;
    setPartiesState(list);
  }, []);
  /** The party Spotify follows. Looking at another party or plan doesn't change it. */
  const [liveId, setLiveIdState] = useState<string | null>(null);
  const liveIdRef = useRef<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  /** The party whose auto songs are being picked. */
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loadProgress, setLoadProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [poolWarnings, setPoolWarnings] = useState<string[]>([]);
  const [bpmProgress, setBpmProgress] = useState<{ done: number; total: number } | null>(null);
  const [playback, setPlayback] = useState<PlaybackState | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceId, setDeviceIdState] = useState<string | null>(null);
  const deviceRef = useRef<string | null>(null);
  const setDeviceId = useCallback((id: string | null) => {
    deviceRef.current = id;
    setDeviceIdState(id);
  }, []);
  const dataRef = useRef(data);
  dataRef.current = data;
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  /** Changes that should be saved soon (anything but listening time). */
  const saveSoon = useRef(false);
  /** A party by its id (undefined once it was deleted). */
  const find = useCallback(
    (id: string | null): PartyState | undefined =>
      partyRef.current.id === id ? partyRef.current : partiesRef.current.find((p) => p.id === id),
    [],
  );
  /**
   * Stores a new version of a party. quiet: only the listening time changed (every few seconds
   * while music plays); that is saved now and then instead of at once, and keeps the list's order.
   */
  const put = useCallback(
    (next: PartyState, quiet = false) => {
      const stamped = { ...next, updatedAt: Date.now() };
      if (partyRef.current.id === stamped.id) {
        partyRef.current = stamped;
        setPartyState(stamped);
      }
      if (!quiet) saveSoon.current = true;
      const list = partiesRef.current;
      setParties(
        quiet && list.some((p) => p.id === stamped.id)
          ? list.map((p) => (p.id === stamped.id ? stamped : p))
          : [stamped, ...list.filter((p) => p.id !== stamped.id)],
      );
    },
    [setParties],
  );
  /** Changes a party, if it still exists. */
  const update = useCallback(
    (id: string | null, fn: (p: PartyState) => PartyState, quiet = false) => {
      const p = find(id);
      if (!p) return;
      const next = fn(p);
      if (next !== p) put(next, quiet);
    },
    [find, put],
  );
  /** Shows a party. A new one is stored first (see add). */
  const show = useCallback((p: PartyState) => {
    partyRef.current = p;
    setPartyState(p);
  }, []);
  const add = (p: PartyState) => {
    show(p);
    put(p);
  };

  // Load and save the parties so they survive restarts.
  const saver = useRef<PartySaver | null>(null);
  const saveTimer = useRef<{ id: ReturnType<typeof setTimeout>; at: number } | null>(null);
  const saveNow = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current.id);
    saveTimer.current = null;
    void saver.current?.save(partiesRef.current);
  }, []);
  useEffect(() => {
    void loadParties().then(({ parties: list, activeId, liveId: storedLive, saver: s }) => {
      saver.current = s;
      const active = list.find((p) => p.id === activeId) ?? list[0];
      setParties(list);
      if (active) show(active);
      const live =
        list.find((p) => p.id === storedLive && !P.isPlan(p)) ?? (active && !P.isPlan(active) ? active : null);
      liveIdRef.current = live?.id ?? null;
      setLiveIdState(live?.id ?? null);
      setLoaded(true);
    });
  }, [setParties, show]);
  useEffect(() => {
    if (!loaded) return;
    // Song list changes are saved within a moment, listening time at most every 15 s.
    const delay = saveSoon.current ? 400 : 15_000;
    saveSoon.current = false;
    const at = Date.now() + delay;
    if (saveTimer.current && saveTimer.current.at <= at) return;
    if (saveTimer.current) clearTimeout(saveTimer.current.id);
    saveTimer.current = { at, id: setTimeout(saveNow, delay) };
  }, [parties, loaded, saveNow]);
  useEffect(() => {
    if (loaded) void setJSON(KEYS.activeParty, party.id);
  }, [party.id, loaded]);
  useEffect(() => {
    if (loaded) void setJSON(KEYS.liveParty, liveId);
  }, [liveId, loaded]);
  // The phone may close the app any time once it is in the background: save first.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s !== 'active' && saveNow());
    return () => sub.remove();
  }, [saveNow]);

  /** Changes a party with everything needed to pick songs for it. One at a time, always on its latest state. */
  const run = useCallback(
    (
      id: string,
      fn: (state: PartyState, ctx: GeneratorContext) => PartyState,
      sourceOverride?: GeneratorSource | null,
    ) => {
      const job = queue.current.then(async () => {
        const p = find(id);
        if (!p) return;
        setBusyId(id);
        try {
          const { ctx, warnings } = await buildContext(
            dataRef.current,
            sourceOverride !== undefined ? sourceOverride : p.source,
            setLoadProgress,
            setBpmProgress,
          );
          if (partyRef.current.id === id) setPoolWarnings(warnings);
          update(id, (s) => fn(s, ctx));
        } catch (e) {
          setError(describe(e));
        } finally {
          setBusyId(null);
          setLoadProgress(null);
          setBpmProgress(null);
        }
      });
      queue.current = job.catch(() => undefined);
      return job;
    },
    [find, update],
  );

  // Load what the shown party (and the one that plays) needs as soon as it is opened: its
  // playlists and song tempos. Then the next songs are picked without waiting. Changes nothing.
  const liveSource = parties.find((p) => p.id === liveId)?.source ?? null;
  const warmKey = JSON.stringify([party.source, liveSource, data.settings.backupPlaylistId]);
  useEffect(() => {
    if (!loaded || !loggedIn || !data.loaded) return;
    const nothing = () => undefined;
    for (const source of JSON.parse(warmKey).slice(0, 2) as (GeneratorSource | null)[])
      if (source) void buildContext(dataRef.current, source, nothing, nothing).catch(nothing);
  }, [loaded, loggedIn, data.loaded, warmKey]);

  const lookahead = () => dataRef.current.settings.lookahead;

  // ---- Playback ----
  const ignoreEndUntil = useRef(0);
  /** What Spotify reported at the last check. */
  const last = useRef<Seen>(NOTHING_SEEN);
  /** The next song, once it waits in Spotify's queue. */
  const prefetchedKey = useRef<string | null>(null);
  /** The song during which the next one was queued in Spotify (queue at most once per song). */
  const queuedDuring = useRef<string | null>(null);
  /** Queueing failed during this song: how often, and when to try again. */
  const queueRetry = useRef<{ key: string; tries: number; at: number } | null>(null);
  const failures = useRef(0);
  /** The next song last queued during queuedDuring; when the list changes, the new one is queued too. */
  const queuedNext = useRef<string | null>(null);
  /** Songs that don't belong there wait in Spotify's queue in front of the party's next song. */
  const leftovers = useRef(false);
  /** Songs this app put into Spotify's queue. */
  const queuedByApp = useRef(new Set<string>());
  /** What waited in the queue just before the end of the song. */
  const peek = useRef<{ at: number; waiting: string[] } | null>(null);

  /** Songs waiting in Spotify's queue, or null when it can't be read (in time). */
  const readQueue = async (limitMs?: number): Promise<string[] | null> => {
    const read = client.upcoming().catch(() => null);
    const waiting = await (limitMs ? Promise.race([read, sleep(limitMs).then(() => null)]) : read);
    if (waiting) for (const u of queuedByApp.current) if (!waiting.includes(u)) queuedByApp.current.delete(u);
    return waiting;
  };

  /**
   * Puts the next song into Spotify's queue. Spotify has no command to clear its queue or to remove
   * a song from it. The list it gives also contains songs it would go on with by itself (Autoplay,
   * the rest of a playlist), and nothing tells them from queued ones, but a newly queued song
   * always comes after the queued ones and before those. (With nothing queued, Spotify often lists
   * the current song ten times.) So where the song ends up shows exactly
   * how many leftover songs are in front of it; skipIntoQueue passes them at the song change.
   * 'ready': the song plays next. 'behind': something else would. 'failed': not queued.
   */
  const queueNext = async (
    uri: string,
    stillNext: () => boolean,
    onReady: () => void,
  ): Promise<'ready' | 'behind' | 'failed'> => {
    const place = (list: string[]): 'ready' | 'behind' => {
      leftovers.current = list[0] !== uri;
      if (leftovers.current) return 'behind';
      onReady();
      return 'ready';
    };
    const waiting = await readQueue();
    if (!stillNext()) return 'failed';
    // Already there: once more would play it twice. (The current song in the list says nothing.)
    if (
      waiting &&
      ((waiting[0] === uri && last.current.uri !== uri) || (queuedByApp.current.has(uri) && waiting.includes(uri)))
    )
      return place(waiting);
    // Can't look: go by what was seen last.
    if (!waiting && leftovers.current) return 'behind';
    try {
      await player.queue(uri, deviceRef.current);
    } catch {
      return 'failed';
    }
    queuedByApp.current.add(uri);
    if (waiting?.length) {
      for (let i = 0; i < 2; i++) {
        await sleep(QUEUE_SHOWS_MS);
        const list = await client.upcoming().catch(() => null);
        if (list?.includes(uri)) return place(list);
      }
      // So many songs wait that it isn't in the list: the app starts it itself.
      if (waiting.length >= QUEUE_LIST_MAX) {
        leftovers.current = true;
        return 'behind';
      }
    }
    leftovers.current = false;
    onReady();
    return 'ready';
  };

  /** Spotify reported playing within the last 30 s (then a failed command is a connection problem). */
  const seenPlayingAt = useRef(0);
  const recentlyPlaying = () => Date.now() - seenPlayingAt.current < 30_000;
  /** The last thing the user did here, for how often to ask Spotify (see IDLE_POLL_MS). */
  const actionAt = useRef(Date.now());
  /** The party was ended ("End party" reached its last song): don't move on until the user plays again. */
  const partyStopped = useRef(false);
  /** When the user paused in the app (0: not paused): don't move on until it plays again. */
  const pausedAt = useRef(0);
  const [connectionLost, setConnectionLost] = useState(false);
  const endTimer = useRef<{ key: string; id: ReturnType<typeof setTimeout> } | null>(null);
  const clearEndTimer = useCallback(() => {
    if (endTimer.current) clearTimeout(endTimer.current.id);
    endTimer.current = null;
  }, []);
  /** A song that could not be started, to try again (see RETRY_PLAY_MS). */
  const retryPlay = useRef<{ uri: string; tries: number; at: number } | null>(null);
  /** When Spotify last played a song this app started. */
  const oursAt = useRef(0);
  /** A song played on its own (to hear or tap its tempo), not as part of a party. */
  const single = useRef<string | null>(null);
  /** pollNow, for the timer that checks right after a song ends (pollNow is defined after poll). */
  const pollNowRef = useRef<() => Promise<void>>(async () => {});

  const live = () => find(liveIdRef.current);

  /** Starts a song; if that fails for a passing reason, the checks try again (see poll). */
  const sendPlay = async (uri: string, positionMs?: number) => {
    retryPlay.current = null;
    pausedAt.current = 0;
    single.current = null;
    oursAt.current = Date.now();
    try {
      await player.play(uri, deviceRef.current, setDeviceId, recentlyPlaying(), positionMs);
    } catch (e) {
      const passing =
        !(e instanceof SpotifyError) || (isNoDevice(e) ? recentlyPlaying() : e.status !== 401 && e.status !== 403);
      if (passing) retryPlay.current = { uri, tries: 0, at: Date.now() + RETRY_PLAY_MS[0] };
      throw e;
    }
  };

  const [ended, setEnded] = useState(false);

  /**
   * Makes a party the one Spotify follows. From then on nothing of the one before starts any more.
   * Also ends listening through a plan.
   */
  const goLive = (id: string) => {
    if (previewRef.current.key) setPreview(null, null);
    if (liveIdRef.current === id) return;
    liveIdRef.current = id;
    setLiveIdState(id);
    forgetPlayback();
    setEnded(false);
  };
  /** Forgets what was seen and planned for the party that played until now. */
  const forgetPlayback = () => {
    clearEndTimer();
    last.current = NOTHING_SEEN;
    prefetchedKey.current = null;
    queuedDuring.current = null;
    queuedNext.current = null;
    queueRetry.current = null;
    peek.current = null;
    partyStopped.current = false;
    pausedAt.current = 0;
    retryPlay.current = null;
  };

  /**
   * Makes a song of the live party the current one and plays it. Nothing is loaded before that:
   * more auto songs are picked while it plays. alreadyPlaying: Spotify went on to it by itself.
   * byUser: the user started it, so there is time to clear Spotify's queue first if needed.
   */
  const startPlaying = async (key: string, how: { alreadyPlaying?: boolean; byUser?: boolean } = {}) => {
    const id = liveIdRef.current;
    if (!id) return;
    update(id, (s) => {
      const next = P.startItem(s, key);
      return next === s ? s : P.countEndSong(next);
    });
    const now = live();
    const item = now && P.currentItem(now);
    if (item?.key !== key) return; // No longer in the list.
    clearEndTimer();
    prefetchedKey.current = null;
    partyStopped.current = false;
    pausedAt.current = 0;
    retryPlay.current = null;
    oursAt.current = Date.now();
    void run(id, (s, ctx) => P.topUp(s, ctx, lookahead()));
    const uri = item.track.uri;
    last.current = { uri, progress: 0, at: Date.now(), playing: true };
    if (how.alreadyPlaying) return;
    // A check still under way may report the song before; don't take that as the new one ending.
    ignoreEndUntil.current = Date.now() + 3000;
    try {
      await sendPlayClean(uri, !!how.byUser, () => live()?.currentKey === key);
    } finally {
      ignoreEndUntil.current = Date.now() + 3000;
    }
  };

  /**
   * Starts a song of the party and leaves nothing in Spotify's queue that would play before the
   * next one. mayQueue: put the song behind any leftovers first (takes about a second).
   */
  const sendPlayClean = async (uri: string, mayQueue: boolean, stillWanted: () => boolean) => {
    // Paused, or another song or party started meanwhile: that wins.
    const wanted = () => !pausedAt.current && !previewRef.current.key && stillWanted();
    if (await skipIntoQueue(uri, mayQueue, wanted)) return;
    if (wanted()) await sendPlay(uri);
  };

  /**
   * Skips through Spotify's queue to this song, past everything in front of it. That is the only
   * way to get songs out of the queue; each one passed may be heard for a moment. False when the
   * song isn't there or didn't start: then start it directly.
   */
  const skipIntoQueue = async (uri: string, mayQueue: boolean, wanted: () => boolean): Promise<boolean> => {
    try {
      const seenBefore = peek.current;
      peek.current = null;
      let waiting =
        seenBefore && Date.now() - seenBefore.at < PEEK_MS && seenBefore.waiting.includes(uri)
          ? seenBefore.waiting
          : await readQueue(QUEUE_READ_MS);
      if (!waiting?.length || !wanted()) return false;
      if (waiting[0] !== uri && !(queuedByApp.current.has(uri) && waiting.includes(uri))) {
        // A long list without it: only a song queued now shows where the queued ones end.
        if (!mayQueue) return false;
        await player.queue(uri, deviceRef.current);
        queuedByApp.current.add(uri);
        waiting = null;
        for (let i = 0; i < 4 && !waiting?.includes(uri); i++) {
          await sleep(i < 2 ? 300 : 600);
          waiting = await readQueue(QUEUE_READ_MS);
        }
      }
      for (let round = 0; round < 2; round++) {
        const songs = (waiting?.indexOf(uri) ?? -1) + 1;
        if (songs === 0) return false;
        for (let i = 0; i < songs; i++) {
          if (!wanted()) return false;
          // The song before ended by itself meanwhile: then one skip less is needed.
          if (i > 0 && i === songs - 1 && (await player.playback())?.trackUri === uri) break;
          await player.next(deviceRef.current);
        }
        for (let i = 0; i < 3; i++) {
          await sleep(300);
          const pb = await player.playback();
          if (pb?.trackUri !== uri || !pb.isPlaying) continue;
          queuedByApp.current.delete(uri);
          oursAt.current = Date.now();
          return true;
        }
        // Some skips got lost: look again.
        waiting = await readQueue(QUEUE_READ_MS);
      }
    } catch {
      // Start it directly.
    }
    return false;
  };

  // "End party" mode reached its last song: stop instead of starting another one.
  const endParty = async () => {
    update(liveIdRef.current, (s) => P.setEndAfter(s, null));
    // Keep prefetchedKey: a song queued earlier may still wait in Spotify's queue.
    partyStopped.current = true;
    retryPlay.current = null;
    clearEndTimer();
    setEnded(true);
    try {
      await player.pause();
    } catch {
      // Already stopped.
    }
  };

  /** Goes on to the next song of the live party. */
  const advanceAndPlay = async (byUser = false) => {
    const s = live();
    if (!s) return;
    const cur = P.currentItem(s);
    if (P.isLastSong(s) && cur) return endParty();
    let next = P.nextItem(s);
    if (!next) {
      // Nothing left: only then wait for new songs.
      await run(s.id, (x, ctx) => P.topUp(x, ctx, lookahead()));
      const now = live();
      // Meanwhile the user may have started something else.
      if (now?.id !== s.id || now.currentKey !== s.currentKey) return;
      next = P.nextItem(now);
    }
    if (next) await startPlaying(next.key, { byUser });
  };

  // ---- Plan-ahead preview: listen through a plan without changing it ----
  const [preview, setPreviewState] = useState<{ planId: string; key: string } | null>(null);
  const previewRef = useRef<{ planId: string | null; key: string | null; queued: string | null; startedAt: number }>({
    planId: null,
    key: null,
    queued: null,
    startedAt: 0,
  });
  /** The song of a plan to listen to (null: stop following the plan). The live party waits meanwhile. */
  const setPreview = (planId: string | null, key: string | null) => {
    if (key && !previewRef.current.key) forgetPlayback();
    if (!key) last.current = NOTHING_SEEN;
    previewLast.current = NOTHING_SEEN;
    previewRef.current = { planId, key, queued: null, startedAt: Date.now() };
    setPreviewState(planId && key ? { planId, key } : null);
  };
  const setPreviewKey = (key: string | null) => setPreview(key ? previewRef.current.planId : null, key);
  /** The song listened to, if it belongs to the plan shown. */
  const shownPreviewKey = () => (previewRef.current.planId === partyRef.current.id ? previewRef.current.key : null);
  const itemsOf = (id: string | null) => {
    const p = find(id);
    return p ? P.allItems(p) : [];
  };

  // ---- Undo: the last change to the song list can be taken back for a few seconds ----
  const offered = useRef<number | null>(null);
  /** Call right before a change to the song list: keeps the list as it is now for undo. */
  const remember = (label: string, group: string | null = null, plural?: string) => {
    const before = partyRef.current;
    const previewKey = shownPreviewKey();
    offered.current = offerUndo(label, () => putBack(before, previewKey), {
      group: group && `${before.id}:${group}`,
      plural,
      ms: UNDO_MS,
    });
  };
  // The party moved on to another song, or another party was opened: the old list is out of date.
  useEffect(() => dismissUndo(offered.current), [party.id, party.currentKey]);
  // The app was closed or the user logged out.
  useEffect(() => () => dismissUndo(), []);
  const putBack = (before: PartyState, previewKey: string | null) => {
    const job = queue.current.then(async () => {
      const now = partyRef.current;
      // Only while the same party is still on the same song; otherwise the old list is out of date.
      if (now.id !== before.id || now.currentKey !== before.currentKey) return;
      // Keep the listening time counted since the change.
      const played = new Map(P.allItems(now).map((i) => [i.key, i.playedMs]));
      const keep = (items: typeof now.manual) =>
        items.map((i) => ({ ...i, playedMs: played.get(i.key) ?? i.playedMs }));
      put({
        ...before,
        name: now.name,
        manual: keep(before.manual),
        auto: keep(before.auto),
        endAfter: now.endAfter,
        savedUrl: now.savedUrl,
      });
      // Plan: the song being listened to was replaced: go back to it.
      if (P.isPlan(now) && previewKey && shownPreviewKey() !== previewKey)
        await guarded(() => previewPlay(previewKey, 0.25));
    });
    return job;
  };
  /** Puts deleted parties and older versions of parties back; one opened since stays as it is. */
  const restoreParties = (before: PartyState[], after: PartyState[]) => {
    const inUse = [partyRef.current.id, liveIdRef.current];
    saveSoon.current = true;
    setParties(
      restoreItems(
        partiesRef.current,
        before,
        after.map((p) => (inUse.includes(p.id) ? { ...p } : p)),
      ),
    );
  };

  /** Listens to the song now at this position of the plan, from 25 % (after the one playing was removed). */
  const playInstead = async (idx: number) => {
    const item = P.allItems(partyRef.current)[idx];
    if (item) await guarded(() => previewPlay(item.key, 0.25));
    else setPreviewKey(null);
  };
  const previewLast = useRef<Seen>(NOTHING_SEEN);
  const previewNeighbour = (key: string | null, d: number) => {
    const items = P.allItems(partyRef.current);
    const i = items.findIndex((x) => x.key === key);
    return i < 0 ? null : (items[i + d] ?? null);
  };
  const previewPlay = async (key: string, at = 0, planId = partyRef.current.id) => {
    const item = itemsOf(planId).find((x) => x.key === key);
    if (!item) return;
    const pos = at > 0 ? Math.round(item.track.durationMs * at) : 0;
    setPreview(planId, key);
    // Always start the intended song directly: Spotify's "next" would play whatever is first in its
    // queue. Leftovers in the queue are replaced when they start (see previewFollow).
    await sendPlay(item.track.uri, pos || undefined);
  };
  /** Moves down the plan as Spotify plays: queues the next song, follows when Spotify gets there. */
  const previewFollow = (pb: PlaybackState | null) => {
    const pr = previewRef.current;
    if (!pr.key || !pb) return;
    const now = Date.now();
    const step = followPreview({
      items: itemsOf(pr.planId),
      key: pr.key,
      queued: pr.queued,
      startedAt: pr.startedAt,
      pb,
      prev: previewLast.current,
      now,
      prefetchNext: dataRef.current.settings.prefetchNext,
    });
    if (step.kind === 'lost') return setPreviewKey(null);
    if (step.kind === 'followQueued') return setPreviewKey(step.key);
    previewLast.current = seen(pb, now);
    switch (step.kind) {
      case 'replace':
        // The song ended and Spotify went on to something else (a song left in its queue).
        if (step.key) void previewPlay(step.key, 0, pr.planId!).catch((e) => setError(describe(e)));
        else setPreviewKey(null);
        return;
      case 'queue':
        pr.queued = step.item.key;
        void queueNext(
          step.item.track.uri,
          () => previewRef.current === pr,
          () => undefined,
        ).then((result) => {
          if (result !== 'ready' && previewRef.current === pr) pr.queued = 'none'; // don't retry during this song
        });
        return;
      case 'playNext':
        if (pausedAt.current) return;
        void previewPlay(step.key, 0, pr.planId!).catch((e) => setError(describe(e)));
        return;
    }
  };

  /** Is a song of the live party or of the plan being listened to what plays? Only then does the app stay awake. */
  const [engaged, setEngaged] = useState(false);
  const engagedRef = useRef(false);
  const playbackRef = useRef<PlaybackState | null>(null);
  /** When Spotify last answered a check. */
  const checkedAt = useRef(0);
  const noteEngaged = (pb: PlaybackState | null) => {
    const now = Date.now();
    const s = live();
    const cur = s && P.currentItem(s);
    const listening = itemsOf(previewRef.current.planId).find((i) => i.key === previewRef.current.key);
    const uri = pb?.trackUri;
    if (pb?.isPlaying && uri && (uri === cur?.track.uri || uri === listening?.track.uri || uri === single.current))
      oursAt.current = now;
    const on = !!pb?.isPlaying && oursAt.current > 0 && now - oursAt.current < UNRELATED_MS;
    engagedRef.current = on;
    setEngaged(on);
  };

  /** A song that could not be started: has it started after all, or is it time to try again? */
  const retryStart = async (pb: PlaybackState | null) => {
    const r = retryPlay.current!;
    if (pb?.isPlaying && pb.trackUri === r.uri) {
      retryPlay.current = null;
      setError(null);
      return;
    }
    if (Date.now() < r.at) return;
    try {
      // "Recently playing": never open the Spotify app for this.
      await player.play(r.uri, deviceRef.current, setDeviceId, true);
      if (retryPlay.current !== r) return;
      retryPlay.current = null;
      setError(null);
      last.current = { uri: r.uri, progress: 0, at: Date.now(), playing: true };
      ignoreEndUntil.current = Date.now() + 3000;
    } catch (e) {
      if (retryPlay.current !== r) return;
      const tries = r.tries + 1;
      retryPlay.current =
        tries < RETRY_PLAY_MS.length ? { uri: r.uri, tries, at: Date.now() + RETRY_PLAY_MS[tries] } : null;
      setError(describe(e));
    }
  };

  /** One check. current: false once it took so long that the next one started. */
  const poll = async (current: () => boolean) => {
    let pb: PlaybackState | null;
    try {
      pb = await player.playback();
      if (!current()) return;
      failures.current = 0;
      setConnectionLost(false);
      if (pb?.isPlaying && pb.device) seenPlayingAt.current = Date.now();
    } catch {
      if (!current()) return;
      failures.current += 1;
      if (failures.current >= 2) setConnectionLost(true);
      return;
    }
    checkedAt.current = Date.now();
    playbackRef.current = pb;
    setPlayback(pb);
    noteEngaged(pb);
    // Playing again a while after the pause: resumed in the Spotify app.
    if (pausedAt.current && pb?.isPlaying && Date.now() - pausedAt.current > 3000) pausedAt.current = 0;
    if (retryPlay.current) return retryStart(pb);
    if (previewRef.current.key) return previewFollow(pb);
    const state = live();
    if (!state) return;
    const now = Date.now();
    const timed = P.currentItem(state);
    // Paused or moved back since the timer for the end of the song was set.
    if (
      endTimer.current &&
      !(pb?.isPlaying && pb.trackUri === timed?.track.uri && timed!.track.durationMs - pb.progressMs < POLL_MS + 2500)
    )
      clearEndTimer();
    const retry = queueRetry.current;
    // The next song was changed after one was queued: near the end, queue the new one as well.
    const nextKey = P.nextItem(state)?.key;
    const changed =
      queuedNext.current !== null &&
      nextKey !== queuedNext.current &&
      nextKey !== prefetchedKey.current &&
      !!pb &&
      !!timed &&
      timed.track.durationMs - pb.progressMs < PREFETCH_MS;
    const decision = followLive({
      state,
      pb,
      prev: last.current,
      now,
      prefetchedKey: prefetchedKey.current,
      queuedDuring:
        changed || (retry && retry.key === state.currentKey && retry.tries < QUEUE_TRIES && now > retry.at)
          ? null
          : queuedDuring.current,
      stopped: partyStopped.current,
      paused: pausedAt.current > 0,
      ignoreEndUntil: ignoreEndUntil.current,
      prefetchNext: dataRef.current.settings.prefetchNext,
      endTimerKey: endTimer.current?.key ?? null,
    });
    if (!decision) return;
    const cur = P.currentItem(state)!;
    // Listening time is saved now and then, not on every check (see the saving above).
    if (decision.playedMs > 0) update(state.id, (s) => P.addPlayed(s, cur.key, decision.playedMs), true);

    const step = decision.step;
    switch (step.kind) {
      case 'endNow':
        prefetchedKey.current = null; // Spotify already took it from its queue.
        await endParty();
        return;
      case 'follow':
        last.current = seen(pb, now);
        queuedByApp.current.delete(P.nextItem(state)!.track.uri); // It left the queue.
        await startPlaying(step.key, { alreadyPlaying: true });
        return;
      case 'advance':
        await advanceAndPlay();
        return;
      case 'watch':
        if (step.stopInMs !== null) {
          const key = cur.key;
          endTimer.current = {
            key,
            id: setTimeout(() => {
              endTimer.current = null;
              const s = live();
              if (s && P.isLastSong(s) && P.currentItem(s)?.key === key) void endParty();
            }, step.stopInMs),
          };
        } else if (step.switchInMs != null) {
          // The right next song isn't waiting in Spotify's queue: start it ourselves right at the
          // end, before Spotify goes on to something else (a leftover song or its autoplay).
          const key = cur.key;
          const uri = cur.track.uri;
          // Leftovers wait in front of the next song: know their number before the song ends.
          peek.current = null;
          if (leftovers.current)
            void readQueue().then((waiting) => {
              if (waiting && live()?.currentKey === key) peek.current = { at: Date.now(), waiting };
            });
          endTimer.current = {
            key,
            id: setTimeout(
              () => {
                endTimer.current = null;
                // Still the same song, and it was still playing at the last check (not paused).
                if (live()?.currentKey !== key) return;
                if (last.current.uri !== uri || !last.current.playing) return;
                void advanceAndPlay().catch((e) => setError(describe(e)));
              },
              Math.max(0, step.switchInMs - (leftovers.current ? SKIP_EARLY_MS : 0)),
            ),
          };
        } else if (step.checkInMs != null) {
          // Spotify goes on to the queued song by itself: check right after the end, so a wrong
          // song is replaced at once instead of at the next regular check.
          const key = cur.key;
          endTimer.current = {
            key,
            id: setTimeout(() => {
              endTimer.current = null;
              if (live()?.currentKey === key) void pollNowRef.current();
            }, step.checkInMs),
          };
        }
        if (step.queue) {
          queuePartySong(cur, step.queue);
        }
        last.current = seen(pb, now);
    }
  };

  /** Queues the next song of the live party in Spotify during the current one. */
  const queuePartySong = (cur: PartyItem, next: PartyItem) => {
    queuedDuring.current = cur.key;
    queuedNext.current = next.key;
    const stillNext = () => {
      const s = live();
      return !!s && s.currentKey === cur.key && !P.isLastSong(s) && P.nextItem(s)?.key === next.key;
    };
    void queueNext(next.track.uri, stillNext, () => {
      if (live()?.currentKey === cur.key) prefetchedKey.current = next.key;
    }).then((result) => {
      if (live()?.currentKey !== cur.key) return;
      if (result === 'ready') queueRetry.current = null;
      else if (prefetchedKey.current === next.key) prefetchedKey.current = null;
      // Failed, or the next song changed just now: try again in a while.
      if (result === 'failed') {
        const tries = queueRetry.current?.key === cur.key ? queueRetry.current.tries + 1 : 1;
        queueRetry.current = { key: cur.key, tries, at: Date.now() + RETRY_QUEUE_MS };
      }
    });
  };

  const pollRef = useRef(poll);
  pollRef.current = poll;
  /** When the check under way started (0: none). One check at a time. */
  const polling = useRef(0);
  const lastPoll = useRef(0);
  const pollNow = useCallback(async () => {
    // A check that hangs (no answer from Spotify) must not stop all further checks.
    if (polling.current && Date.now() - polling.current < STUCK_POLL_MS) return;
    const started = Date.now();
    polling.current = started;
    lastPoll.current = started;
    try {
      await pollRef.current(() => polling.current === started);
    } catch (e) {
      setError(describe(e));
    } finally {
      if (polling.current === started) polling.current = 0;
    }
  }, []);
  pollNowRef.current = pollNow;
  useEffect(() => {
    if (!loggedIn) return;
    const id = setInterval(() => {
      const now = Date.now();
      const busyNow = engagedRef.current || !!retryPlay.current || now - actionAt.current < BUSY_AFTER_ACTION_MS;
      if (busyNow || now - lastPoll.current >= IDLE_POLL_MS) void pollNow();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [loggedIn, pollNow]);
  // Coming back to the app: catch up at once (the phone pauses the app's timers in the background).
  useEffect(() => {
    if (!loggedIn) return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      actionAt.current = Date.now();
      void pollNow();
    });
    return () => sub.remove();
  }, [loggedIn, pollNow]);

  // Android: a foreground service (persistent notification), iOS app: silent background audio, while
  // the party plays, so the app keeps running in the background. Stopped at once when paused in the
  // app or the party ends, and after 2 minutes when Spotify was paused somewhere else.
  const livePartyState = parties.find((p) => p.id === liveId);
  const previewPlan = preview ? parties.find((p) => p.id === preview.planId) : undefined;
  const curName =
    (previewPlan
      ? P.allItems(previewPlan).find((i) => i.key === preview!.key)
      : livePartyState && P.currentItem(livePartyState)
    )?.track.name ?? '';
  useEffect(() => {
    if (!loggedIn) {
      // Logged out: nothing is followed any more.
      forgetPlayback();
      engagedRef.current = false;
      playbackRef.current = null;
      setEngaged(false);
      setPlayback(null);
      void stopPartyService();
      return;
    }
    if (engaged) {
      void startPartyService(curName);
      return;
    }
    const t = setTimeout(() => void stopPartyService(), ended ? 0 : 120_000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loggedIn, engaged, curName, ended]);

  // Keep the screen on while the party plays, so the app can keep feeding songs to Spotify.
  const screenOn = engaged && (data.settings.keepScreenOn ?? SCREEN_ON_DEFAULT);
  useEffect(() => {
    if (screenOn) activateKeepAwakeAsync('party').catch(() => undefined);
    else deactivateKeepAwake('party').catch(() => undefined);
  }, [screenOn]);

  // The app is torn down: leave nothing running, and save.
  useEffect(
    () => () => {
      clearEndTimer();
      void stopPartyService();
      deactivateKeepAwake('party').catch(() => undefined);
      saveNow();
    },
    [clearEndTimer, saveNow],
  );

  const guarded = useCallback(async (fn: () => Promise<void>) => {
    try {
      actionAt.current = Date.now();
      setError(null);
      await fn();
    } catch (e) {
      setError(describe(e));
    }
  }, []);
  const lastSkip = useRef(0);
  /** A half saved playlist per party, to complete when saving again. */
  const halfSaved = useRef(
    new Map<string, { name: string; isPublic: boolean; playlist: { id: string; url?: string } }>(),
  );
  const freshName = (name: string) =>
    numberedName(
      name,
      partiesRef.current.map((x) => x.name),
    );
  /** Shows a new party (or plan) and fills it with songs. */
  const addAndFill = async (p: PartyState) => {
    add(p);
    await run(p.id, (s, ctx) => P.topUp(s, ctx, lookahead()));
  };
  const change = (fn: (s: PartyState) => PartyState) => update(partyRef.current.id, fn);
  const pausePlayer = async () => {
    // No song switch or stop timer may fire while paused.
    clearEndTimer();
    retryPlay.current = null;
    pausedAt.current = Date.now();
    try {
      await player.pause();
    } catch (e) {
      pausedAt.current = 0;
      throw e;
    }
    // Paused in the app: take the party notification away at once (it comes back on play).
    void stopPartyService();
  };
  const resumePlayer = () => {
    pausedAt.current = 0;
    oursAt.current = Date.now();
    return player.resume(deviceRef.current, setDeviceId, recentlyPlaying());
  };
  /** What Spotify plays now: from the last check, or asked again when that was a while ago. */
  const freshPlayback = async () => {
    if (Date.now() - checkedAt.current < 2500) return playbackRef.current;
    return player.playback().catch(() => playbackRef.current);
  };
  const isLive = liveId === party.id && !preview;

  const value: PartyValue = {
    connectionLost,
    previewKey: preview?.planId === party.id ? preview.key : null,
    previewPlay: (key, at = 0) => guarded(() => previewPlay(key, at)),
    previewStep: (d, at = 0) =>
      guarded(async () => {
        const key = shownPreviewKey();
        const target = key ? previewNeighbour(key, d) : P.allItems(partyRef.current)[0];
        if (target) await previewPlay(target.key, at);
      }),
    playTrackAt: async (uri, positionMs) => {
      let there = false;
      await guarded(async () => {
        // The live party waits: it must not take this song for the end of its own.
        if (previewRef.current.key) setPreview(null, null);
        forgetPlayback();
        single.current = uri;
        oursAt.current = Date.now();
        there = await player.play(uri, deviceRef.current, setDeviceId, recentlyPlaying(), positionMs);
      });
      return there;
    },
    jumpTo: async (positionMs) => {
      let done = false;
      await guarded(async () => {
        await player.jump(positionMs, deviceRef.current);
        done = true;
      });
      return done;
    },
    previewToggle: () =>
      guarded(async () => {
        const items = P.allItems(partyRef.current);
        const cur = items.find((x) => x.key === shownPreviewKey());
        if (!cur) return items[0] ? previewPlay(items[0].key) : undefined;
        const pb = await freshPlayback();
        if (pb?.trackUri === cur.track.uri) return pb.isPlaying ? pausePlayer() : resumePlayer();
        return previewPlay(cur.key);
      }),
    previewStop: () =>
      guarded(async () => {
        setPreview(null, null);
        await pausePlayer().catch(() => undefined);
        void stopPartyService();
      }),
    playerMode: playerMode.mode,
    directError: playerMode.error,
    retryDirect: () => void player.ensureDirect(true).then(() => pollNow()),
    retryNow: () => void pollNow(),
    party,
    isLive,
    otherPlaying:
      livePartyState && engaged && !preview && liveId !== party.id
        ? { id: livePartyState.id, name: livePartyState.name }
        : null,
    loaded,
    busy: busyId === party.id,
    loadProgress: busyId === party.id ? loadProgress : null,
    error,
    clearError: () => setError(null),
    poolWarnings,
    bpmProgress,

    parties,
    openParty: (id) => {
      const p = find(id);
      if (!p) return;
      setPoolWarnings([]);
      show(p);
    },
    createParty: (name, source, planMs = null, recent = null) => {
      dataRef.current.clearPools();
      return addAndFill(P.createParty(name, source, planMs, recent));
    },
    playAgain: async (id) => {
      const p = find(id);
      if (p) await addAndFill(P.copyForReplay(p, freshName(p.name)));
    },
    reuseSetup: async (id) => {
      const p = find(id);
      if (p)
        await addAndFill({
          ...P.createParty(freshName(p.name), p.source, p.planMs ?? null, p.recent),
          blendFit: p.blendFit,
        });
    },
    copyPlan: async (id) => {
      const p = find(id);
      if (p) await addAndFill(P.copyPlan(p, freshName(p.name)));
    },
    useAsPlan: async (id) => {
      const p = find(id);
      if (p) await addAndFill(P.partyAsPlan(p, freshName(p.name)));
    },
    importParties: (list) => {
      const before = partiesRef.current;
      const r = mergeParties(before, list, [partyRef.current.id, liveIdRef.current]);
      saveSoon.current = true;
      setParties(r.parties);
      const undo = () => restoreParties(before, r.parties);
      return { added: r.added, updated: r.updated, undo };
    },
    renameParty: (id, name) => {
      const n = name.trim();
      const old = find(id)?.name;
      if (!n || old === undefined || old === n) return;
      const rename = (from: string, to: string) => {
        if (find(id)?.name !== from) return;
        if (partyRef.current.id === id) return change((s) => ({ ...s, name: to }));
        saveSoon.current = true;
        setParties(partiesRef.current.map((p) => (p.id === id ? { ...p, name: to, updatedAt: Date.now() } : p)));
      };
      rename(old, n);
      offerUndo(`Renamed to “${n}”`, () => rename(n, old));
    },
    deleteParty: (id) => {
      const before = partiesRef.current;
      const gone = before.find((p) => p.id === id);
      const wasLive = liveIdRef.current === id;
      const half = halfSaved.current.get(id);
      saveSoon.current = true;
      if (previewRef.current.planId === id) setPreview(null, null);
      if (liveIdRef.current === id) {
        liveIdRef.current = null;
        setLiveIdState(null);
        forgetPlayback();
        setEnded(false);
      }
      halfSaved.current.delete(id);
      const after = before.filter((p) => p.id !== id);
      setParties(after);
      let blank: string | null = null;
      if (partyRef.current.id === id) {
        const p = P.createParty('Party', null);
        blank = p.id;
        show(p);
      }
      if (!gone) return;
      offerUndo(`${P.isPlan(gone) ? 'Plan' : 'Party'} “${gone.name}” deleted`, () => {
        restoreParties(before, after);
        if (half) halfSaved.current.set(id, half);
        // Shown and followed again, unless another party was opened or started meanwhile.
        if (partyRef.current.id === blank) show(gone);
        if (wasLive && !liveIdRef.current) goLive(id);
      });
    },
    setSource: async (source, recent) => {
      const now = partyRef.current.source;
      const same = now?.kind === source?.kind && now?.id === source?.id;
      remember(same ? 'New songs picked' : 'Mix changed');
      await run(partyRef.current.id, (s, ctx) => P.setSource(s, source, ctx, lookahead(), recent), source);
    },
    refill: async () => {
      await run(partyRef.current.id, (s, ctx) => P.topUp(s, ctx, lookahead()));
    },
    setPlanMs: async (ms) => {
      if (ms === partyRef.current.planMs) return;
      remember('Play time changed', 'planMs');
      await run(partyRef.current.id, (s, ctx) => P.setPlanMs(s, ms, ctx));
    },
    setBlendFit: async (fit) => {
      remember('Blend times changed', 'blendFit');
      await run(partyRef.current.id, (s, ctx) => P.setBlendFit(s, fit, ctx));
    },
    startPlanAsLive: () => addAndFill(P.planToLive(partyRef.current, freshName(partyRef.current.name))),
    addSong: (track, group) => {
      remember('Song added', group ? `add:${group}` : null, '# songs added');
      change((s) => P.addManual(s, track));
      if (P.isPlan(partyRef.current)) void run(partyRef.current.id, (s, ctx) => P.topUp(s, ctx));
    },
    removeManual: (key) => {
      remember('Song removed');
      const idx = P.allItems(partyRef.current).findIndex((i) => i.key === key);
      const listening = shownPreviewKey() === key;
      change((s) => P.removeManual(s, key));
      if (listening) void playInstead(idx);
      if (P.isPlan(partyRef.current)) void run(partyRef.current.id, (s, ctx) => P.topUp(s, ctx));
    },
    moveManual: (key, delta) => {
      const idx = partyRef.current.manual.findIndex((i) => i.key === key);
      if (idx < 0) return;
      remember('Song moved', `move:${key}`);
      change((s) => P.moveManual(s, key, idx + delta));
    },
    spreadManual: (key) => {
      const s = partyRef.current;
      const { state, position } = P.spreadManual(s, key);
      if (state === s) return;
      remember(position > 0 ? `Song spread to position ${position}` : 'Song spread');
      put(state);
    },
    spreadAll: () => {
      const s = partyRef.current;
      const next = P.spreadAllManual(s);
      if (next === s) return;
      remember('Manual songs spread');
      put(next);
    },
    bringBack: () => {
      const s = partyRef.current;
      const n = s.auto.filter(P.isSpread).length;
      if (n === 0) return;
      remember(n === 1 ? 'Song brought back' : `${n} songs brought back`);
      put(P.bringBackSpread(s));
    },
    keepAuto: async (key) => {
      const it = partyRef.current.auto.find((i) => i.key === key);
      remember(it && P.isSpread(it) ? 'Song moved back to manual' : 'Song moved to manual');
      await run(partyRef.current.id, (s, ctx) => P.moveAutoToManual(s, key, ctx, lookahead()));
    },
    replaceAuto: async (key) => {
      const it = partyRef.current.auto.find((i) => i.key === key);
      remember(it && P.isSpread(it) ? 'Manual song removed' : 'Song replaced');
      const id = partyRef.current.id;
      const idx = P.allItems(partyRef.current).findIndex((i) => i.key === key);
      const listening = shownPreviewKey() === key;
      await run(id, (s, ctx) => P.topUp(P.removeAuto(s, key, ctx), ctx, lookahead()));
      // Plan: the song being listened to was replaced: listen to the new one, a quarter in.
      if (listening && partyRef.current.id === id && shownPreviewKey() === key) await playInstead(idx);
    },
    chooseAuto: async (key, choice) => {
      const id = partyRef.current.id;
      const idx = P.allItems(partyRef.current).findIndex((i) => i.key === key);
      if (idx < 0) return;
      const listening = shownPreviewKey() === key;
      remember('Song chosen');
      await run(id, (s, ctx) => P.chooseAuto(s, key, choice, ctx));
      if (listening && partyRef.current.id === id && shownPreviewKey() === key) await playInstead(idx);
    },
    placeManual: (key, beforeKey) => {
      const s = partyRef.current;
      const next = P.placeManual(s, key, beforeKey);
      if (next === s) return;
      remember(`Song moved to position ${P.upcomingItems(next).findIndex((i) => i.key === key) + 1}`);
      put(next);
    },
    regenerateFrom: async (key) => {
      remember('Songs regenerated');
      await run(partyRef.current.id, (s, ctx) => P.regenerateFrom(s, key, ctx));
    },

    playback,
    devices,
    deviceId,
    setDeviceId: (id) => {
      setDeviceId(id);
      if (id) void guarded(() => client.transfer(id));
    },
    loadDevices: () => guarded(async () => setDevices(await client.devices())),
    play: () =>
      guarded(async () => {
        const s = partyRef.current;
        goLive(s.id);
        const cur = P.currentItem(s);
        if (!cur) return advanceAndPlay(true);
        const pb = await freshPlayback();
        const wasStopped = partyStopped.current;
        partyStopped.current = false;
        // After the party ended at the end of a song, play goes on with the next song.
        if (wasStopped && pb?.trackUri === cur.track.uri && pb.progressMs > cur.track.durationMs - 5000)
          return advanceAndPlay(true);
        if (pb && pb.trackUri === cur.track.uri) return pb.isPlaying ? undefined : resumePlayer();
        last.current = { uri: cur.track.uri, progress: 0, at: Date.now(), playing: true };
        ignoreEndUntil.current = Date.now() + 5000;
        pausedAt.current = 0;
        return sendPlayClean(cur.track.uri, true, () => live()?.currentKey === cur.key);
      }),
    pause: () => guarded(pausePlayer),
    restart: () =>
      guarded(async () => {
        goLive(partyRef.current.id);
        const cur = P.currentItem(partyRef.current);
        if (!cur) return;
        clearEndTimer();
        partyStopped.current = false;
        // A check still under way may report the old position; don't take the jump back as the song ending.
        ignoreEndUntil.current = Date.now() + 5000;
        last.current = { uri: cur.track.uri, progress: 0, at: Date.now(), playing: true };
        return sendPlay(cur.track.uri);
      }),
    skip: () =>
      guarded(async () => {
        const now = Date.now();
        if (now - lastSkip.current < DOUBLE_TAP_MS) return;
        lastSkip.current = now;
        goLive(partyRef.current.id);
        return advanceAndPlay(true);
      }),
    setEndAfter: (n) => {
      setEnded(false);
      change((s) => P.setEndAfter(s, n));
    },
    ended: ended && liveId === party.id,
    clearEnded: () => setEnded(false),
    playNow: (key) =>
      guarded(async () => {
        goLive(partyRef.current.id);
        return startPlaying(key, { byUser: true });
      }),
    saveToSpotify: async (name, isPublic = false) => {
      const s = partyRef.current;
      const plan = P.isPlan(s);
      const tracks = plan ? P.planTracks(s) : P.playedTracks(s);
      if (tracks.length === 0) return { count: 0 };
      const half = halfSaved.current.get(s.id);
      try {
        const res = await client.createPlaylistWithTracks(
          name,
          plan ? 'Planned with DanceHost.' : 'Created by DanceHost from the songs played at the party.',
          tracks.map((t) => t.uri),
          isPublic,
          half?.name === name && half.isPublic === isPublic ? half.playlist : undefined,
        );
        halfSaved.current.delete(s.id);
        // The party saved, even if another one was opened meanwhile.
        update(s.id, (p) => ({ ...p, savedUrl: res.url ?? null }));
        return { count: tracks.length, url: res.url };
      } catch (e) {
        if (e instanceof PlaylistIncomplete) halfSaved.current.set(s.id, { name, isPublic, playlist: e.playlist });
        throw e;
      }
    },
  };

  return <PartyContext.Provider value={value}>{children}</PartyContext.Provider>;
}

export function useParty(): PartyValue {
  const v = useContext(PartyContext);
  if (!v) throw new Error('useParty outside PartyProvider');
  return v;
}
