import type { Track } from '../engine/types';
import * as poolStore from './poolStore';
import { isSpotifyMade, isSpotifyMadeId, SpotifyError, type PlaylistInfo } from './spotify';

/** What is saved about the saved song lists (the songs themselves are in one file per playlist). */
export interface PoolIndex {
  /** The account the time of the last check belongs to. */
  user?: string;
  /** When everything was last known to be up to date. */
  checkedAt?: number;
  /** snapshot: the playlist's state (Spotify's id for it) before its songs were read; missing: unknown. */
  playlists?: Record<string, Saved>;
  /** Playlists whose songs Spotify doesn't give out. */
  refused?: Record<string, Saved>;
}
interface Saved {
  snapshot?: string;
  at: number;
  /** Could not be saved: only there until the app closes. */
  unsaved?: boolean;
}

/** One reading of a playlist's songs. */
interface Reading {
  songs: Promise<Track[]>;
  done: boolean;
  /** Finished, with or without success. */
  finished: Promise<void>;
  error?: unknown;
  snapshot?: string;
  /** Still waiting for the list of playlists; nothing was asked yet. */
  waiting: boolean;
  /** Read again when needed next, but not before retryAt (no connection). */
  stale: boolean;
  retryAt?: number;
  /** Somebody waits for it: no pauses between requests. */
  urgent: boolean;
  /** The app changed the playlist meanwhile: these songs may be old already. */
  outdated: boolean;
  at: number;
  lastPage: number;
}

export interface LibraryStatus {
  /** Counts up when songs arrive, change or go. */
  version: number;
  /** The list of playlists is being read. */
  checking: boolean;
  /** Changed or new playlists being read. */
  progress: { done: number; total: number } | null;
  /** When everything was last known to be up to date, or null. */
  checkedAt: number | null;
  /** Why the last check could not be completed. */
  error: unknown;
  /** How many of the user's playlists have no songs here (without those Spotify doesn't give out). */
  missing: number;
  /** Whether song lists stay on this device when the app closes. */
  saves: boolean;
}

type Client = {
  myPlaylists: () => Promise<PlaylistInfo[]>;
  playlistTracks: (id: string, beforePage?: () => Promise<void>) => Promise<Track[]>;
};
type Store = Omit<typeof poolStore, 'SAVES_POOLS'> & { SAVES_POOLS: boolean };
type Listener = {
  onPlaylists: (list: PlaylistInfo[]) => void;
  onReadable: (id: string, readable: boolean) => void;
};

/** Without a connection, Spotify is asked again after this long. */
const RETRY_MS = 5 * 60_000;
/** A party doesn't wait longer than this for the check; then it uses the songs it has. */
const CHECK_WAIT_MS = 4000;
/** After such a slow check, the songs at hand are used for this long without asking. */
const SLOW_MS = 30_000;
/** No answer for this long while reading songs: whoever waits gets the songs read before. */
const STALL_MS = 6000;
/** Pause before each request in the background, and while a party plays. */
const PAUSE_MS = 400;
const PARTY_PAUSE_MS = 2000;
const DAY_MS = 86_400_000;
/** Songs can become unavailable without a change of the playlist: read all of it again now and then. */
const LONGEST_MS = 30 * DAY_MS;
/** Playlists without a known state, for example other people's in a mix, count as fresh for this long. */
const FRESH_MS = 30_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const refusal = (e: unknown) => e instanceof SpotifyError && (e.status === 403 || e.status === 404);

/**
 * The songs of the user's playlists: read from Spotify, kept in memory and saved on the phone.
 * Spotify gives every state of a playlist an id, and the list of playlists has them all. So one
 * request per 50 playlists shows which ones changed, and only those are read again.
 *
 * Songs are kept with the id known *before* they were read. If the playlist changes meanwhile, the
 * next check sees another id and reads it again.
 */
export class PlaylistLibrary {
  /** A party plays: requests in the background keep out of its way. */
  private partyPlays = false;
  /** The app is in front. */
  private active = true;

  private list: PlaylistInfo[] = [];
  /** The states in Spotify's latest list, read since the app started. */
  private ids = new Map<string, string | undefined>();
  private listAt = 0;
  private triedAt = 0;
  private listing: Promise<boolean> | null = null;
  /** Spotify can't be reached: until then the songs at hand are used. */
  private offlineUntil = 0;
  /** Everything read before this is read again when needed. */
  private forcedAt = 0;

  private songs = new Map<string, Track[]>();
  private readings = new Map<string, Reading>();
  private saved = new Map<string, Saved>();
  private refused = new Map<string, Saved>();
  private filling: Promise<void> | null = null;
  private wantAll = false;
  private tryRefused = false;

