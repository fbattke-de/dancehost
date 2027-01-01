import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import AddSongs from '../src/app/search';
import { allItems } from '../src/engine/party';
import type { Track } from '../src/engine/types';
import { KEYS } from '../src/lib/storage';
import { SpotifyError } from '../src/lib/spotify';
import { AuthContext } from '../src/state/auth';
import { DataProvider, useData, type DataValue } from '../src/state/data';
import { PartyProvider, useParty } from '../src/state/party';
import { dismissUndo, runUndo } from '../src/state/undo';
import { device, resetDevice } from './stubs';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const song = (id: string, name: string, artist: string): Track => ({
  uri: `spotify:track:${id}`,
  id,
  name,
  artists: [artist],
  durationMs: 200_000,
});
const mood = song('mood', 'In the Mood', 'Glenn Miller');
const mood2 = song('mood2', 'In the Mood - Remastered', 'Glenn Miller');
const shiny = song('shiny', 'Shiny Stockings', 'Count Basie');
const many = Array.from({ length: 30 }, (_, i) => song(`s${i}`, `Song ${i}`, `Artist ${i}`));

let lists: Record<string, { rev: number; songs: Track[] }>;
let online = true;
let searchError: unknown = null;
let reads: string[] = [];
const noNet = () => new SpotifyError('No connection', 0, 'NETWORK');
const auth: any = {
  loggedIn: true,
  user: { id: 'me', name: 'Me' },
  clientId: 'x',
  client: {
    myPlaylists: async () => {
      if (!online) throw noNet();
      return Object.entries(lists).map(([id, l]) => ({
        id,
        name: id,
        ownerId: 'me',
        ownerName: 'Me',
        trackCount: l.songs.length,
        snapshotId: `${l.rev}`,
      }));
    },
    playlistTracks: async (id: string) => {
      if (!online) throw noNet();
      reads.push(id);
      return lists[id].songs;
    },
    searchTracks: async () => {
      if (searchError) throw searchError;
      if (!online) throw noNet();
      return [shiny];
    },
    playback: async () => null,
  },
};
let ui: ReactTestRenderer;
let data: DataValue;
let party: ReturnType<typeof useParty>;
const settle = async (ms = 0) => {
  if (ms) await new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const go = (fn: () => unknown, ms = 0) =>
  act(async () => {
    await fn();
    await settle(ms);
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
    await settle(30);
  });
}
const stop = () =>
  act(async () => {
    dismissUndo();
    ui.unmount();
  });
const texts = (n: ReactTestInstance | string): string =>
  typeof n === 'string' ? n : n.children.map((c) => texts(c)).join('');
const list = () => ui.root.findByType('FlatList' as any).props;
/** An element of the list, drawn like the phone does. */
async function draw(element: React.ReactElement): Promise<string> {
  let r!: ReactTestRenderer;
  await act(async () => {
    r = create(
      <AuthContext.Provider value={auth}>
        <DataProvider>
          <PartyProvider>{element}</PartyProvider>
        </DataProvider>
      </AuthContext.Provider>,
    );
    await settle();
  });
  const text = texts(r.root);
  await act(async () => r.unmount());
  return text;
}
/** The top of the list and its rows, as texts. Drawn in the screen's own data, so only plain props are read. */
const shown = () =>
  (list().data as any[]).map((r) =>
    r.kind === 'title' ? r.text : r.kind === 'playlist' ? r.p.name : (r.song ?? r).track.id,
  );
const header = () => draw(list().ListHeaderComponent);
const tap = (label: string) => {
  const chip = ui.root.findAll((n) => (n.type as any) === 'Pressable' && texts(n) === label)[0];
  return go(() => chip.props.onPress());
};
/** Types into the field at the top of the list. */
const type = async (text: string, ms = 0) => {
  const field = list().ListHeaderComponent.props.children.find((c: any) => c?.props?.onChangeText);
  await go(() => field.props.onChangeText(text));
  if (ms) await go(() => undefined, ms);
};
/** All playlists read and saved by an earlier session. */
async function saveAll() {
  await start();
  await go(() => undefined, 1500);
  await stop();
}

beforeEach(() => {
  resetDevice();
  online = true;
  searchError = null;
  reads = [];
  lists = {
    'All Lindy': { rev: 1, songs: [mood, shiny, ...many] },
    'Lindy Mid': { rev: 1, songs: [mood2] },
  };
  device.store.set(
    KEYS.rulesets,
    JSON.stringify([
      { id: 'm', name: 'M', entries: [{ playlistId: 'All Lindy', playlistName: 'All Lindy', percent: 100 }] },
    ]),
  );
});
afterEach(stop);

