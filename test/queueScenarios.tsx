import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { act } from 'react-test-renderer';
import * as P from '../src/engine/party';
import { DirectTimeout } from '../src/lib/player';
import { resetDevice } from './stubs';
import { type App, device, FakeSpotify, settle, song, SONG, startApp, wait } from './sim';

/**
 * Spotify's queue stays clean: the same situations without internet, online, and with a list of
 * Spotify that is some seconds behind (one test file each, so that they run at the same time).
 */
const S = 1000;
/** How often the scenario pressed skip. */
const skips = { count: 0 };

/** Songs heard for a moment only are wrong songs passed; the rest must be the party's, in order. */
function scenario(
  name: string,
  kind: Kind,
  /** The most wrong songs heard, and for how long together (ms). */
  allowed: { songs: number; ms: number },
  step: (app: App, go: (ms: number) => Promise<void>) => unknown,
  setup: (app: App) => void = () => undefined,
) {
  test(name, async () => {
    skips.count = 0;
    const app = await startOn(kind);
    const { spotify } = app;
    spotify.slow = { next: 120, play: 120, playback: 40, queue: 80 };
    NETWORKS[kind](app);
    setup(app);
    await app.create('Party');
    await app.do(app.party.play);
    const party: string[] = [];
    let most = 0;
    const go = async (ms: number) => {
      for (let t = 0; t < ms; t += 250) {
        await wait(250);
        const now = app.current();
        if (now && now !== party.at(-1)) party.push(now);
        most = Math.max(most, spotify.queued.length);
      }
    };
    await go(15 * S);
    await step(app, go);
    await go(5 * SONG);
    const now = Date.now();
    const segments = spotify.starts.map((x, i) => ({ ...x, ms: (spotify.starts[i + 1]?.at ?? now) - x.at }));
    // The last one just started; its time says nothing.
    const wrong = segments.slice(0, -1).filter((x) => x.ms < 12 * S);
    const right = segments.filter((x) => !wrong.includes(x)).map((x) => x.id);
    const heard = JSON.stringify(segments);
    assert.deepEqual(right.slice(0, 5), party.slice(0, 5), heard);
    const cut = segments.slice(0, -1).filter((x) => !wrong.includes(x) && x.ms < SONG);
    assert.equal(cut.length, skips.count, `only the user's own skips end a song early: ${heard}`);
    assert.ok(wrong.length <= allowed.songs, heard);
    assert.ok(wrong.reduce((sum, x) => sum + x.ms, 0) <= allowed.ms, heard);
    assert.ok(spotify.queued.length <= 1, `left in the queue: ${spotify.queued}`);
    assert.ok(most <= 3, `at most ${most} in the queue`);
    assert.equal(spotify.muted, false, 'the sound is on again');
    for (const x of wrong)
      if (kind === 'direct' && x.ms < 2 * S && !right.includes(x.id))
        assert.ok((spotify.audible[x.id] ?? 0) <= 100, `${x.id} was audible for ${spotify.audible[x.id]} ms`);
  });
}

type Kind = 'offline' | 'online' | 'late' | 'direct';
const offline = ({ spotify }: App) => {
  spotify.client.upcoming = async () => {
    await new Promise((r) => setTimeout(r, 3 * S));
    throw new Error('offline');
  };
};
const NETWORKS: Record<Kind, (app: App) => void> = {
  // Airplane mode, with the direct connection to the Spotify app on the phone.
  direct: offline,
  offline,
  online: () => undefined,
  late: ({ spotify }) => {
    let seen: { at: number; list: string[] }[] = [];
    setInterval(() => {
      seen = [...seen, { at: Date.now(), list: [...spotify.queued] }].slice(-40);
    }, 250);
    spotify.client.upcoming = async () => seen.filter((x) => x.at <= Date.now() - 4 * S).at(-1)?.list ?? [];
  },
};

/** The first commands to queue a song get no answer. */
const unanswered =
  (count: number, arrives = true) =>
  ({ spotify }: App) => {
    const send = spotify.client.queue;
    let n = 0;
    spotify.client.queue = async (uri: string) => {
      const lost = n++ < count;
      if (!lost || arrives) await send(uri);
      if (!lost) return;
      await new Promise((r) => setTimeout(r, 5 * S));
      throw new DirectTimeout('no answer');
    };
  };
/** The phone pauses the app: nothing in it goes on until the time is over. */
const freeze = (ms: number) =>
  act(async () => {
    mock.timers.tick(ms);
    await settle();
  });

/** Starts the app; direct: the Android app, connected to the Spotify app on the phone. */
async function startOn(kind: Kind) {
  if (kind !== 'direct') return startApp();
  // All apps share the one phone: let the last one finish what it still had under way.
  await startApp();
  await wait(10 * S);
  const spotify = new FakeSpotify();
  const { client } = spotify;
  resetDevice();
  device.os = 'android';
  // As PhoneMute.java: the sound comes back by itself after 4 seconds.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unmute = () => {
    clearTimeout(timer);
    spotify.setMuted(false);
  };
  device.remote = {
    isSpotifyInstalled: () => true,
    isConnected: () => true,
    connect: async () => undefined,
    disconnect: () => undefined,
    mute: () => {
      clearTimeout(timer);
      spotify.setMuted(true);
      timer = setTimeout(unmute, 4 * S);
      return true;
    },
    unmute,
    play: (uri: string) => client.play(uri),
    queue: (uri: string) => client.queue(uri),
    skipNext: () => client.next(),
    pause: () => client.pause(),
    resume: () => client.resume(),
    seekTo: (ms: number) => client.seek(ms),
    getPlayerState: async () => {
      const pb = await client.playback();
      return {
        trackUri: pb?.trackUri ?? null,
        positionMs: pb?.progressMs ?? 0,
        isPaused: !pb?.isPlaying,
        durationMs: SONG,
      };
    },
  };
  return startApp({ keepDevice: true, spotify });
}

