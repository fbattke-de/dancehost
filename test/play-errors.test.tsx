// What the screens that play single songs say when Spotify can't play one.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import TempoScreen from '../src/app/bpm/[id]';
import DuplicatesScreen from '../src/app/duplicates';
import type { Track } from '../src/engine/types';
import { SpotifyError } from '../src/lib/spotify';
import { AuthContext } from '../src/state/auth';
import { DataProvider } from '../src/state/data';
import { DuplicatesProvider } from '../src/state/duplicates';
import { PartyProvider, useParty } from '../src/state/party';
import { FakeSpotify, settle, song, wait } from './sim';
import { device, nav, resetDevice } from './stubs';

let spotify: FakeSpotify;
let party: ReturnType<typeof useParty>;
let ui: ReactTestRenderer;
let playlists: Record<string, Track[]>;
let show: (S: React.ComponentType | null) => Promise<void>;

async function open(Screen: React.ComponentType) {
  const client = {
    ...spotify.client,
    myPlaylists: () =>
      new Promise((r) =>
        setTimeout(
          () =>
            r(Object.keys(playlists).map((id) => ({ id, name: id, ownerId: 'me', ownerName: 'Me', trackCount: 3 }))),
          100,
        ),
      ),
    playlistTracks: async (id: string) => playlists[id],
    lastAdded: async () => null,
  };
  const auth: any = { client, loggedIn: true, user: { id: 'me' }, clientId: 'c' };
  const Probe = () => {
    party = useParty();
    return null;
  };
  const tree = (S: React.ComponentType | null) => (
    <AuthContext.Provider value={auth}>
      <DataProvider>
        <PartyProvider>
          <DuplicatesProvider>
            <Probe />
            {S ? <S /> : null}
          </DuplicatesProvider>
        </PartyProvider>
      </DataProvider>
    </AuthContext.Provider>
  );
  show = (S) => act(async () => (ui.update(tree(S)), settle()));
  await act(async () => {
    ui = create(tree(Screen));
    await settle();
  });
  await wait(1_500);
}
const text = (n: ReactTestInstance | string): string => (typeof n === 'string' ? n : n.children.map(text).join(''));
const all = () => text(ui.root);
/** The rows of the list, which the stand-in for FlatList doesn't draw. */
const rows = () => {
  const { data, renderItem } = ui.root.findByType('FlatList' as any).props;
  return data.map((item: any, index: number) => renderItem({ item, index }));
};
const press = async (n: ReactTestInstance, ms = 600) => {
  await act(async () => {
    n.props.onPress();
    await settle();
  });
  await wait(ms);
};
const buttons = (name: string) =>
  ui.root.findAll(
    (n) => (n.type as unknown) === 'Pressable' && (n.props.accessibilityLabel === name || text(n) === name),
  );
const tap = (name: string, ms?: number) => press(buttons(name).at(-1)!, ms);
/** Spotify is closed: the next so many starts fail. */
const closeSpotify = (n = 1) => {
  spotify.error = new SpotifyError('Player command failed: No active device found', 404, 'NO_ACTIVE_DEVICE');
  spotify.playing = false;
  spotify.fail = { play: n };
};

beforeEach(() => {
  resetDevice();
  device.os = 'web';
  spotify = new FakeSpotify();
  nav.id = 'one';
  playlists = {
    one: [song('a', 1), song('a', 2), { ...song('b', 1), name: 'Song a1', artists: ['Artist a1'] }],
    two: [song('a', 2)],
  };
  globalThis.fetch = (async () => new Response(JSON.stringify({ content: [] }))) as typeof fetch;
});
afterEach(async () => {
  await act(async () => ui.unmount());
  await wait(500);
});

