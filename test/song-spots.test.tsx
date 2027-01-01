import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import ChooseSong from '../src/app/choose-song';
import ChooseSpot from '../src/app/choose-spot';
import * as P from '../src/engine/party';
import type { Track } from '../src/engine/types';
import { SpotifyError } from '../src/lib/spotify';
import { AuthContext } from '../src/state/auth';
import { DataProvider, useData, type DataValue } from '../src/state/data';
import { PartyProvider, useParty } from '../src/state/party';
import { dismissUndo, runUndo } from '../src/state/undo';
import { KEYS } from '../src/lib/storage';
import { device, nav, resetDevice } from './stubs';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const song = (n: number): Track => ({
  uri: `spotify:track:s${n}`,
  id: `s${n}`,
  name: `Song ${String(n).padStart(2, '0')}`,
  artists: [`Artist ${n}`],
  durationMs: 200_000,
});
const songs = Array.from({ length: 30 }, (_, i) => song(i));

let ui: ReactTestRenderer;
let data: DataValue;
let party: ReturnType<typeof useParty>;
let online = true;
let asked = 0;
let refuse = false;
const auth: any = {
  loggedIn: true,
  user: null,
  clientId: 'x',
  client: {
    myPlaylists: async () => {
      if (!online) throw new SpotifyError('No connection', 0, 'NETWORK');
      return [];
    },
    playlistTracks: async () => {
      asked++;
      if (refuse) throw new SpotifyError('Forbidden', 403);
      if (!online) throw new SpotifyError('No connection', 0, 'NETWORK');
      return songs;
    },
    playback: async () => null,
  },
};
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const go = (fn: () => unknown) =>
  act(async () => {
    await fn();
    await settle();
  });
async function start(screen?: React.ReactNode) {
  const Values = () => {
    data = useData();
    party = useParty();
    return null;
  };
  await act(async () => {
    ui = create(
      <AuthContext.Provider value={auth}>
        <DataProvider>
          <PartyProvider>
            <Values />
            {screen}
          </PartyProvider>
        </DataProvider>
      </AuthContext.Provider>,
    );
    await settle();
  });
}
const stop = () =>
  act(async () => {
    dismissUndo();
    ui.unmount();
  });
const texts = (n: ReactTestInstance | string): string =>
  typeof n === 'string' ? n : n.children.map((c) => texts(c)).join('');
const list = () => ui.root.findByType('FlatList' as any);
/** A row of the list, drawn like the phone does. */
async function row(find: (item: any) => boolean) {
  const { data: rows, renderItem } = list().props;
  const index = rows.findIndex(find);
  assert.ok(index >= 0);
  let r!: ReactTestRenderer;
  await act(async () => {
    r = create(
      <AuthContext.Provider value={auth}>
        <DataProvider>{renderItem({ item: rows[index], index })}</DataProvider>
      </AuthContext.Provider>,
    );
    await settle();
  });
  return r.root;
}

beforeEach(() => {
  resetDevice();
  online = true;
  refuse = false;
  asked = 0;
  device.store.set(
    KEYS.rulesets,
    JSON.stringify([{ id: 'm', name: 'M', entries: [{ playlistId: 'p', playlistName: 'P', percent: 100 }] }]),
  );
});
afterEach(stop);

const newParty = () => go(() => party.createParty('Party', { kind: 'ruleset', id: 'm' }));

test('without internet, songs saved in an earlier session are used', async () => {
  await start();
  assert.equal((await data.getPool('p')).length, 30);
  await go(() => undefined);
  await stop();

  online = false;
  await start();
  asked = 0;
  assert.deepEqual(await data.getPool('p'), songs);
  await data.getPool('p');
  assert.equal(asked, 0, 'the list of playlists just failed: does not ask for the songs as well');
  data.clearPools();
  online = true;
  await data.getPool('p');
  assert.equal(asked, 1, 'asks again when told to');
  await assert.doesNotReject(data.getPool('p'));
});

