import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as P from '../src/engine/party';
import { runUndo } from '../src/state/undo';
import { device, song, SONG, startApp, use, wait } from './sim';

const S = 1000;

// ---- Playing a party ----

test('a party plays song after song, each queued in Spotify ahead of time', async () => {
  const app = await startApp();
  await app.create('Party');
  const [first, second, third] = app.upcoming();
  await app.do(app.party.play);
  assert.equal(app.spotify.now, first);
  await wait(7 * S);
  assert.deepEqual(app.spotify.queued, [], 'nothing is queued in the first seconds');
  await wait(8 * S);
  assert.deepEqual(app.spotify.queued, [`spotify:track:${second}`]);
  await wait(2 * SONG);
  assert.deepEqual(app.spotify.started, [first, second, third]);
  assert.equal(app.current(), third);
  assert.ok(app.upcoming().length >= 5, 'auto songs are filled up again');
  assert.equal(P.playedTracks(app.party.party).length, 2);
});

test('with early queueing off, the app starts each song itself, just before the end', async () => {
  const app = await startApp();
  app.data.settings.prefetchNext = false;
  await app.create('Party');
  const [first, second, third] = app.upcoming();
  await app.do(app.party.play);
  await wait(2 * SONG + 5 * S);
  assert.deepEqual(app.spotify.started, [first, second, third], 'autoplay never gets a chance');
  assert.ok(!app.spotify.commands.some((c) => c.startsWith('queue')));
});

test('a song waiting in the Spotify queue never plays instead of the party', async () => {
  const app = await startApp();
  await app.create('Party');
  const [first, second, third] = app.upcoming();
  app.spotify.queued = ['spotify:track:friend'];
  await app.do(app.party.play);
  await wait(2 * SONG + 5 * S);
  assert.deepEqual(
    app.spotify.started.filter((x) => x !== 'friend'),
    [first, second, third],
  );
  assert.equal(app.spotify.now, third);
});

test('skip and play now start the right song at once', async () => {
  const app = await startApp();
  await app.create('Party');
  const [, second, third, fourth] = app.upcoming();
  await app.do(app.party.play);
  await wait(12 * S);
  await app.do(app.party.skip);
  await wait(100);
  assert.equal(app.spotify.now, second);
  const key = app.party.party.auto.find((i) => i.track.id === fourth)!.key;
  await app.do(() => app.party.playNow(key));
  await wait(100);
  assert.equal(app.spotify.now, fourth);
  assert.equal(app.current(), fourth);
  assert.equal(app.upcoming()[0], third, 'songs jumped over play afterwards');
});

test('pause and play go on where the song was', async () => {
  const app = await startApp();
  await app.create('Party');
  const [first] = app.upcoming();
  await app.do(app.party.play);
  await wait(20 * S);
  await app.do(app.party.pause);
  await wait(30 * S);
  assert.equal(app.spotify.playing, false);
  await app.do(app.party.play);
  await wait(2 * S);
  assert.equal(app.spotify.now, first);
  assert.ok(app.spotify.position > 20 * S && app.spotify.position < 24 * S);
  assert.deepEqual(app.spotify.started, [first]);
});

test('restart plays the song again from the start and does not count as its end', async () => {
  const app = await startApp();
  await app.create('Party');
  const [first] = app.upcoming();
  await app.do(app.party.play);
  await wait(57 * S);
  await app.do(app.party.restart);
  await wait(10 * S);
  assert.equal(app.current(), first);
  assert.deepEqual(app.spotify.started, [first, first]);
});

test('manual songs play before auto songs, added while playing too', async () => {
  const app = await startApp();
  await app.create('Party');
  const [first, second] = app.upcoming();
  await app.do(app.party.play);
  await wait(3 * S);
  await app.do(() => app.party.addSong(song('m', 1)));
  await wait(2 * SONG);
  assert.deepEqual(app.spotify.started, [first, 'm1', second]);
});

test('a next song changed after it was queued is not played', async () => {
  const app = await startApp();
  await app.create('Party');
  const [first, second] = app.upcoming();
  await app.do(app.party.play);
  await wait(15 * S);
  assert.equal(app.spotify.queued.length, 1);
  await app.do(() => app.party.replaceAuto(app.party.party.auto[0].key));
  const now = app.upcoming()[0];
  assert.notEqual(now, second);
  await wait(SONG);
  assert.equal(app.spotify.now, now);
  assert.deepEqual(
    app.spotify.started.filter((x) => x !== second),
    [first, now],
  );
});