test('tap through: the message names Try again, which plays the same song', async () => {
  await open(TempoScreen);
  // In the head of the list.
  const { ListHeaderComponent } = ui.root.findByType('FlatList' as any).props;
  let head!: ReactTestRenderer;
  await act(async () => {
    head = create(ListHeaderComponent);
  });
  const start = head.root.findAll(
    (n) => (n.type as unknown) === 'Pressable' && text(n) === '▶ Start with the first song',
  )[0];
  closeSpotify(2);
  await press(start);
  assert.match(all(), /Spotify isn't running on any device\..*, then tap Try again\./);
  await tap('Try again');
  assert.match(all(), /then tap Try again\./, 'still closed');
  await tap('Try again');
  assert.ok(!all().includes("Spotify isn't running"));
  assert.equal(buttons('Try again').length, 0);
  assert.equal(spotify.now, 'a1');
  assert.match(all(), /Song 1\/3/);

  closeSpotify();
  await tap('Next ⏭');
  assert.match(all(), /Song 2\/3/);
  assert.match(all(), /then tap Try again\./);
  await tap('Skip ⏭');
  assert.ok(!all().includes("Spotify isn't running"), 'the next song plays');
  assert.equal(spotify.now, 'b1');
});

test('one song: the message names From 25%, and goes with its panel', async () => {
  await open(TempoScreen);
  const select = (i: number) => act(async () => rows()[i].props.onSelect(playlists.one[i].id));
  await select(0);
  closeSpotify();
  await tap('▶ From 25%');
  assert.match(all(), /then tap ▶ From 25%\./);
  assert.equal(buttons('Try again').length, 0);
  await select(1);
  assert.ok(!all().includes("Spotify isn't running"), 'it was about the other song');
  spotify.error = new SpotifyError('x', 403, 'PREMIUM_REQUIRED');
  spotify.fail = { play: 1 };
  await tap('▶ From 25%');
  assert.match(all(), /Playback control needs Spotify Premium\./);
  await tap('▶ From 25%');
  assert.ok(!all().includes('Premium'));
  assert.equal(spotify.now, 'a2');
});

test('duplicates: the message is in the open sheet, or above the list', async () => {
  await open(DuplicatesScreen);
  const sheets = () => ui.root.findAll((n) => (n.type as unknown) === 'Modal' && n.props.visible);
  const row = rows().find((r: any) => r.props.onPress);
  await act(async () => row.props.onPress());
  assert.equal(sheets().length, 1);
  closeSpotify();
  await press(buttons('Listen')[0]);
  assert.match(text(sheets()[0]), /then tap ▶ again\./);
  assert.equal(all().split("Spotify isn't running").length, 2, 'once');
  await press(buttons('Listen')[0]);
  assert.ok(!all().includes("Spotify isn't running"));
  assert.equal(spotify.playing, true);

  closeSpotify();
  await press(buttons('Listen')[0]);
  await act(async () => sheets()[0].props.onRequestClose());
  assert.equal(sheets().length, 0);
  assert.ok(!all().includes("Spotify isn't running"), 'gone with the sheet');
});

test('the message goes when the song is started in Spotify, and never reaches the party', async () => {
  await open(TempoScreen);
  const select = () => act(async () => rows()[0].props.onSelect('a1'));
  await select();
  closeSpotify();
  await tap('▶ From 25%');
  assert.ok(party.error);
  await wait(4_000);
  assert.match(all(), /then tap ▶ From 25%\./, 'stays while nothing plays');
  spotify.userPlays('spotify:track:a1');
  await wait(3_000);
  assert.ok(!all().includes("Spotify isn't running"));
  closeSpotify();
  spotify.slow = { play: 800 };
  await tap('▶ From 25%', 50);
  await show(null);
  await wait(2_000);
  assert.equal(party.error, null);
});

test('an error of the party from before does not show on these screens', async () => {
  await open(() => null);
  closeSpotify();
  await act(async () => void (await party.jumpTo(1)));
  spotify.fail = { play: 1, seek: 1 };
  await act(async () => void (await party.jumpTo(1)));
  await wait(200);
  assert.ok(party.error);
  await show(TempoScreen);
  await wait(1_000);
  assert.ok(!all().includes("Spotify isn't running"));
  await show(null);
  assert.ok(party.error, 'and stays for the party screen');
});