  private user: string | null = null;
  private checked: { at: number; user?: string } | null = null;
  private ready: Promise<void>;
  private writing: Promise<void> | null = null;
  private writeAgain = false;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  private listeners = new Set<() => void>();
  private status: LibraryStatus;

  constructor(
    private client: Client,
    private on: Listener,
    private store: Store = poolStore,
  ) {
    this.status = {
      version: 0,
      checking: false,
      progress: null,
      checkedAt: null,
      error: null,
      missing: 0,
      saves: store.SAVES_POOLS,
    };
    this.ready = store.readIndex().then((index) => {
      for (const [id, s] of Object.entries(index?.playlists ?? {}))
        if (store.hasPool(id) && !this.saved.has(id)) this.saved.set(id, s);
      for (const [id, s] of Object.entries(index?.refused ?? {})) this.refused.set(id, s);
      if (index?.checkedAt) this.checked = { at: index.checkedAt, user: index.user };
      this.findSaved();
      this.tell();
    });
  }

  setPartyPlays(on: boolean) {
    this.partyPlays = on;
  }
  setActive(on: boolean) {
    this.active = on;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getStatus = () => this.status;

  private tell(change: Partial<LibraryStatus> = {}) {
    const theirs = this.user && this.checked?.user && this.checked.user !== this.user;
    this.status = {
      ...this.status,
      checkedAt: theirs ? null : (this.checked?.at ?? null),
      missing: this.list.filter((p) => this.canTry(p) && !this.saved.has(p.id)).length,
      ...change,
    };
    for (const fn of this.listeners) fn();
  }

  open() {
    this.closed = false;
  }
  /** Logged out: nothing more is asked or saved. */
  close() {
    this.closed = true;
    clearTimeout(this.retry);
  }

  setUser(id: string | null) {
    this.user = id;
    if (id && this.checked && !this.checked.user) {
      this.checked.user = id;
      this.writeIndex();
    }
    this.tell();
  }

  /** The playlists known from an earlier session, until Spotify's list is there. */
  setList(list: PlaylistInfo[]) {
    if (this.listAt) return;
    this.list = list;
    void this.ready.then(() => {
      this.findSaved();
      this.tell();
    });
  }

  /** Song lists saved by older versions, which kept no state. */
  private findSaved() {
    for (const p of this.list) if (!this.saved.has(p.id) && this.store.hasPool(p.id)) this.saved.set(p.id, { at: 0 });
  }

  // ---- Which playlists changed ----

  /**
   * Reads the list of playlists and, in the background, the songs of new and changed ones. Done when
   * the list is there: true, or false if it couldn't be read. gapMs: not if that was tried just now.
   */
  check(gapMs = 0): Promise<boolean> {
    if (this.listing) return this.listing;
    if (Date.now() - this.triedAt < gapMs) {
      const online = Date.now() >= this.offlineUntil;
      if (online) this.fill();
      return Promise.resolve(online);
    }
    const at = Date.now();
    this.triedAt = at;
    const run = (async () => {
      try {
        const list = await this.client.myPlaylists();
        await this.ready;
        if (this.closed) return false;
        this.offlineUntil = 0;
        this.takeList(list, at);
        this.on.onPlaylists(list);
        return true;
      } catch (e) {
        this.triedAt = Date.now();
        this.offlineUntil = Date.now() + RETRY_MS;
        this.tell({ error: e });
        this.retryLater();
        return false;
      } finally {
        this.listing = null;
        this.tell({ checking: false });
      }
    })();
    this.listing = run;
    this.tell({ checking: true });
    return run.then((ok) => {
      if (ok) this.fill();
      return ok;
    });
  }

  /** Before a party picks songs: checks, but doesn't wait long for a slow connection. */
  async checkForParty(): Promise<void> {
    const ok = await Promise.race([this.check(10_000), sleep(CHECK_WAIT_MS).then(() => null)]);
    if (ok === null) this.offlineUntil = Math.max(this.offlineUntil, Date.now() + SLOW_MS);
  }

  /** The user asks for a check: also tries playlists again that Spotify refused. */
  refresh(): Promise<boolean> {
    this.tryRefused = true;
    return this.check();
  }

  private takeList(list: PlaylistInfo[], at: number) {
    if (this.tryRefused) this.refused.clear();
    this.tryRefused = false;
    this.list = list;
    this.listAt = at;
    this.ids = new Map(list.map((p) => [p.id, p.snapshotId]));
    this.findSaved();
    for (const [id, r] of this.readings) {
      if (r.waiting) continue;
      const now = this.ids.get(id);
      if (now === undefined ? at - r.at >= FRESH_MS : r.snapshot !== now) {
        r.stale = true;
        r.retryAt = undefined;
      } else if (r.retryAt) {
        // Songs saved earlier, used without a connection: they turn out to be up to date.
        r.stale = now === undefined;
        r.retryAt = undefined;
      }
    }
    this.tell({ error: null });
  }

  private canTry(p: PlaylistInfo): boolean {
    if (isSpotifyMade(p) || isSpotifyMadeId(p.id)) return false;
    const no = this.refused.get(p.id);
    return !no || (this.ids.has(p.id) && no.snapshot !== this.ids.get(p.id)) || Date.now() - no.at > DAY_MS;
  }

  private upToDate(id: string): boolean {
    const s = this.saved.get(id);
    return !!s && s.snapshot === this.ids.get(id) && Date.now() - s.at < LONGEST_MS;
  }

  // ---- All playlists, in the background ----

  /** The songs of all playlists are wanted, also where they are not saved (web). */
  loadAll() {
    this.wantAll = true;
    this.fill();
  }

  private fill() {
    const all = this.store.SAVES_POOLS || this.wantAll;
    if (!all || this.filling || this.closed || !this.listAt) return;
    this.filling = this.readChanged();
  }

  private async readChanged(): Promise<void> {
    const tried = new Set<string>();
    const key = (id: string) => `${id} ${this.ids.get(id)}`;
    const todo = () => this.list.filter((p) => this.canTry(p) && !this.upToDate(p.id) && !tried.has(key(p.id)));
    let done = 0;
    let running = 0;
    let error: unknown = null;
    let stop = false;
    const show = () => this.tell({ progress: { done, total: done + running + todo().length } });
    const worker = async () => {
      for (;;) {
        const next = todo()[0];
        if (!next || stop || this.closed) return;
        tried.add(key(next.id));
        running++;
        show();
        const now = this.readings.get(next.id);
        const r = now && !now.done && !now.stale ? now : this.read(next.id, false);
        await r.finished;
        if (r.error && !refusal(r.error)) {
          error = r.error;
          // No connection, or too many requests: the others would fail as well.
          if (r.error instanceof SpotifyError && (r.error.status === 0 || r.error.status === 429)) stop = true;
        }
        running--;
        done++;
        show();
      }
    };
    await this.ready;
    do await Promise.all([worker(), worker()]);
    while (todo().length && !stop && !this.closed);
    this.filling = null;
    if (this.closed) return;
    const unsaved = this.list.some((p) => this.saved.get(p.id)?.unsaved);
    if (!error && !unsaved && this.list.every((p) => !this.canTry(p) || this.upToDate(p.id))) {
      this.checked = { at: this.listAt, user: this.user ?? undefined };
      this.writeIndex();
    } else this.retryLater();
    this.tell({ progress: null, ...(error ? { error } : {}) });
  }

  private retryLater() {
    clearTimeout(this.retry);
    if (this.closed) return;
    // In the background there is no hurry: coming back to the app checks as well.
    this.retry = setTimeout(() => this.active && void this.check(), RETRY_MS);
  }

  private async pause(r: Reading) {
    const until = Date.now() + (this.partyPlays ? PARTY_PAUSE_MS : PAUSE_MS);
    while (!r.urgent && Date.now() < until) await sleep(100);
  }

  // ---- The songs of one playlist ----

  get(id: string): Promise<Track[]> {
    const r = this.readings.get(id);
    if (r && (!r.stale || Date.now() < (r.retryAt ?? 0))) {
      r.urgent = true;
      const songs = r.done ? this.songs.get(id) : undefined;
      return songs ? Promise.resolve(songs) : r.songs;
    }
    return this.read(id, true).songs;
  }

  /** Everything is read again when needed next. */
  forget() {
    this.forcedAt = Date.now();
    this.offlineUntil = 0;
    for (const r of this.readings.values()) {
      r.stale = true;
      r.retryAt = undefined;
    }
  }

  /** The app changed this playlist in Spotify. */
  changed(id: string) {
    const r = this.readings.get(id);
    if (r) Object.assign(r, { stale: true, retryAt: undefined, snapshot: undefined, outdated: true });
    const s = this.saved.get(id);
    if (!s) return;
    this.saved.set(id, { ...s, snapshot: undefined });
    this.writeIndex();
  }

  /** The songs read last, from memory or the phone; null if there are none. */
  private async known(id: string): Promise<Track[] | null> {
    await this.ready;
    const have = this.songs.get(id);
    if (have) return have;
    const songs = await this.store.readPool(id);
    const since = this.songs.get(id);
    if (since) return since;
    if (songs) this.songs.set(id, songs);
    // Damaged.
    else if (this.saved.delete(id)) this.writeIndex();
    return songs;
  }

  /** The songs at hand of these playlists, without asking Spotify. */
  async allKnown(ids: string[]): Promise<Map<string, Track[]>> {
    const out = new Map<string, Track[]>();
    for (const id of ids) {
      const songs = await this.known(id);
      if (songs) out.set(id, songs);
    }
    this.tell();
    return out;
  }

  private read(id: string, urgent: boolean): Reading {
    const now = Date.now();
    const r: Reading = {
      songs: Promise.resolve([]),
      done: false,
      finished: Promise.resolve(),
      waiting: true,
      stale: false,
      urgent,
      outdated: false,
      at: now,
      lastPage: now,
    };
    this.readings.set(id, r);
    r.songs = new Promise<Track[]>((resolve, reject) => {
      r.finished = this.load(id, r, resolve)
        .then(resolve, (e) => {
          r.error = e;
          reject(e);
        })
        .finally(() => (r.done = true));
    });
    // Nobody may be waiting for it.
    r.songs.catch(() => undefined);
    return r;
  }

  /** early: gives whoever waits the songs read before, when Spotify doesn't answer. */
  private async load(id: string, r: Reading, early: (songs: Track[]) => void): Promise<Track[]> {
    const isCurrent = () => this.readings.get(id) === r && !this.closed;
    const before = await this.known(id);
    if (before && this.listing && Date.now() >= this.offlineUntil)
      await Promise.race([this.listing, sleep(CHECK_WAIT_MS)]);
    r.waiting = false;
    const saved = this.saved.get(id);
    if (before && saved) {
      const fresh = this.ids.get(id) !== undefined && this.upToDate(id) && saved.at >= this.forcedAt;
      if (fresh || Date.now() < this.offlineUntil) {
        r.snapshot = saved.snapshot;
        if (!fresh) Object.assign(r, { stale: true, retryAt: this.offlineUntil });
        return before;
      }
    }
    // The state before reading: see the class comment.
    r.snapshot = this.ids.get(id);
    r.lastPage = Date.now();
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      if (r.urgent && Date.now() - r.lastPage >= STALL_MS) early(before!);
      else waiting = setTimeout(look, 500);
    };
    if (before) look();
    try {
      const songs = await this.client.playlistTracks(id, async () => {
        r.lastPage = Date.now();
        await this.pause(r);
      });
      if (isCurrent()) await this.keep(id, r, songs);
      return songs;
    } catch (e) {
      if (!isCurrent()) {
        if (before) return before;
        throw e;
      }
      if (refusal(e)) {
        this.refused.set(id, { snapshot: this.ids.get(id), at: Date.now() });
        this.readings.delete(id);
        this.songs.delete(id);
        this.saved.delete(id);
        this.writeIndex();
        void this.store.forgetPool(id);
        this.on.onReadable(id, false);
        this.tell({ version: this.status.version + 1 });
        throw e;
      }
      r.error = e;
      if (!before) {
        this.readings.delete(id);
        throw e;
      }
      // No connection: the songs read before are better than none.
      Object.assign(r, { stale: true, retryAt: Date.now() + RETRY_MS, snapshot: saved?.snapshot });
      return before;
    } finally {
      clearTimeout(waiting);
    }
  }

  private async keep(id: string, r: Reading, songs: Track[]) {
    this.offlineUntil = 0;
    this.songs.set(id, songs);
    this.refused.delete(id);
    this.on.onReadable(id, true);
    const ok = await this.store.savePool(id, songs);
    // A newer reading may have finished while this one was being saved.
    if (this.readings.get(id) !== r) return;
    this.saved.set(id, {
      snapshot: r.outdated ? undefined : r.snapshot,
      at: Date.now(),
      ...(ok ? {} : { unsaved: true }),
    });
    this.writeIndex();
    this.tell({ version: this.status.version + 1 });
  }

  /** One at a time, and the latest state last. */
  private writeIndex() {
    if (this.closed) return;
    this.writeAgain = true;
    this.writing ??= (async () => {
      await this.ready;
      while (this.writeAgain) {
        this.writeAgain = false;
        await this.store.saveIndex({
          user: this.checked?.user,
          checkedAt: this.checked?.at,
          playlists: Object.fromEntries([...this.saved].filter(([, s]) => !s.unsaved)),
          refused: Object.fromEntries(this.refused),
        });
      }
      this.writing = null;
    })();
  }
}