export function queueScenarios(kind: Kind) {
  const t = (
    name: string,
    allowed: { songs: number; ms: number },
    step: Parameters<typeof scenario>[3],
    setup?: (app: App) => void,
  ) => scenario(`queue, ${kind}: ${name}`, kind, allowed, step, setup);
  const none = { songs: 0, ms: 0 };
  const add = (app: App) => app.do(() => app.party.addSong(song('m', 1)));
  const skip = (app: App) => {
    skips.count++;
    return app.do(app.party.skip);
  };
  const replace = (app: App) => app.do(() => app.party.replaceAuto(app.party.party.auto[0].key));
  const until = async (app: App, go: (ms: number) => Promise<void>, left: number) => {
    while (SONG - app.spotify.position > left) await go(250);
  };

  t('nothing happens', none, () => undefined);
  t('skip', none, skip);
  t('two skips', none, async (app, go) => {
    await skip(app);
    await go(15 * S);
    await skip(app);
  });
  t('a song added after the next one was queued', { songs: 1, ms: 500 }, add);
  t('next song changed three times', { songs: 1, ms: 500 }, async (app, go) => {
    await replace(app);
    await go(5 * S);
    await replace(app);
    await go(5 * S);
    await add(app);
  });
  for (const left of [5000, 2000, 600])
    t(`a song added ${left} ms before the end`, { songs: 1, ms: 500 }, async (app, go) => {
      await until(app, go, left);
      await add(app);
    });
  t('songs queued in Spotify itself', { songs: 2, ms: 1000 }, async (app, go) => {
    await skip(app);
    await go(4 * S);
    app.spotify.queued.push('spotify:track:f1', 'spotify:track:f2');
  });
  t('one command without an answer', none, () => undefined, unanswered(1));
  t('no command gets an answer', none, () => undefined, unanswered(Infinity));
  t('a command that never arrived', { songs: 1, ms: 500 }, () => undefined, unanswered(1, false));
  t('the app is paused at the song change', none, async (app, go) => {
    await until(app, go, 20 * S);
    await freeze(30 * S);
  });
  t('the app is paused at the song change, next song changed', { songs: 1, ms: 11 * S }, async (app, go) => {
    await add(app);
    await until(app, go, 20 * S);
    await freeze(30 * S);
  });

  // Playback starts: whatever waits in Spotify's queue is cleared first.
  const waiting = (n: number) => Array.from({ length: n }, (_, i) => `spotify:track:x${i}`);
  for (const count of [0, 1, 5, 30])
    for (const what of ['party', 'plan', 'plan from 25%'] as const)
      test(`queue, ${kind}: ${what} starts with ${count} songs waiting`, async () => {
        const app = await startOn(kind);
        const { spotify } = app;
        spotify.slow = { next: 80, play: 120, playback: 20, queue: 60 };
        NETWORKS[kind](app);
        spotify.userPlays('spotify:track:before');
        spotify.queued = waiting(count);
        await app.create('Party', 'A', what === 'party' ? undefined : 10 * SONG);
        await wait(6 * S);
        const songs = app.upcoming();
        const from = Date.now();
        // A plan starts in the middle of the list.
        const at = what === 'party' ? 0 : 2;
        const key = P.upcomingItems(app.party.party)[at].key;
        await app.do(() =>
          what === 'party' ? app.party.play() : app.party.previewPlay(key, what === 'plan' ? 0 : 0.25),
        );
        await wait(12 * S);
        assert.equal(spotify.now, songs[at]);
        assert.ok(!spotify.queued.some((u) => u.includes(':x')), `left: ${spotify.queued}`);
        assert.equal(spotify.muted, false, 'the sound is on again');
        if (kind === 'direct')
          for (const x of waiting(count)) assert.ok(!spotify.audible[x.split(':')[2]], `${x} was audible`);
        // Not too long until the music starts.
        const began = spotify.starts.findLast((x) => x.id === songs[at])!.at - from;
        assert.ok(began < 2 * S + count * (kind === 'late' ? 1000 : 300) + (kind === 'late' ? 1000 : 0), `${began} ms`);
        if (what === 'plan from 25%') assert.ok(spotify.position > 15 * S);
        await wait(2 * SONG);
        const after = spotify.started.slice(spotify.started.lastIndexOf(songs[at]));
        assert.deepEqual(after.slice(0, 3), songs.slice(at, at + 3));
      });

  if (kind !== 'direct') return;
  test('queue, direct: the sound comes back when a skip fails, on pause, and when the phone pauses the app', async () => {
    for (const what of ['fails', 'pause', 'frozen'] as const) {
      const app = await startOn(kind);
      const { spotify } = app;
      spotify.slow = { next: 80, play: 120, playback: 20, queue: 60 };
      NETWORKS[kind](app);
      spotify.userPlays('spotify:track:before');
      spotify.queued = waiting(20);
      await app.create('Party');
      const [first] = app.upcoming();
      await app.do(app.party.play);
      await wait(S);
      assert.ok(spotify.muted, 'skipping with the sound off');
      if (what === 'fails') spotify.fail.next = 1;
      if (what === 'pause') await app.do(app.party.pause);
      if (what === 'frozen') await freeze(5 * S);
      await wait(what === 'frozen' ? 6 * S : S);
      assert.equal(spotify.muted, false, what);
      assert.equal(spotify.playing, what !== 'pause');
      if (what !== 'pause') assert.equal(spotify.now, first);
    }
  });
}
