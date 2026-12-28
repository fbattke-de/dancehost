import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { refreshToken } from '../src/lib/auth';
import { PlaylistIncomplete, playlistIdIn, SpotifyClient, SpotifyError } from '../src/lib/spotify';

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

/** A playlist that takes songs at its end; lost: so many adds arrive without an answer, down: so many get lost. */
function growing(ids: string[], { lost = 0, down = 0, refuse = 0 } = {}) {
  const now = [...ids];
  let adds = 0;
  answer = (_, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    if (init.method === 'POST') {
      adds++;
      if (refuse && adds === refuse) return json({ error: { message: 'No' } }, 403);
      if (down-- > 0) throw new Error('offline');
      const added = body.uris.map((u: string) => u.split(':')[2]);
      now.splice(body.position ?? now.length, 0, ...added);
      if (lost-- > 0) throw new Error('no answer');
    } else if (init.method === 'DELETE') {
      const gone = body.items.map((i: { uri: string }) => i.uri.split(':')[2]);
      for (let i = now.length; i--;) if (gone.includes(now[i])) now.splice(i, 1);
    } else return json({ items: now.map((id) => ({ item: { id } })), next: null });
    return json({});
  };
  return now;
}
/** Runs a request while time passes. */
async function passing<T>(p: Promise<T>): Promise<T> {
  let over = false;
  const done = () => void (over = true);
  p.then(done, done);
  while (!over) {
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(500);
  }
  return p;
}
const numbers = Array.from({ length: 250 }, (_, i) => `n${i}`);

test('songs are added at the end in batches of 100', async () => {
  const now = growing(['old']);
  await client().addSongs('p', numbers, {}, ['old']);
  assert.deepEqual(now, ['old', ...numbers]);
  assert.equal(sent.filter((s) => s.startsWith('POST')).length, 3);
});

test('songs that arrived without an answer are not added twice', async () => {
  const now = growing(['old'], { lost: 1 });
  await passing(client().addSongs('p', numbers, {}, ['old']));
  assert.deepEqual(now, ['old', ...numbers]);
  const again = growing(['old', 'n1'], { down: 1 });
  await passing(client().addSongs('p', ['n1', 'n2'], { n1: 1 }, ['old', 'n1']));
  assert.deepEqual(again, ['old', 'n1', 'n1', 'n2'], 'one more copy of a song that was there');
});

test('after a refusal, trying again adds only the rest', async () => {
  const now = growing([], { refuse: 2 });
  await assert.rejects(client().addSongs('p', numbers, {}, []), SpotifyError);
  assert.equal(now.length, 100);
  await client().addSongs('p', numbers, {}, now);
  assert.deepEqual(now, numbers);
});

test('taking added songs out leaves the copies that were there before', async () => {
  const now = growing(['a', 'b', 'c', 'x', 'b']);
  await client().takeOut('p', ['x', 'b', 'gone'], { b: 1 });
  assert.deepEqual(now, ['a', 'b', 'c']);
});

test('all rows of a playlist: greyed-out songs and local files are marked, playlistTracks leaves them out', async () => {
  const t = (id: string, extra = {}) => ({
    type: 'track',
    id,
    uri: `spotify:track:${id}`,
    name: id,
    artists: [],
    ...extra,
  });
  const local = {
    type: 'track',
    id: null,
    uri: 'spotify:local:x',
    name: 'File',
    is_local: true,
    artists: [{ name: 'A' }],
  };
  answer = () =>
    json({ items: [{ item: t('a') }, { item: t('b', { is_playable: false }) }, { item: local }, { item: null }] });
  const rows = await client().playlistRows('p');
  assert.deepEqual(
    rows.map((r) => [r.track.name, r.playable]),
    [
      ['a', true],
      ['b', false],
      ['File', false],
    ],
  );
  assert.deepEqual(
    (await client().playlistTracks('p')).map((x) => x.id),
    ['a'],
  );
});

test('playlist links and URIs are recognized', () => {
  const id = '3cEYpjA9oz9GiPac4AsH4n';
  for (const text of [
    `https://open.spotify.com/playlist/${id}`,
    ` https://open.spotify.com/intl-de/playlist/${id}?si=abc123&pi=x `,
    `open.spotify.com/playlist/${id}/`,
    `https://open.spotify.com/user/zoe/playlist/${id}`,
    `spotify:playlist:${id}`,
  ])
    assert.equal(playlistIdIn(text), id, text);
  for (const text of ['swing social', `https://open.spotify.com/track/${id}`, `https://evil.com/playlist/${id}`, id])
    assert.equal(playlistIdIn(text), null, text);
});
