import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { refreshToken } from '../src/lib/auth';
import { PlaylistIncomplete, SpotifyClient, SpotifyError } from '../src/lib/spotify';

type Answer = (url: string, init: any) => Response | Promise<Response>;
let answer: Answer;
let sent: string[] = [];
const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
  sent = [];
  globalThis.fetch = (async (url: any, init: any = {}) => {
    sent.push(`${init.method ?? 'GET'} ${String(url).replace(/^https:\/\/[^/]+(\/v1)?/, '')}`);
    return answer(String(url), init);
  }) as typeof fetch;
});
const client = () =>
  new SpotifyClient(
    async () => 'token',
    async () => null,
  );
const uris = Array.from({ length: 150 }, (_, i) => `spotify:track:${i}`);

test('a long wait asked for by Spotify is respected, separately for playback and the rest', async () => {
  const c = client();
  answer = (url) => (url.includes('/me/player') ? json({}, 429, { 'Retry-After': '120' }) : json({ items: [] }));
  const limited = (e: unknown) => e instanceof SpotifyError && e.reason === 'RATE_LIMIT';
  await assert.rejects(c.playback(), limited);
  await assert.rejects(c.playback(), limited);
  assert.equal(sent.length, 1, 'nothing is sent during the wait');
  answer = () => json({ devices: [] });
  mock.timers.tick(121_000);
  await c.devices();
  assert.equal(sent.length, 2);
});

test('a playlist saved only in part is completed, not made twice', async () => {
  const c = client();
  let posts = 0;
  answer = (_, init) => {
    if (init.method === 'POST' && ++posts === 3) return json({ error: { message: 'Oops' } }, 400);
    return json({ id: 'p1', external_urls: { spotify: 'https://p1' } });
  };
  const half = await c.createPlaylistWithTracks('N', 'D', uris).then(
    () => null,
    (e) => e,
  );
  assert.ok(half instanceof PlaylistIncomplete);
  sent = [];
  answer = () => json({});
  const done = await c.createPlaylistWithTracks('N', 'D', uris, false, half.playlist);
  assert.deepEqual(sent, ['PUT /playlists/p1/items', 'POST /playlists/p1/items']);
  assert.equal(done.id, 'p1');
});

test('a token renewal without an answer gives up', async () => {
  answer = (_, init) =>
    new Promise((_res, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const p = refreshToken({ accessToken: 'a', refreshToken: 'r', expiresAt: 0 } as any);
  const failed = assert.rejects(p);
  mock.timers.tick(21_000);
  await failed;
});

/** A playlist at Spotify: removing takes out every copy of a link, as Spotify does. */
function playlist(ids: (string | null)[], failAdds = 0) {
  const now = [...ids];
  answer = (_, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    if (init.method === 'DELETE') {
      const gone = body.items.map((i: { uri: string }) => i.uri.split(':')[2]);
      for (let i = now.length; i--;) if (gone.includes(now[i])) now.splice(i, 1);
    } else if (init.method === 'POST') {
      if (failAdds-- > 0) return json({ error: { message: 'Oops' } }, 500);
      now.splice(body.position, 0, body.uris[0].split(':')[2]);
    } else return json({ items: now.map((id) => ({ item: id ? { id } : null })), next: null });
    return json({ snapshot_id: 's' });
  };
  return now;
}

test('removing copies leaves the kept song in its place, once', async () => {
  const other = playlist(['a', 'keep', 'x', 'b']);
  await client().removeCopies('p', ['x'], 'keep');
  assert.deepEqual(other, ['a', 'keep', 'b']);
  assert.ok(!sent.some((s) => s.startsWith('POST')), 'nothing is added when the kept song is there once');
  // Songs that can't be read (null) count for the position too.
  const doubled = playlist(['x', null, 'keep', 'b', 'keep']);
  await client().removeCopies('p', ['x'], 'keep');
  assert.deepEqual(doubled, [null, 'keep', 'b']);
});

test('a kept song that has to be put back is tried again', async () => {
  const now = playlist(['keep', 'b', 'keep'], 1);
  const job = client().removeCopies('p', [], 'keep');
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(200);
  }
  await job;
  assert.deepEqual(now, ['keep', 'b']);
});

test('nothing is removed when the song to keep is no longer in the playlist', async () => {
  const now = playlist(['x', 'b']);
  await assert.rejects(client().removeCopies('p', ['x'], 'keep'), /Check again/);
  assert.deepEqual(now, ['x', 'b']);
});

test('removed copies go back to their places', async () => {
  const start = ['a', 'x', null, 'keep', 'b', 'x', 'keep'];
  const now = playlist(start);
  const undo = await client().removeCopies('p', ['x'], 'keep');
  assert.deepEqual(now, ['a', null, 'keep', 'b']);
  await client().restoreCopies(undo);
  assert.deepEqual(now, start);
  await client().restoreCopies(undo);
  assert.deepEqual(now, start, 'nothing is added twice');
});

test('in a playlist changed since, a removed song goes behind the one it followed', async () => {
  const now = playlist(['a', 'b', 'x', 'c']);
  const undo = await client().removeCopies('p', ['x']);
  now.splice(0, now.length, 'new', 'c', 'b');
  await client().restoreCopies(undo);
  assert.deepEqual(now, ['new', 'c', 'b', 'x']);
});

test('putting copies back is tried again without adding one twice', async () => {
  const start = ['x', 'a', 'x', 'b'];
  const now = playlist(start, 1);
  const undo = await client().removeCopies('p', ['x']);
  const job = client().restoreCopies(undo);
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(200);
  }
  await job;
  assert.deepEqual(now, start);
});
