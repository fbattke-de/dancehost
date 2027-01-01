import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { mock } from 'node:test';
import * as P from '../src/engine/party';
import type { Track } from '../src/engine/types';
import { SpotifyError } from '../src/lib/spotify';
import { AuthContext } from '../src/state/auth';
import { DataContext } from '../src/state/data';
import { PartyProvider, useParty } from '../src/state/party';
import { device, resetDevice } from './stubs';

/** Every simulated song is this long. */
export const SONG = 60_000;
const START = 1_800_000_000_000;

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START });
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const turn = () => new Promise<void>((r) => setImmediate(r));
export async function settle() {
  for (let i = 0; i < 5; i++) await turn();
}
/** Lets time pass (in steps of 50 ms, so timers fire in order and answers arrive in between). */
export async function wait(ms: number) {
  const step = 50;
  for (let t = 0; t < ms; t += step) {
    await act(async () => {
      mock.timers.tick(Math.min(step, ms - t));
      await turn();
      await turn();
    });
  }
  await act(settle);
}
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const song = (list: string, n: number): Track => ({
  uri: `spotify:track:${list}${n}`,
  id: `${list}${n}`,
  name: `Song ${list}${n}`,
  artists: [`Artist ${list}${n}`],
  durationMs: SONG,
});
const id = (uri: string | null) => uri?.split(':')[2] ?? null;

/** Spotify: plays a song, has a queue, and goes on with autoplay when nothing is queued. */
export class FakeSpotify {
  uri: string | null = null;
  playing = false;
  /** Songs waiting in the queue. Playing a song directly doesn't clear it. */
  queued: string[] = [];
  /** Autoplay: what plays when the queue is empty (off: Spotify stops at the end of the song). */
  autoplay = true;
  /** The queue request lists the autoplay songs too, after the queued ones. */
  listsAutoplay = false;
  /** The most songs the queue request lists. */
  listMax = Infinity;
  /** With nothing else to list, the queue request gives the song started last ten times (as Spotify does). */
  listsContext = false;
  private context: string | null = null;
  /** Every song that started, in order. */
  started: string[] = [];
  /** The same with the time. */
  starts: { id: string; at: number }[] = [];
  /** How long each song was heard (ms). */
  heard: Record<string, number> = {};
  /** The phone's media sound is off, and how long each song was really audible (ms). */
  muted = false;
  audible: Record<string, number> = {};
  setMuted(on: boolean) {
    this.catchUp();
    this.muted = on;
  }
  /** Commands received: play, queue, pause, resume. */
  commands: string[] = [];
  checks = 0;
  /** Makes the next commands or requests of this name fail (how often) or take longer (ms). */
  fail: Record<string, number> = {};
  slow: Record<string, number> = {};
  error: Error = new SpotifyError('Bad gateway', 502);
  private pos = 0;
  private at = Date.now();
  private auto = 0;

  /** Seconds into the song now. */
  get position() {
    this.catchUp();
    return this.pos;
  }
  get now() {
    this.catchUp();
    return id(this.uri);
  }
  private autoplaySong = (n: number) => `spotify:track:autoplay${n}`;
  private begin(uri: string, at = Date.now()) {
    this.uri = uri;
    this.pos = 0;
    this.started.push(id(uri)!);
    this.starts.push({ id: id(uri)!, at });
  }
  private catchUp() {
    const now = Date.now();
    while (this.playing) {
      const left = SONG - this.pos;
      const name = id(this.uri)!;
      this.heard[name] = (this.heard[name] ?? 0) + Math.min(left, now - this.at);
      if (!this.muted) this.audible[name] = (this.audible[name] ?? 0) + Math.min(left, now - this.at);
      if (now - this.at < left) {
        this.pos += now - this.at;
        break;
      }
      this.at += left;
      const next = this.queued.shift() ?? (this.autoplay ? this.autoplaySong(this.auto++) : null);
      if (next) this.begin(next, this.at);
      else {
        this.pos = SONG;
        this.playing = false;
      }
    }
    this.at = now;
  }
  private async call(name: string) {
    if (this.slow[name]) await delay(this.slow[name]);
    if ((this.fail[name] ?? 0) > 0) {
      this.fail[name]--;
      throw this.error;
    }
    this.catchUp();
  }
  /** The user does something in the Spotify app itself. */
  userPauses() {
    this.catchUp();
    this.playing = false;
  }
  userSeeks(ms: number) {
    this.catchUp();
    this.pos = ms;
  }
  userPlays(uri: string) {
    this.catchUp();
    this.begin(uri);
    this.playing = true;
  }

