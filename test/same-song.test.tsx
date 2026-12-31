import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as P from '../src/engine/party';
import { type App, song, SONG, startApp, wait } from './sim';

/** The song that plays is also the next one in Spotify's queue. */
const S = 1000;
const M1 = 'spotify:track:m1';

/** The songs heard for more than a few seconds, with their time in seconds. */
const heard = (app: App) =>
  app.spotify.starts
    .map((x, i, all) => ({ id: x.id, s: Math.round(((all[i + 1]?.at ?? Date.now()) - x.at) / S) }))
    .filter((x) => x.s > 8);

const NETWORKS: Record<'online' | 'late' | 'offline' | 'context', (app: App) => void> = {
  online: () => undefined,
  // Spotify's list is some seconds behind.
  late: ({ spotify }) => {
    let seen: { at: number; list: string[] }[] = [];
    setInterval(() => {
      seen = [...seen, { at: Date.now(), list: [...spotify.queued] }].slice(-40);
    }, 250);
    spotify.client.upcoming = async () => seen.filter((x) => x.at <= Date.now() - 4 * S).at(-1)?.list ?? [];
  },
  offline: ({ spotify }) => {
    spotify.client.upcoming = async () => {
      throw new Error('offline');
    };
  },
  // With nothing else to list, Spotify lists the current song ten times.
  context: ({ spotify }) => {
    spotify.listsContext = true;
  },
};

for (const [network, setup] of Object.entries(NETWORKS))
  for (const where of ['party', 'plan'] as const) {
    const start = async (songs: number[]) => {
      const app = await startApp();
      setup(app);
      await app.create('Party', null, where === 'plan' ? 10 * SONG : undefined);
      for (const n of songs) await app.do(() => app.party.addSong(song('m', n)));
      const { key } = P.upcomingItems(app.party.party)[0];
      await app.do(() => (where === 'plan' ? app.party.previewPlay(key) : app.party.play()));
      await wait(3 * S);
      return app;
    };
    const ids = (app: App) => heard(app).map((x) => x.id);
    const t = (name: string, run: () => Promise<void>) => test(`same song, ${network}, ${where}: ${name}`, run);

    t('a copy left in the queue, the song plays to its end', async () => {
      const app = await start([1, 2, 3]);
      app.spotify.queued.unshift(M1);
      await wait(2 * SONG);
      assert.deepEqual(ids(app), ['m1', 'm2'], JSON.stringify(app.spotify.starts));
    });
    // Offline nobody can know about a copy the app didn't queue itself.
    if (network !== 'offline')
      t('a copy left in the queue, next pressed in Spotify', async () => {
        const app = await start([1, 2, 3]);
        app.spotify.queued.unshift(M1);
        await wait(27 * S);
        await app.spotify.client.next();
        await wait(SONG + 20 * S);
        assert.deepEqual(ids(app), ['m1', 'm2', 'm3'], JSON.stringify(app.spotify.starts));
      });
    t('added twice, it plays twice', async () => {
      const app = await start([1, 1, 2, 3]);
      await wait(2 * SONG + 20 * S);
      assert.deepEqual(ids(app), ['m1', 'm1', 'm2'], JSON.stringify(app.spotify.starts));
    });
    t('added twice, next pressed in Spotify', async () => {
      const app = await start([1, 1, 2, 3]);
      await wait(27 * S);
      await app.spotify.client.next();
      await wait(SONG + 20 * S);
      assert.deepEqual(ids(app), ['m1', 'm1', 'm2'], JSON.stringify(app.spotify.starts));
    });
    t('started over in the app: no song is lost', async () => {
      const app = await start([1, 1, 2, 3]);
      await wait(27 * S);
      await app.do(() => app.party.jumpTo(0));
      await wait(2 * SONG + 20 * S);
      assert.deepEqual(ids(app), ['m1', 'm1', 'm2'], JSON.stringify(app.spotify.starts));
    });
    if (network !== 'offline')
      t('started over in Spotify: no song is lost', async () => {
        const app = await start([1, 1, 2, 3]);
        await wait(27 * S);
        await app.spotify.client.seek(0);
        await wait(2 * SONG + 20 * S);
        assert.deepEqual(ids(app), ['m1', 'm1', 'm2'], JSON.stringify(app.spotify.starts));
      });
  }