test('adding the next song by hand, when it already waits in the queue, plays it once', async () => {
  const app = await startApp();
  await app.create('Party');
  const [first, second] = app.upcoming();
  await app.do(app.party.play);
  await wait(15 * S);
  assert.equal(app.spotify.queued.length, 1);
  await app.do(() => app.party.addSong(app.party.party.auto[0].track));
  assert.equal(app.party.party.manual[1].track.id, second);
  const third = app.upcoming()[1];
  assert.notEqual(third, second);
  await wait(2 * SONG);
  assert.deepEqual(app.spotify.started, [first, second, third]);
});

test('end party: stops after the chosen number of songs, and play goes on afterwards', async () => {
  const app = await startApp();
  await app.create('Party');
  const [first, second, third] = app.upcoming();
  await app.do(app.party.play);
  await app.do(() => app.party.setEndAfter(1));
  await wait(3 * SONG);
  assert.deepEqual(app.spotify.started, [first, second]);
  assert.equal(app.spotify.playing, false);
  assert.equal(app.party.ended, true);
  await app.do(app.party.play);
  await wait(2 * S);
  assert.equal(app.spotify.now, third);
});

test('the app catches up after its checks stopped for a while', async () => {
  const app = await startApp();
  await app.create('Party');
  const [first, second] = app.upcoming();
  await app.do(app.party.play);
  await wait(20 * S);
  app.spotify.fail.playback = 40;
  await wait(50 * S);
  assert.equal(app.party.connectionLost, true);
  app.spotify.fail.playback = 0;
  await wait(5 * S);
  assert.equal(app.party.connectionLost, false);
  assert.deepEqual(app.spotify.started, [first, second]);
  assert.equal(app.current(), second);
});

test('with Autoplay songs in the queue list, the next song is still queued early', async () => {
  const app = await startApp();
  app.spotify.listsAutoplay = true;
  await app.create('Party');
  const [first, second, third] = app.upcoming();
  await app.do(app.party.play);
  await wait(15 * S);
  assert.deepEqual(app.spotify.queued, [`spotify:track:${second}`]);
  await wait(2 * SONG);
  assert.deepEqual(app.spotify.started, [first, second, third]);
  const queues = app.spotify.commands.filter((c) => c.startsWith('queue'));
  assert.equal(new Set(queues).size, queues.length, 'no song is queued twice');
});

test('skipping to the queued song takes it out of the queue, and the one after it is queued', async () => {
  for (const listsAutoplay of [false, true]) {
    const app = await startApp();
    app.spotify.listsAutoplay = listsAutoplay;
    await app.create('Party');
    const [first, second, third] = app.upcoming();
    await app.do(app.party.play);
    await wait(15 * S);
    await app.do(app.party.skip);
    await wait(2 * S);
    assert.equal(app.spotify.now, second);
    assert.deepEqual(app.spotify.queued, [], 'no copy stays behind');
    await wait(12 * S);
    assert.deepEqual(app.spotify.queued, [`spotify:track:${third}`]);
    assert.deepEqual(app.spotify.started, [first, second]);
  }
});

test('skip starts the song directly when Spotify does not go on to the queued one', async () => {
  const app = await startApp();
  await app.create('Party');
  const [, second] = app.upcoming();
  await app.do(app.party.play);
  await wait(15 * S);
  app.spotify.fail.next = 1;
  await app.do(app.party.skip);
  await wait(3 * S);
  assert.equal(app.spotify.now, second);
  assert.equal(app.current(), second);
});

test('a slow playlist does not hold up play and skip', async () => {
  let app = await startApp();
  await app.create('Party');
  await wait(2 * S);
  await app.close();
  app = await startApp({ keepDevice: true });
  assert.deepEqual(app.lists.loads, ['a'], 'loading starts when the app opens the party');
  await app.close();
  app = await startApp({ keepDevice: true });
  app.data.clearPools();
  app.lists.delay = 30 * S;
  const [first, second] = app.upcoming();
  await app.do(app.party.play);
  await wait(500);
  assert.equal(app.spotify.now, first);
  await wait(2 * S);
  await app.do(app.party.skip);
  await wait(500);
  assert.equal(app.spotify.now, second);
  await wait(32 * S);
  assert.equal(app.upcoming().length, 5);
});

