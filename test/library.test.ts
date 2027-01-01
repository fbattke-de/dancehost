import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import type { Track } from '../src/engine/types';
import { formatWhen } from '../src/lib/format';
import { PlaylistLibrary, type PoolIndex } from '../src/lib/playlistLibrary';
import { SpotifyError, type PlaylistInfo } from '../src/lib/spotify';

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
const turn = async () => {
  for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r));
};
async function wait(ms: number) {
  await turn();
  for (let t = 0; t < ms; t += 100) {
    mock.timers.tick(100);
    await turn();
  }
}
const song = (id: string): Track => ({ uri: `u:${id}`, id, name: id, artists: ['A'], durationMs: 1 });
const offline = () => new SpotifyError('No connection', 0, 'NETWORK');

/** Spotify: each change of a playlist gives it a new id. */
class Spotify {
  lists = new Map<string, { rev: number; songs: string[]; owner: string }>();
  reads: string[] = [];
  overviews = 0;
  fail: Record<string, unknown> = {};
  /** Requests that don't come back until released. */
  hold: Record<string, Promise<void> | undefined> = {};
  set(id: string, songs: string[], owner = 'me') {
    this.lists.set(id, { rev: (this.lists.get(id)?.rev ?? 0) + 1, songs, owner });
  }
  client = {
    myPlaylists: async (): Promise<PlaylistInfo[]> => {
      this.overviews++;
      if (this.hold.overview) await this.hold.overview;
      if (this.fail.overview) throw this.fail.overview;
      return [...this.lists].map(([id, l]) => ({
        id,
        name: id,
        ownerId: l.owner,
        ownerName: l.owner,
        trackCount: l.songs.length,
        snapshotId: `${id}-${l.rev}`,
      }));
    },
    playlistTracks: async (id: string, beforePage?: () => Promise<void>) => {
      await beforePage?.();
      this.reads.push(id);
      const now = this.lists.get(id)?.songs ?? [];
      if (this.hold[id]) await this.hold[id];
      if (this.fail[id]) throw this.fail[id];
      return now.map(song);
    },
  };
}
/** The phone's files; they outlive the app. */
class Phone {
  SAVES_POOLS = true;
  files = new Map<string, string>();
  index: string | null = null;
  full = false;
  savePool = async (id: string, songs: Track[]) => {
    if (this.full) return false;
    this.files.set(id, JSON.stringify(songs));
    return true;
  };
  hasPool = (id: string) => this.files.has(id);
  readPool = async (id: string) => {
    try {
      return JSON.parse(this.files.get(id)!) as Track[];
    } catch {
      return null;
    }
  };
  forgetPool = async (id: string) => void this.files.delete(id);
  saveIndex = async (i: PoolIndex) => void (this.index = JSON.stringify(i));
  readIndex = async () => (this.index ? (JSON.parse(this.index) as PoolIndex) : null);
}
let spotify: Spotify;
let phone: Phone;
let lib: PlaylistLibrary;
let cached: PlaylistInfo[] = [];
function startApp() {
  lib?.close();
  lib = new PlaylistLibrary(
    spotify.client,
    { onPlaylists: (l) => void (cached = l), onReadable: () => undefined },
    phone,
  );
  lib.setList(cached);
}
const ids = async (id: string) => (await lib.get(id)).map((t) => t.id);
const status = () => lib.getStatus();

beforeEach(() => {
  spotify = new Spotify();
  phone = new Phone();
  cached = [];
  spotify.set('a', ['a1', 'a2']);
  spotify.set('b', ['b1']);
  startApp();
});

test('all playlists are saved; after that only changed ones are read, also after a restart', async () => {
  spotify.set('made', ['x'], 'spotify');
  await lib.check();
  await wait(3000);
  assert.deepEqual(spotify.reads.sort(), ['a', 'b'], 'not the one made by Spotify');
  assert.equal(status().missing, 0);
  spotify.reads = [];
  startApp();
  await lib.check();
  await wait(3000);
  assert.deepEqual(spotify.reads, []);
  assert.deepEqual(await ids('a'), ['a1', 'a2']);
  assert.deepEqual(spotify.reads, [], 'from the phone');

  spotify.set('b', ['b1', 'b2']);
  await lib.check();
  await wait(3000);
  assert.deepEqual(spotify.reads, ['b']);
  assert.deepEqual(await ids('b'), ['b1', 'b2'], 'no old songs in memory');
});