  client = {
    playback: async () => {
      this.checks++;
      await this.call('playback');
      return this.uri
        ? {
            isPlaying: this.playing,
            progressMs: this.pos,
            trackUri: this.uri,
            durationMs: SONG,
            device: { id: 'phone', name: 'Phone', type: 'Smartphone', isActive: true },
          }
        : null;
    },
    play: async (uri: string, _device?: string, positionMs = 0) => {
      this.commands.push(`play ${id(uri)}`);
      await this.call('play');
      this.begin(uri);
      this.context = uri;
      this.pos = positionMs;
      this.playing = true;
    },
    resume: async () => {
      this.commands.push('resume');
      await this.call('resume');
      this.playing = true;
    },
    pause: async () => {
      this.commands.push('pause');
      await this.call('pause');
      this.playing = false;
    },
    next: async () => {
      this.commands.push('next');
      await this.call('next');
      this.begin(this.queued.shift() ?? this.autoplaySong(this.auto++));
      this.playing = true;
    },
    queue: async (uri: string) => {
      this.commands.push(`queue ${id(uri)}`);
      await this.call('queue');
      this.queued.push(uri);
    },
    upcoming: async () => {
      await this.call('upcoming');
      if (this.listsContext && this.context) return [...this.queued, ...Array(10).fill(this.context)];
      const auto = this.listsAutoplay ? Array.from({ length: 10 }, (_, i) => this.autoplaySong(this.auto + i)) : [];
      return [...this.queued, ...auto].slice(0, this.listMax);
    },
    seek: async (ms: number) => {
      this.commands.push(`seek ${Math.round(ms / 1000)}`);
      await this.call('seek');
      this.pos = ms;
    },
    devices: async () => [],
    transfer: async () => undefined,
    accessToken: async () => 'token',
    createPlaylistWithTracks: async (..._: any[]): Promise<{ id: string; url?: string }> => {
      await this.call('save');
      return { id: 'saved', url: 'https://saved' };
    },
  };
}

export interface App {
  spotify: FakeSpotify;
  /** What the screens get from useParty(). */
  readonly party: ReturnType<typeof useParty>;
  /** The mixes, settings and playlists; change them before the step that needs them. */
  data: any;
  /** How long loading a playlist takes, and whether it fails. */
  lists: { delay: number; fail: boolean; loads: string[]; songs: Record<string, Track[]> };
  /** Renders since the start. */
  renders: number;
  /** Id of the current song of the open party. */
  current(): string | null;
  /** Ids of the songs still to come, in order. */
  upcoming(): string[];
  /** A new party with songs from this mix. */
  create(name: string, mix?: string | null, planMs?: number): Promise<void>;
  /** Calls something and lets it finish what it can right away. */
  do(fn: () => unknown): Promise<void>;
  close(): Promise<void>;
}

const mix = (name: string, playlist: string, extra = {}) => ({
  id: name,
  name,
  entries: [{ playlistId: playlist, playlistName: playlist, percent: 100, ...extra }],
});
export const use = (name: string) => ({ kind: 'ruleset' as const, id: name });

let open: App | null = null;

/** Starts the app, logged in, with two mixes (A from playlist a, B from playlist b). */
export async function startApp(opts: { keepDevice?: boolean; spotify?: FakeSpotify } = {}): Promise<App> {
  await open?.close();
  if (!opts.keepDevice) resetDevice();
  const spotify = opts.spotify ?? new FakeSpotify();
  const lists: App['lists'] = {
    delay: 0,
    fail: false,
    loads: [],
    songs: {
      a: Array.from({ length: 40 }, (_, i) => song('a', i)),
      b: Array.from({ length: 40 }, (_, i) => song('b', i)),
    },
  };
  const pools = new Map<string, Track[]>();
  const data: any = {
    loaded: true,
    rulesets: [mix('A', 'a'), mix('B', 'b'), mix('Slow A', 'a', { bpmMin: 60, bpmMax: 100 })],
    structures: [],
    blends: [],
    playlists: [],
    settings: { backupPlaylistId: null, lookahead: 5, prefetchNext: true, artistSpacing: 1 },
    playlistName: (x: string) => x,
    tagsOf: () => [],
    clearPools: () => pools.clear(),
    checkForParty: async () => pools.clear(),
    setPartyPlays: () => undefined,
    getPool: async (x: string) => {
      const have = pools.get(x);
      if (have) return have;
      lists.loads.push(x);
      if (lists.delay) await delay(lists.delay);
      if (lists.fail) throw new SpotifyError('No connection', 0, 'NETWORK');
      pools.set(x, lists.songs[x]);
      return lists.songs[x];
    },
  };
  const auth: any = { client: spotify.client, loggedIn: true, clientId: 'client' };
  let value: ReturnType<typeof useParty>;
  const Screen = () => {
    value = useParty();
    app.renders++;
    return null;
  };
  let tree: ReturnType<typeof TestRenderer.create>;
  const app: App = {
    spotify,
    get party() {
      return value;
    },
    data,
    lists,
    renders: 0,
    current: () => P.currentItem(value.party)?.track.id ?? null,
    upcoming: () => P.upcomingItems(value.party).map((i) => i.track.id),
    create: async (name, m = 'A', planMs) => {
      await app.do(() => value.createParty(name, m ? use(m) : null, planMs ?? null));
      await wait(100);
    },
    do: async (fn) => {
      await act(async () => {
        void fn();
        await settle();
      });
    },
    close: async () => {
      if (open !== app) return;
      open = null;
      await act(async () => tree.unmount());
      await wait(500);
    },
  };
  open = app;
  await act(async () => {
    tree = TestRenderer.create(
      <AuthContext.Provider value={auth}>
        <DataContext.Provider value={data}>
          <PartyProvider>
            <Screen />
          </PartyProvider>
        </DataContext.Provider>
      </AuthContext.Provider>,
    );
    await settle();
  });
  await wait(200);
  return app;
}
export { device };