// ---- Songs that don't belong in Spotify's queue ----

/** Each request takes a moment, as on a real connection. */
const slowNetwork = (app: Awaited<ReturnType<typeof startApp>>) =>
  Object.assign(app.spotify.slow, { upcoming: 150, next: 100, queue: 100, play: 150, playback: 100 });
const heardOf = (app: Awaited<ReturnType<typeof startApp>>, name: string) => app.spotify.heard[name] ?? 0;
const nexts = (app: Awaited<ReturnType<typeof startApp>>) => app.spotify.commands.filter((c) => c === 'next').length;

test('starting a party clears the songs waiting in the Spotify queue', async () => {
  for (const listsAutoplay of [false, true]) {
    const app = await startApp();
    slowNetwork(app);
    app.spotify.listsAutoplay = listsAutoplay;
    await app.create('Party');
    const [first, second, third] = app.upcoming();
    app.spotify.queued = ['x', 'y', 'z'].map((n) => `spotify:track:${n}`);
    await app.do(app.party.play);
    await wait(4 * S);
    assert.equal(app.spotify.now, first);
    assert.deepEqual(app.spotify.queued, []);
    for (const n of ['x', 'y', 'z']) assert.ok(heardOf(app, n) <= 300, `${n} was heard for ${heardOf(app, n)} ms`);
    assert.equal(nexts(app), 4);
    await wait(2 * SONG);
    assert.deepEqual(app.spotify.started.slice(3), [first, second, third]);
  }
});

test('songs queued in Spotify during a party are passed at the song change', async () => {
  const app = await startApp();
  slowNetwork(app);
  app.spotify.listsAutoplay = true;
  await app.create('Party');
  const [first, second, third, fourth] = app.upcoming();
  await app.do(app.party.play);
  await wait(4 * S);
  app.spotify.queued.push('spotify:track:x', 'spotify:track:y');
  await wait(20 * S);
  app.spotify.queued.push('spotify:track:late');
  await wait(3 * SONG);
  assert.deepEqual(
    app.spotify.started.filter((n) => !['x', 'y', 'late'].includes(n)),
    [first, second, third, fourth],
  );
  for (const n of ['x', 'y', 'late']) assert.ok(heardOf(app, n) <= 400, `${n} was heard for ${heardOf(app, n)} ms`);
  assert.deepEqual(app.spotify.queued.length <= 1, true);
});

test('Autoplay songs in the list never cause skipping', async () => {
  const app = await startApp();
  slowNetwork(app);
  app.spotify.listsAutoplay = true;
  await app.create('Party');
  await app.do(app.party.play);
  await wait(4 * SONG);
  assert.ok(nexts(app) <= 1, `${nexts(app)} skips`); // One to start: the queue list wasn't empty.
  assert.ok(app.spotify.started.every((n) => n.startsWith('a') && !n.startsWith('autoplay')));
});

test('the current song listed ten times (as Spotify does) does not stop early queueing', async () => {
  const app = await startApp();
  slowNetwork(app);
  app.spotify.listsContext = true;
  await app.create('Party');
  const [first, second, third] = app.upcoming();
  await app.do(app.party.play);
  await wait(15 * S);
  assert.deepEqual(app.spotify.queued, [`spotify:track:${second}`]);
  await app.do(app.party.skip);
  await wait(15 * S);
  assert.deepEqual(app.spotify.queued, [`spotify:track:${third}`]);
  assert.deepEqual(app.spotify.started, [first, second]);
  assert.equal(nexts(app), 1);
});

test('skips that arrive only after the song ended do not go one song too far', async () => {
  for (const next of [100, 400, 900]) {
    const app = await startApp();
    slowNetwork(app);
    app.spotify.slow.next = next;
    app.spotify.listsContext = true;
    await app.create('Party');
    const [first, second] = app.upcoming();
    await app.do(app.party.play);
    await wait(4 * S);
    app.spotify.queued.push('spotify:track:x', 'spotify:track:y');
    await wait(66 * S);
    assert.deepEqual(app.spotify.started, [first, 'x', 'y', second], `with ${next} ms per skip`);
  }
});