test('files of older versions are used offline and read again online', async () => {
  await lib.check();
  await wait(3000);
  phone.index = null;
  phone.files.set('a', JSON.stringify([song('old')]));
  spotify.fail.overview = offline();
  startApp();
  await lib.check();
  assert.equal(status().missing, 0);
  assert.equal(status().checkedAt, null);
  assert.deepEqual(await ids('a'), ['old']);
  spotify.fail = {};
  spotify.reads = [];
  await lib.check();
  await wait(3000);
  assert.deepEqual(spotify.reads.sort(), ['a', 'b']);
  assert.deepEqual(await ids('a'), ['a1', 'a2']);
});

test('a change while the songs are being read is noticed by the next check', async () => {
  let release!: () => void;
  spotify.hold.a = new Promise((r) => (release = r));
  await lib.check();
  await wait(1000);
  // The old songs are on their way when the playlist changes.
  spotify.set('a', ['new']);
  spotify.hold = {};
  release();
  await wait(2000);
  assert.deepEqual(await ids('a'), ['a1', 'a2']);
  startApp();
  await lib.check();
  await wait(3000);
  assert.deepEqual(await ids('a'), ['new']);
});

test('a check during a reading that is too old by then reads again', async () => {
  let release!: () => void;
  spotify.hold.a = new Promise((r) => (release = r));
  await lib.check();
  await wait(1000);
  spotify.set('a', ['new']);
  await lib.check();
  spotify.hold = {};
  release();
  await wait(3000);
  assert.deepEqual(await ids('a'), ['new']);
  assert.deepEqual(
    JSON.parse(phone.files.get('a')!).map((t: Track) => t.id),
    ['new'],
  );
});

test('the time moves on only when everything was read', async () => {
  const first = Date.now();
  await lib.check();
  await wait(3000);
  assert.equal(status().checkedAt, first);
  await wait(60_000);

  spotify.fail.overview = offline();
  await lib.check();
  await wait(1000);
  assert.equal(status().checkedAt, first, 'no connection');

  spotify.fail = { b: new SpotifyError('Bad gateway', 502) };
  spotify.set('a', ['a3']);
  spotify.set('b', ['b3']);
  await lib.check();
  await wait(3000);
  assert.equal(status().checkedAt, first, 'one playlist failed');
  assert.deepEqual(await ids('a'), ['a3']);
  assert.deepEqual(
    JSON.parse(phone.files.get('b')!).map((t: Track) => t.id),
    ['b1'],
    'keeps its old songs',
  );
  startApp();
  await wait(100);
  assert.equal(status().checkedAt, first, 'also after a restart');

  spotify.fail = {};
  const at = Date.now();
  await lib.check();
  await wait(3000);
  assert.equal(status().checkedAt, at);
  assert.deepEqual(await ids('b'), ['b3']);
});

test('after a failure it is tried again later by itself', async () => {
  spotify.fail.b = new SpotifyError('wait', 429);
  await lib.check();
  await wait(3000);
  assert.equal(status().missing, 1);
  spotify.fail = {};
  await wait(5 * 60_000);
  assert.equal(status().missing, 0);
  assert.ok(status().checkedAt);
});

test('no space on the phone: not claimed to be up to date', async () => {
  phone.full = true;
  await lib.check();
  await wait(3000);
  assert.equal(status().checkedAt, null);
  assert.deepEqual(await ids('a'), ['a1', 'a2']);
});

test('refused playlists are left alone until they change or the user asks', async () => {
  spotify.fail.b = new SpotifyError('Forbidden', 403);
  await lib.check();
  await wait(3000);
  assert.equal(status().missing, 0);
  assert.ok(status().checkedAt, 'nothing else to read');
  startApp();
  spotify.reads = [];
  await lib.check();
  await wait(3000);
  assert.deepEqual(spotify.reads, []);
  spotify.fail.overview = offline();
  await lib.refresh();
  assert.equal(status().missing, 0, 'still known to be refused');
  delete spotify.fail.overview;
  await lib.refresh();
  await wait(3000);
  assert.deepEqual(spotify.reads, ['b']);
});

