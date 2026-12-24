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