test('a copy of the current song left in the queue does not play again', async () => {
  const app = await startApp();
  slowNetwork(app);
  await app.create('Party');
  const [first, second, third] = app.upcoming();
  await app.do(app.party.play);
  await wait(3 * S);
  app.spotify.queued = [`spotify:track:${first}`];
  await wait(2 * SONG + 5 * S);
  assert.ok(heardOf(app, first) <= SONG + 400);
  assert.equal(app.spotify.now, third);
  assert.ok(heardOf(app, second) >= SONG - 1000);
});

test('the same song twice in a row plays twice', async () => {
  const app = await startApp();
  await app.create('Party', null);
  await app.do(() => app.party.addSong(song('m', 1)));
  await app.do(() => app.party.addSong(song('m', 1)));
  await app.do(() => app.party.addSong(song('m', 2)));
  await app.do(app.party.play);
  await wait(2 * SONG + 5 * S);
  assert.deepEqual(app.spotify.started, ['m1', 'm1', 'm2']);
});

test('more waiting songs than Spotify lists: the party still plays the right songs', async () => {
  const app = await startApp();
  slowNetwork(app);
  app.spotify.listMax = 20;
  await app.create('Party');
  const [first, second, third] = app.upcoming();
  app.spotify.queued = Array.from({ length: 30 }, (_, i) => `spotify:track:x${i}`);
  await app.do(app.party.play);
  await wait(6 * S);
  assert.equal(app.spotify.now, first);
  await wait(2 * SONG);
  assert.deepEqual(
    app.spotify.started.filter((n) => !n.startsWith('x')),
    [first, second, third],
  );
});

test('a next song that changed after it was queued leaves nothing behind', async () => {
  const app = await startApp();
  slowNetwork(app);
  await app.create('Party');
  const [first, second] = app.upcoming();
  await app.do(app.party.play);
  await wait(15 * S);
  await app.do(() => app.party.replaceAuto(app.party.party.auto[0].key));
  const now = app.upcoming()[0];
  await wait(50 * S);
  assert.equal(app.spotify.now, now);
  assert.ok(heardOf(app, second) <= 300);
  assert.deepEqual(app.spotify.queued, []);
  assert.ok(heardOf(app, first) >= SONG - 1000);
});

test('after a restart of the app without internet, a song it left in the queue is still passed', async () => {
  const app = await startApp();
  const offline = (a: typeof app) => (a.spotify.fail.upcoming = Infinity);
  offline(app);
  await app.create('Party');
  await app.do(app.party.play);
  await wait(15 * S);
  await app.do(() => app.party.addSong(song('m', 1)));
  await wait(S);
  const [, after] = app.upcoming();
  await app.close();
  const again = await startApp({ keepDevice: true, spotify: app.spotify });
  await wait(2 * SONG);
  assert.equal(again.current(), after);
  assert.equal(again.spotify.now, after);
  assert.ok(again.spotify.queued.length <= 1);
});

test('two quick taps on next skip one song', async () => {
  const app = await startApp();
  await app.create('Party');
  const [, second, third] = app.upcoming();
  await app.do(app.party.play);
  await wait(3 * S);
  await app.do(app.party.skip);
  await wait(200);
  await app.do(app.party.skip);
  await wait(S);
  assert.equal(app.current(), second);
  await app.do(app.party.skip);
  await wait(S);
  assert.equal(app.current(), third);
});

test('a song that could not be started is tried again', async () => {
  const app = await startApp();
  app.data.settings.prefetchNext = false;
  await app.create('Party');
  const [first, second, third] = app.upcoming();
  await app.do(app.party.play);
  await wait(50 * S);
  app.spotify.fail.play = 2;
  await wait(25 * S);
  assert.equal(app.spotify.now, second);
  assert.equal(app.party.error, null);
  await wait(SONG);
  assert.deepEqual(
    app.spotify.started.filter((x) => !x.startsWith('autoplay')),
    [first, second, third],
  );
});

test('pausing two seconds before the end does not start the next song', async () => {
  const app = await startApp();
  await app.create('Party');
  const [first] = app.upcoming();
  await app.do(app.party.play);
  await wait(58 * S);
  await app.do(app.party.pause);
  await wait(20 * S);
  assert.equal(app.spotify.playing, false);
  assert.equal(app.current(), first);
  await app.do(app.party.play);
  await wait(5 * S);
  assert.equal(app.spotify.started.length, 2);
});