test('a playlist the app changed is read again, also when a reading was under way', async () => {
  await lib.check();
  await wait(3000);
  spotify.reads = [];
  spotify.set('a', ['a1']);
  lib.changed('a');
  assert.deepEqual(await ids('a'), ['a1']);
  assert.deepEqual(spotify.reads, ['a']);

  let release!: () => void;
  spotify.hold.b = new Promise((r) => (release = r));
  lib.forget();
  const old = lib.get('b');
  await turn();
  spotify.set('b', ['b9']);
  lib.changed('b');
  spotify.hold = {};
  release();
  await old;
  assert.deepEqual(await ids('b'), ['b9']);
});

test('a party does not wait for a connection that hangs, and uses the saved songs', async () => {
  await lib.check();
  await wait(3000);
  startApp();
  spotify.hold.overview = new Promise(() => undefined);
  const at = Date.now();
  let took = 0;
  void lib
    .checkForParty()
    .then(() => lib.get('a'))
    .then(() => (took = Date.now() - at));
  await wait(6000);
  assert.ok(took > 0 && took <= 5000, `took ${took}`);

  // The list arrives, but the songs don't.
  startApp();
  spotify.hold = { a: new Promise(() => undefined) };
  spotify.set('a', ['a5']);
  await wait(11_000);
  await lib.checkForParty();
  let got: string[] = [];
  void ids('a').then((x) => (got = x));
  await wait(8000);
  assert.deepEqual(got, ['a1', 'a2']);
});

test('without a connection and without saved songs there is an error', async () => {
  spotify.fail = { overview: offline(), a: offline() };
  await lib.check();
  await assert.rejects(lib.get('a'), /No connection/);
  assert.equal(status().missing, 0, 'no playlists known');
});

test('checks are shared and not repeated at once', async () => {
  await Promise.all([lib.check(), lib.check(), lib.checkForParty()]);
  assert.equal(spotify.overviews, 1);
  await lib.check(30_000);
  assert.equal(spotify.overviews, 1);
  await lib.refresh();
  assert.equal(spotify.overviews, 2, 'the user asked');
  await wait(31_000);
  await lib.check(30_000);
  assert.equal(spotify.overviews, 3);
});

test('two at a time, slower while a party plays, at once for somebody who waits', async () => {
  for (let i = 0; i < 20; i++) spotify.set(`p${i}`, [`s${i}`]);
  lib.setPartyPlays(true);
  await lib.check();
  await wait(6500);
  assert.ok(spotify.reads.length <= 8, `${spotify.reads.length} in 6.5 s`);
  const at = Date.now();
  await ids('p19');
  assert.equal(Date.now(), at);
});

test('web: nothing is saved, songs are loaded when the search needs them', async () => {
  phone.SAVES_POOLS = false;
  phone.savePool = async () => true;
  startApp();
  await lib.check();
  await wait(3000);
  assert.deepEqual(spotify.reads, []);
  assert.equal(status().checkedAt, null);
  lib.loadAll();
  await wait(3000);
  assert.deepEqual(spotify.reads.sort(), ['a', 'b']);
  assert.ok(status().checkedAt);
});

test("another account's time is not shown", async () => {
  lib.setUser('me');
  await lib.check();
  await wait(3000);
  startApp();
  lib.setUser('you');
  await wait(100);
  assert.equal(status().checkedAt, null);
  lib.setUser('me');
  assert.ok(status().checkedAt);
});

test('the time in words', () => {
  const at = (d: number, h: number, m: number) => new Date(2027, 0, d, h, m).getTime();
  const now = at(10, 20, 0);
  assert.equal(formatWhen(at(10, 18, 40), now), 'today at 18:40');
  assert.equal(formatWhen(at(9, 9, 5), now), 'yesterday at 9:05');
  assert.match(formatWhen(at(5, 18, 40), now), /^on .*5.* at 18:40$/);
});