test('a playlist never read gives an error without internet, a damaged file too', async () => {
  online = false;
  await start();
  await assert.rejects(data.getPool('p'), /No connection/);
  device.files.set('document/playlist-songs/p.json', '[{"uri":');
  await assert.rejects(data.getPool('p'), /No connection/);
});

test('songs of a playlist Spotify refuses are not kept', async () => {
  await start();
  await go(() => data.getPool('p'));
  const saved = () => [...device.files.keys()].filter((f) => !f.includes('_index'));
  assert.equal(saved().length, 1);
  refuse = true;
  data.clearPools();
  await go(() => assert.rejects(data.getPool('p')));
  assert.equal(saved().length, 0);
});

test('✕ without internet, after the app was closed, still gives a new song', async () => {
  await start();
  await newParty();
  const n = party.party.auto.length;
  assert.ok(n > 5);
  // Saved a moment after the change.
  await go(() => new Promise((r) => setTimeout(r, 500)));
  await stop();
  online = false;
  await start();
  const gone = party.party.auto[2];
  assert.ok(gone, 'the party is there again');
  await go(() => party.replaceAuto(gone.key));
  assert.equal(party.party.auto.length, n);
  assert.ok(!party.party.auto.some((i) => i.track.id === gone.track.id));
});

test('choosing a song: only free songs can be tapped, and undo brings the old one back', async () => {
  await start(<ChooseSong />);
  await newParty();
  nav.params = { key: party.party.auto[4].key };
  await go(() => data.updateSettings({ showBpm: false }));
  const old = party.party.auto[4];
  const used = new Set(P.allItems(party.party).map((i) => i.track.id));
  assert.equal(list().props.data.length, 30);

  const taken = await row((c) => used.has(c.track.id) && c.track.id !== old.track.id);
  assert.ok(taken.findByType('Pressable' as any).props.disabled);
  assert.match(texts(taken), /spot \d+/);

  const free = list().props.data.find((c: any) => !used.has(c.track.id));
  const r = await row((c) => c === free);
  await go(() => r.findByType('Pressable' as any).props.onPress());
  assert.equal(party.party.auto[4].track.id, free.track.id);
  assert.equal(party.party.auto[4].rulesetId, 'm');
  assert.deepEqual(nav.went, ['back']);
  await go(runUndo);
  assert.equal(party.party.auto[4].track.id, old.track.id);
});

test('choosing the spot for a manual song', async () => {
  await start(<ChooseSpot />);
  await newParty();
  await go(() => party.addSong(song(99)));
  nav.params = { key: party.party.manual[0].key };
  await go(() => data.updateSettings({ showBpm: false }));
  const rows = list().props.data;
  assert.equal(rows.length, party.party.auto.length);
  assert.equal(rows[0].at, 0, 'the song itself does not count');
  assert.equal(rows[3].at, 600_000);
  const r = await row((x) => x === rows[3]);
  await go(() => r.findByType('Pressable' as any).props.onPress());
  assert.equal(party.party.auto[3].track.id, 's99');
  assert.ok(P.isSpread(party.party.auto[3]));
  assert.equal(party.party.manual.length, 0);
  await go(runUndo);
  assert.equal(party.party.manual[0].track.id, 's99');
});

test('adding a song by hand replaces its auto copy, and one undo takes back both', async () => {
  await start();
  await newParty();
  const before = party.party.auto.map((i) => i.track.id);
  const added = [party.party.auto[2].track, party.party.auto[5].track];
  await go(() => added.forEach((t) => party.addSong(t, 'g')));
  assert.deepEqual(
    party.party.manual.map((i) => i.track.id),
    added.map((t) => t.id),
  );
  const now = party.party.auto.map((i) => i.track.id);
  assert.equal(now.length, before.length);
  assert.deepEqual(
    now.flatMap((id, i) => (id === before[i] ? [] : [i])),
    [2, 5],
  );
  assert.ok(!now.some((id) => added.some((t) => t.id === id)));
  await go(runUndo);
  assert.equal(party.party.manual.length, 0);
  assert.deepEqual(
    party.party.auto.map((i) => i.track.id),
    before,
  );
});