test('queueing that failed once is tried again', async () => {
  const app = await startApp();
  await app.create('Party');
  const [, second] = app.upcoming();
  await app.do(app.party.play);
  app.spotify.fail.queue = 1;
  await wait(25 * S);
  assert.deepEqual(app.spotify.queued, [`spotify:track:${second}`]);
});

test('pausing while a skip is still under way holds', async () => {
  const app = await startApp();
  await app.create('Party');
  await app.do(app.party.play);
  await wait(15 * S);
  app.spotify.slow.upcoming = S;
  await app.do(app.party.skip);
  await wait(300);
  await app.do(app.party.pause);
  await wait(10 * S);
  assert.equal(app.spotify.playing, false);
});

test('a party extended just before its end leaves no copy in the queue', async () => {
  const app = await startApp();
  await app.create('Party');
  const [first, second, third] = app.upcoming();
  await app.do(app.party.play);
  await wait(15 * S);
  await app.do(() => app.party.setEndAfter(0));
  await wait(50 * S);
  assert.equal(app.party.ended, true);
  await app.do(app.party.play);
  await wait(3 * S);
  assert.equal(app.spotify.now, second);
  assert.deepEqual(app.spotify.queued, []);
  await wait(SONG);
  assert.deepEqual(app.spotify.started, [first, second, third]);
});

// ---- Several parties ----

test('the playing party goes on while another one is open', async () => {
  const app = await startApp();
  await app.create('One');
  const one = app.party.party.id;
  const [first, second, third] = app.upcoming();
  await app.do(app.party.play);
  await wait(5 * S);
  await app.create('Two', 'B');
  const two = app.upcoming();
  assert.equal(app.party.isLive, false);
  assert.equal(app.party.otherPlaying?.id, one);
  await app.do(() => app.party.addSong(song('m', 1)));
  await wait(2 * SONG);
  assert.deepEqual(app.spotify.started, [first, second, third]);
  assert.equal(app.party.party.name, 'Two');
  assert.deepEqual(app.upcoming(), ['m1', ...two]);
  // Play makes the open one live.
  await app.do(app.party.play);
  await wait(S);
  assert.equal(app.spotify.now, 'm1');
  assert.equal(app.party.isLive, true);
  await app.do(() => app.party.openParty(one));
  assert.equal(app.current(), third);
});

test('looking at a plan leaves the party playing; listening to the plan makes it wait', async () => {
  const app = await startApp();
  await app.create('Party');
  const [first, second] = app.upcoming();
  await app.do(app.party.play);
  await wait(5 * S);
  await app.create('Plan', 'B', 5 * SONG);
  await wait(SONG);
  assert.deepEqual(app.spotify.started, [first, second]);
  await app.do(app.party.previewToggle);
  await wait(SONG + 5 * S);
  assert.ok(app.spotify.started.slice(2).every((x) => x.startsWith('b')));
  assert.equal(app.spotify.started.length, 4);
});

test('a deleted party does not come back when its songs arrive', async () => {
  const app = await startApp();
  app.lists.delay = 5 * S;
  await app.create('Party');
  const id = app.party.party.id;
  await app.do(() => app.party.deleteParty(id));
  await wait(8 * S);
  assert.equal(app.party.parties.length, 0);
});

// ---- Changing the list ----

test('undo puts the list back', async () => {
  const app = await startApp();
  await app.create('Party');
  await app.do(app.party.play);
  await wait(3 * S);
  const before = app.upcoming();
  await app.do(() => app.party.regenerateFrom(app.party.party.auto[0].key));
  assert.notDeepEqual(app.upcoming(), before);
  await app.do(runUndo);
  assert.deepEqual(app.upcoming(), before);
});

test('a deleted party can be put back, and plays on', async () => {
  const app = await startApp();
  await app.create('Old');
  await app.create('Party');
  const id = app.party.party.id;
  await app.do(app.party.play);
  await wait(5 * S);
  const list = app.upcoming();
  await app.do(() => app.party.deleteParty(id));
  assert.notEqual(app.party.party.id, id);
  await wait(2 * S);
  await app.do(runUndo);
  assert.equal(app.party.party.id, id);
  assert.deepEqual(
    app.party.parties.map((p) => p.name),
    ['Party', 'Old'],
  );
  assert.deepEqual(app.upcoming(), list);
  await wait(SONG);
  assert.equal(app.spotify.now, list[0], 'the party goes on with its next song');
  assert.equal(app.current(), list[0]);
});