test('offline after a restart: songs of all playlists, merged, and added with undo', async () => {
  await saveAll();
  online = false;
  await start(<AddSongs />);
  await tap('My playlists');
  await go(() => undefined, 50);
  assert.deepEqual(shown(), ['All Lindy', 'Lindy Mid'], 'nothing typed: the playlists');
  await type('miller MOOD');
  assert.deepEqual(shown(), ['Songs · 1', 'mood']);
  await type('lindy');
  assert.deepEqual(shown(), ['Songs · 0', 'Playlists · 2', 'All Lindy', 'Lindy Mid']);

  await type('mood');
  await go(() => data.setSongTag([mood], 'medium', true));
  const row = list().renderItem({ item: list().data[1], index: 1 });
  assert.deepEqual(row.props.song.playlistIds, ['All Lindy', 'Lindy Mid']);
  const drawn = await draw(row);
  assert.match(drawn, /In the Mood.*medium · Glenn Miller.*in All Lindy, Lindy Mid.*3:20/);

  const before = party.party.manual.length;
  await go(() => party.addSong(row.props.song.track));
  assert.equal(party.party.manual.length, before + 1);
  assert.equal(list().renderItem({ item: list().data[1], index: 1 }).props.inParty, true);
  await go(runUndo);
  assert.equal(party.party.manual.length, before);
});

test('the top says how many songs there are and how old they are', async () => {
  await saveAll();
  await start(<AddSongs />);
  await tap('My playlists');
  await go(() => undefined, 600);
  assert.match(await header(), /32 songs in 2 playlistsChecked with Spotify today at \d+:\d\d/);
});

test('playlists without saved songs are named, with a button', async () => {
  await saveAll();
  device.files.delete('document/playlist-songs/Lindy_Mid.json');
  online = false;
  await start(<AddSongs />);
  await tap('My playlists');
  await go(() => undefined, 50);
  assert.match(await header(), /1 playlist isn’t saved on this phone yet, so its songs can’t be found\..*Load now/);
  online = true;
  await go(() => data.library.check(), 1500);
  assert.doesNotMatch(await header(), /Load now/);
});

test('results follow a change found by a check', async () => {
  await saveAll();
  await start(<AddSongs />);
  await tap('My playlists');
  await type('newcomer');
  assert.deepEqual(shown(), ['Songs · 0']);
  lists['Lindy Mid'] = { rev: 2, songs: [mood2, song('n', 'Newcomer', 'Somebody')] };
  await go(() => data.refreshPlaylists(), 1500);
  assert.deepEqual(shown(), ['Songs · 1', 'n']);
});

test('All of Spotify without internet gives the songs of the playlists; other errors are shown', async () => {
  await saveAll();
  online = false;
  await start(<AddSongs />);
  await type('mood', 450);
  assert.match(await header(), /No internet, so Spotify can't be searched.*saved on this phone.*From my playlists · 1/);
  assert.deepEqual(shown(), ['mood']);
  await tap('My playlists');
  assert.deepEqual(shown(), ['Songs · 1', 'mood'], 'the text stays');
  await tap('All of Spotify');

  online = true;
  searchError = new SpotifyError('Spotify is broken', 500);
  await type('stock', 450);
  assert.match(await header(), /Spotify is broken/);
  assert.doesNotMatch(await header(), /No internet/);
  searchError = null;
  await type('stockings', 450);
  assert.deepEqual(
    (list().data as Track[]).map((t) => t.id),
    ['shiny'],
  );
});

test('a new party, and each kind of copy, picks from the changed playlist', async () => {
  await saveAll();
  await start();
  await go(() => party.createParty('One', { kind: 'ruleset', id: 'm' }));
  const first = party.party.id;
  await go(() => party.createParty('Plan', { kind: 'ruleset', id: 'm' }, 30 * 60_000));
  const plan = party.party.id;
  const copies: [string, () => Promise<void>][] = [
    ['new', () => party.createParty('New', { kind: 'ruleset', id: 'm' })],
    ['same setup', () => party.reuseSetup(first)],
    ['plan, same setup', () => party.reuseSetup(plan)],
  ];
  const realNow = Date.now;
  try {
    for (const [i, [name, make]] of copies.entries()) {
      const fresh = Array.from({ length: 30 }, (_, n) => song(`${i}x${n}`, `Fresh ${i} ${n}`, `New ${n}`));
      lists['All Lindy'] = { rev: 10 + i, songs: fresh };
      // Later than the last check.
      const later = (i + 1) * 20_000;
      Date.now = () => realNow() + later;
      await go(make, 100);
      const ids = allItems(party.party).map((x) => x.track.id);
      assert.ok(ids.length > 3, name);
      assert.ok(
        ids.every((id) => id.startsWith(`${i}x`)),
        `${name}: ${ids}`,
      );
    }
  } finally {
    Date.now = realNow;
  }
});

test('a check leaves the songs already picked as they are', async () => {
  await start();
  await go(() => party.createParty('One', { kind: 'ruleset', id: 'm' }));
  const before = allItems(party.party).map((i) => i.key);
  lists['All Lindy'] = { rev: 2, songs: [shiny] };
  await go(() => data.refreshPlaylists(), 1000);
  assert.deepEqual(
    allItems(party.party).map((i) => i.key),
    before,
  );
});

test('coming back to the app checks', async () => {
  await saveAll();
  await start();
  reads = [];
  lists['Lindy Mid'] = { rev: 2, songs: [shiny] };
  const realNow = Date.now;
  Date.now = () => realNow() + 40_000;
  try {
    await go(() => device.appState.forEach((f) => f('active')), 1000);
  } finally {
    Date.now = realNow;
  }
  assert.deepEqual(reads, ['Lindy Mid']);
});