test('undo of a deleted party leaves one opened meanwhile open', async () => {
  const app = await startApp();
  await app.create('One');
  await app.create('Two');
  const [two, one] = app.party.parties.map((p) => p.id);
  await app.do(() => app.party.deleteParty(two));
  await app.do(() => app.party.openParty(one));
  await app.do(runUndo);
  assert.equal(app.party.party.id, one);
  assert.equal(app.party.parties.length, 2);
  await app.do(() => app.party.renameParty(two, 'New name'));
  await app.do(runUndo);
  assert.deepEqual(app.party.parties.map((p) => p.name).sort(), ['One', 'Two']);
});

test('changing the mix picks new auto songs', async () => {
  const app = await startApp();
  await app.create('Party');
  await app.do(app.party.play);
  await app.do(() => app.party.setSource(use('B')));
  assert.equal(app.upcoming().length, 5);
  assert.ok(app.upcoming().every((x) => x.startsWith('b')));
});

// ---- Plans ----

test('listening through a plan plays its songs in order and changes nothing', async () => {
  const app = await startApp();
  await app.create('Plan', 'A', 5 * SONG);
  const list = app.upcoming();
  assert.equal(list.length, 5);
  await app.do(app.party.previewToggle);
  await wait(2 * SONG + 5 * S);
  assert.deepEqual(app.spotify.started, list.slice(0, 3));
  assert.deepEqual(app.upcoming(), list);
  assert.equal(app.party.party.auto.find((i) => i.key === app.party.previewKey)?.track.id, list[2]);
});

// ---- Storage ----

test('parties survive a restart of the app', async () => {
  let app = await startApp();
  await app.create('One');
  await app.create('Two');
  const list = app.upcoming();
  await wait(2 * S);
  await app.close();
  app = await startApp({ keepDevice: true });
  assert.deepEqual(app.party.parties.map((p) => p.name).sort(), ['One', 'Two']);
  assert.equal(app.party.party.name, 'Two');
  assert.deepEqual(app.upcoming(), list);
});

// ---- Background ----

test('the background service runs while the party plays and stops soon after a pause', async () => {
  const app = await startApp();
  app.data.settings.keepScreenOn = true;
  await app.create('Party');
  await app.do(app.party.play);
  await wait(3 * S);
  assert.equal(device.service, true);
  assert.equal(device.awake, true);
  await app.do(app.party.pause);
  await wait(3 * S);
  assert.equal(device.service, false);
  assert.equal(device.awake, false);
});

test('other music: the service stops, and Spotify is asked less often', async () => {
  const app = await startApp();
  await app.create('Party');
  app.spotify.userPlays('spotify:track:other');
  await wait(65 * S);
  assert.equal(device.service, false);
  assert.equal(device.awake, false);
  const before = app.spotify.checks;
  await wait(60 * S);
  assert.ok(app.spotify.checks - before <= 7, `${app.spotify.checks - before} checks in a minute`);
});

test('the screen may turn off when the setting says so', async () => {
  const app = await startApp();
  app.data.settings.keepScreenOn = false;
  await app.create('Party');
  await app.do(app.party.play);
  await wait(3 * S);
  assert.equal(device.awake, false);
  assert.equal(device.service, true);
});

test('by default the screen may turn off on Android', async () => {
  const app = await startApp();
  await app.create('Party');
  await app.do(app.party.play);
  await wait(3 * S);
  assert.equal(device.awake, false);
});

test('closing the app stops the service and saves', async () => {
  const app = await startApp();
  await app.create('Party');
  await app.do(app.party.play);
  await wait(3 * S);
  await app.close();
  assert.equal(device.service, false);
  assert.equal(device.awake, false);
});

test('parties that could not be read are not overwritten', async () => {
  let app = await startApp();
  await app.create('One');
  await app.create('Two');
  await wait(2 * S);
  const other = app.party.parties.find((p) => p.name === 'One')!.id;
  await app.close();
  const lost = [...device.store.keys()].find((k) => k.includes(other))!;
  device.failReads.set(lost, 9);
  app = await startApp({ keepDevice: true });
  await wait(2 * S);
  await app.create('Three');
  await wait(2 * S);
  await app.close();
  device.failReads.clear();
  app = await startApp({ keepDevice: true });
  assert.deepEqual(app.party.parties.map((p) => p.name).sort(), ['One', 'Three', 'Two']);
});
