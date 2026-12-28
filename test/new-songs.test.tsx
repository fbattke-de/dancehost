import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import AddedScreen from '../src/app/new-songs/added';
import AlreadyThereScreen from '../src/app/new-songs/already';
import ListenScreen from '../src/app/new-songs/listen';
import StartScreen from '../src/app/new-songs/index';
import type { Track } from '../src/engine/types';
import { SpotifyError } from '../src/lib/spotify';
import { KEYS } from '../src/lib/storage';
import { AuthContext } from '../src/state/auth';
import { DataProvider } from '../src/state/data';
import { NewSongsProvider, useNewSongs } from '../src/state/newSongs';
import { PartyProvider } from '../src/state/party';
import { dismissUndo, runUndo, useUndoInfo } from '../src/state/undo';
import { FakeSpotify, settle, song, wait } from './sim';
import { device, nav, resetDevice } from './stubs';

const mine = { ownerId: 'me', ownerName: 'Me', trackCount: 0 };
const theirs = { id: 'src', name: 'Friday', ownerId: 'zoe', ownerName: 'zoe', trackCount: 6 };
const lists = [
  { ...mine, id: 'dst', name: 'All Lindy' },
  { ...mine, id: 'other', name: 'Other' },
];

let spotify: FakeSpotify;
let playlists: Record<string, Track[]>;
let refuse: number;
let reads: string[];
let ui: ReactTestRenderer;
let ns: ReturnType<typeof useNewSongs>;
let undoLabel: string | null;

function client() {
  return {
    ...spotify.client,
    // Not before what is stored on the device was read.
    myPlaylists: () => new Promise((r) => setTimeout(() => r(lists), 100)),
    playlistRows: async (id: string) => {
      reads.push(id);
      return playlists[id].map((track) => ({ track, playable: true }));
    },
    addSongs: async (id: string, ids: string[]) => {
      if (refuse-- > 0) throw new SpotifyError('No connection', 0, 'NETWORK');
      playlists[id].push(...ids.map((x) => playlists.src.find((t) => t.id === x)!));
    },
    takeOut: async (id: string, ids: string[]) => {
      playlists[id] = playlists[id].filter((t) => !ids.includes(t.id));
    },
  };
}

/** The app with one screen open, as Expo Router would show it. */
async function open(Screen: React.ComponentType) {
  const auth: any = { client: client(), loggedIn: true, user: { id: 'me' }, clientId: 'c' };
  const Probe = () => {
    ns = useNewSongs();
    undoLabel = useUndoInfo()?.label ?? null;
    return null;
  };
  tree = (S: React.ComponentType) => (
    <AuthContext.Provider value={auth}>
      <DataProvider>
        <PartyProvider>
          <NewSongsProvider>
            <Probe />
            <S key={S.name} />
          </NewSongsProvider>
        </PartyProvider>
      </DataProvider>
    </AuthContext.Provider>
  );
  await act(async () => {
    ui = create(tree(Screen));
    await settle();
  });
  await wait(300);
}
let tree: (S: React.ComponentType) => React.ReactElement;
async function show(Screen: React.ComponentType) {
  await act(async () => {
    ui.update(tree(Screen));
    await settle();
  });
  await wait(1000);
}
const text = (n: ReactTestInstance | string): string => (typeof n === 'string' ? n : n.children.map(text).join(''));
const all = () => text(ui.root);
const button = (name: string) =>
  ui.root.find(
    (n) =>
      (n.type as unknown) === 'Pressable' &&
      (n.props.accessibilityLabel === name || text(n) === name || text(n).startsWith(`Icon${name}`)),
  );
async function tap(name: string, ms = 600) {
  const b = button(name);
  assert.ok(!b.props.disabled, `${name} can be tapped`);
  await act(async () => {
    b.props.onPress();
    await settle();
  });
  await wait(ms);
}
const ids = (list: string) => playlists[list].map((t) => t.id);

beforeEach(() => {
  resetDevice();
  device.os = 'web';
  spotify = new FakeSpotify();
  refuse = 0;
  reads = [];
  playlists = {
    src: Array.from({ length: 6 }, (_, i) => song('n', i + 1)),
    dst: [song('old', 1), { ...song('x', 1), name: 'Song n6', artists: ['Artist n6'], durationMs: 90_000 }],
    other: [],
  };
  device.store.set(KEYS.newSongsLast, JSON.stringify({ source: theirs, targetId: 'dst' }));
});
afterEach(async () => {
  await act(async () => {
    dismissUndo();
    ui.unmount();
  });
  await wait(500);
});

async function listen() {
  await open(StartScreen);
  await tap(ns.found!.view.done ? 'Continue listening' : 'Start listening');
  await show(ListenScreen);
}

test('start screen: counts, and each playlist is read once', async () => {
  await open(StartScreen);
  assert.match(all(), /5new songs to check1 is already in All Lindy and is left out/);
  assert.ok(!all().includes('Options'), 'nothing to choose yet');
  assert.deepEqual(reads.sort(), ['dst', 'src']);
});

test('listen, copy, skip, go back, end and undo', async () => {
  await listen();
  assert.ok(nav.went.includes('/new-songs/listen'));
  assert.equal(spotify.now, 'n1');
  assert.ok(spotify.position >= 15_000 && spotify.position < 18_000, 'from 25 %');
  assert.equal(button('Go back').props.disabled, true);
  await tap('Copy');
  assert.equal(spotify.now, 'n2');
  await tap('Skip');
  await tap('Copy');
  assert.match(all(), /Song n4.*4\/5.*2 songs added, 1 skipped.*End & add 2 songs/);
  await tap('Go back');
  assert.equal(spotify.now, 'n3');
  assert.match(text(button('Copy')), /✓ Your choice/);
  await tap('Skip');
  assert.match(all(), /1 song added, 2 skipped.*End & add 1 song/);
  await tap('Restart');
  assert.equal(spotify.now, 'n4');
  assert.ok(spotify.position < 3_000, 'from the beginning');
  assert.deepEqual(ids('dst'), ['old1', 'x1'], 'nothing added yet');

  await tap('End & add 1 song');
  assert.deepEqual(ids('dst'), ['old1', 'x1', 'n1']);
  assert.equal(spotify.playing, false);
  await show(AddedScreen);
  assert.match(all(), /1 song added to All Lindy2 skipped · 2 not listened to yetSkipped songs won’t come up again/);
  assert.equal(undoLabel, 'Added 1 song');
  await act(async () => {
    await runUndo();
    await settle();
  });
  assert.deepEqual(ids('dst'), ['old1', 'x1']);
  assert.equal(nav.went.at(-1), '/new-songs');
  await show(StartScreen);
  assert.match(all(), /2new songs to check\(2 already skipped previously\).*1 song chosen, but not added yet/);
  assert.match(all(), /Continue from where I left off \(3\/5\)/);
});

/** How far the bar under the title is, in %. */
const bar = () =>
  parseFloat(
    ui.root.findByProps({ accessibilityLabel: 'Position in the song' }).findAllByType('View' as any)[1].props.style
      .width,
  );

test('without a device the message names Restart, and one tap on it goes on', async () => {
  await listen();
  await tap('Copy');
  spotify.error = new SpotifyError('Player command failed: No active device found', 404, 'NO_ACTIVE_DEVICE');
  spotify.playing = false;
  spotify.fail = { play: 1 };
  await tap('Skip');
  assert.match(all(), /Spotify isn't running on any device\..*, then tap Restart\./);
  assert.ok(!all().includes('press play'));
  await wait(7_000);
  assert.ok(Math.abs(bar() - 25) < 0.1, 'nothing plays: the bar stands still');
  await tap('Restart');
  assert.ok(!all().includes("Spotify isn't running"));
  assert.equal(spotify.now, 'n3');
  assert.equal(spotify.playing, true);
  assert.match(all(), /Song n3.*3\/5.*1 song added, 1 skipped/);
});

test('the bar shows the position in the song', async () => {
  await listen();
  await wait(4_000);
  const near = (what: string) => {
    const real = (spotify.position / 60_000) * 100;
    assert.ok(Math.abs(bar() - real) < 1.5, `${what}: ${bar()} instead of ${real}`);
  };
  near('from 25 %');
  const before = bar();
  await wait(1_000);
  assert.ok(bar() > before + 0.8, 'moves between two checks');
  spotify.userSeeks(45_000);
  await wait(3_500);
  near('moved in Spotify');
  await tap('Copy', 0);
  assert.ok(Math.abs(bar() - 25) < 1, `nothing left of the song before: ${bar()}`);
  await wait(4_000);
  near('next song');
  await tap('Restart', 0);
  assert.ok(bar() < 1, 'from the beginning');
  await wait(1_000);
  assert.ok(bar() < 4, `no old position: ${bar()}`);
  await wait(3_000);
  near('after Restart');
  spotify.userPauses();
  await wait(3_000);
  near('paused');
  const still = bar();
  await wait(1_500);
  assert.equal(bar(), still);
});

test('Forward 25% jumps on, adds up quick taps, and stops at 70 %', async () => {
  await listen();
  const forward = () => button('Forward 25%');
  const percent = () => (spotify.position / 60_000) * 100;
  const seeks = () => spotify.commands.filter((c) => c.startsWith('seek')).length;
  await wait(3_500);
  assert.equal(forward().props.disabled, false);
  const [start, before] = [percent(), seeks()];
  spotify.slow = { seek: 700 };
  // Faster than Spotify answers and faster than the guard against double taps.
  await tap('Forward 25%', 50);
  assert.ok(Math.abs(bar() - start - 25) < 2, `at once: ${bar()}`);
  if (start < 45) await tap('Forward 25%', 50);
  assert.equal(forward().props.disabled, true, 'past 70 %');
  await act(async () => forward().props.onPress());
  for (let i = 0; i < 8; i++) {
    await wait(400);
    assert.ok(bar() > start + 49, `the bar does not go back: ${bar()}`);
  }
  assert.ok(Math.abs(percent() - start - 50 - 5.5) < 3, `Spotify is there too: ${percent()}`);
  assert.equal(seeks() - before, 2);
  spotify.slow = {};
  await tap('Restart', 50);
  assert.equal(forward().props.disabled, false, 'at once, also before the song plays');
  await wait(3_500);
  assert.equal(forward().props.disabled, false);
  spotify.userSeeks(41_000);
  await wait(3_000);
  assert.equal(forward().props.disabled, true);
  spotify.userSeeks(30_000);
  await wait(3_000);
  assert.equal(forward().props.disabled, false);
  assert.equal(ns.round!.index, 0);
});

test('a jump that fails says so and the bar goes back', async () => {
  await listen();
  await wait(3_500);
  const start = bar();
  spotify.error = new SpotifyError('Player command failed: No active device found', 404, 'NO_ACTIVE_DEVICE');
  spotify.fail = { seek: 1 };
  await tap('Forward 25%');
  assert.match(all(), /then tap Restart\./);
  assert.ok(bar() < start + 5, `${bar()}`);
});

test('Copy right after Forward: the next song still starts at 25 %', async () => {
  await listen();
  await wait(3_500);
  spotify.slow = { seek: 500 };
  await tap('Forward 25%', 50);
  await tap('Copy', 1_500);
  assert.equal(spotify.now, 'n2');
  assert.ok(spotify.position < 18_000, `${spotify.position}`);
});

/** The Spotify app on the phone: a song takes a second to load; until then the old one plays and seeks are ignored. */
function phone() {
  let loading: ReturnType<typeof setTimeout> | null = null;
  const lost: number[] = [];
  device.os = 'android';
  device.remote = {
    isSpotifyInstalled: () => true,
    isConnected: () => true,
    connect: async () => undefined,
    disconnect: () => undefined,
    play: async (uri: string) => {
      if (spotify.fail.play > 0) return spotify.client.play(uri);
      if (loading) clearTimeout(loading);
      loading = setTimeout(() => {
        loading = null;
        void spotify.client.play(uri);
      }, 1_000);
    },
    seekTo: async (ms: number) => (loading ? void lost.push(ms) : spotify.client.seek(ms)),
    pause: async () => {
      if (loading) clearTimeout(loading);
      loading = null;
      return spotify.client.pause();
    },
    getPlayerState: async () => ({
      isPaused: !spotify.playing,
      positionMs: spotify.position,
      trackUri: spotify.uri,
      durationMs: 60_000,
    }),
  };
  return lost;
}
for (const how of ['online', 'direct'] as const) {
  const percent = () => (spotify.position / 60_000) * 100;
  /** The first song plays; then each start takes about a second. Returns the seeks Spotify ignored. */
  const begin = async () => {
    const lost = how === 'direct' ? phone() : [];
    await listen();
    if (how === 'online') spotify.slow = { play: 900 };
    await wait(4_000);
    spotify.commands = [];
    return lost;
  };
  const seeks = () => spotify.commands.filter((c) => c.startsWith('seek')).map((c) => +c.slice(5));

  test(`${how}: taps on Forward before the new song plays add up and are sent once it does`, async () => {
    const lost = await begin();
    await tap('Copy', 50);
    assert.equal(button('Forward 25%').props.disabled, false, 'at once');
    assert.ok(Math.abs(bar() - 25) < 0.5);
    await tap('Forward 25%', 50);
    assert.ok(Math.abs(bar() - 50) < 0.5, `the bar at once: ${bar()}`);
    await tap('Forward 25%', 50);
    assert.ok(Math.abs(bar() - 75) < 0.5);
    assert.equal(button('Forward 25%').props.disabled, true, 'past 70 %');
    assert.equal(spotify.now, 'n1', 'the song before still plays');
    assert.deepEqual(seeks(), [], 'and is left alone');
    for (let i = 0; i < 12; i++) {
      await wait(400);
      assert.ok(bar() >= 74.5, `the bar does not go back: ${bar()}`);
    }
    assert.equal(spotify.now, 'n2');
    assert.ok(percent() > 78 && percent() < 86, `${percent()}`);
    assert.ok(Math.abs(bar() - percent()) < 2);
    assert.equal(seeks().at(-1), 45);
    assert.equal(seeks().filter((s) => s >= 30).length, 1, 'one jump, not one per tap');
    assert.deepEqual(lost, []);
  });

  test(`${how}: the bar moves as soon as the song has started`, async () => {
    await begin();
    await tap('Copy', 2_300);
    assert.equal(spotify.now, 'n2');
    assert.ok(bar() > 25.2 && Math.abs(bar() - percent()) < 2.5, `${bar()} and ${percent()}`);
  });

  for (const next of ['Copy', 'Skip', 'Go back', 'Restart'])
    test(`${how}: ${next} drops a tap on Forward that still waits`, async () => {
      await begin();
      await tap('Copy', 450);
      await tap('Forward 25%', 50);
      await tap(next, 4_500);
      const at = next === 'Restart' ? 0 : 25;
      assert.equal(spotify.now, { Copy: 'n3', Skip: 'n3', 'Go back': 'n1', Restart: 'n2' }[next]);
      assert.ok(percent() >= at && percent() < at + 9, `${percent()}`);
      assert.ok(Math.abs(bar() - percent()) < 2);
      assert.ok(!seeks().some((s) => s >= 30));
    });

  test(`${how}: leaving or ending drops it too`, async () => {
    await begin();
    await tap('Copy', 450);
    await tap('Forward 25%', 50);
    await show(StartScreen);
    await wait(4_000);
    assert.equal(spotify.playing, false);
    assert.ok(!seeks().some((s) => s >= 30));
    await tap('Continue listening');
    await show(ListenScreen);
    await wait(3_000);
    await tap('Skip', 450);
    await tap('Forward 25%', 50);
    await tap('End & add 1 song', 3_000);
    assert.ok(!seeks().some((s) => s >= 30));
    assert.deepEqual(ids('dst'), ['old1', 'x1', 'n1']);
  });

  test(`${how}: the song does not start: the tap is dropped and the bar goes back`, async () => {
    await begin();
    spotify.error = new SpotifyError('Player command failed: No active device found', 404, 'NO_ACTIVE_DEVICE');
    spotify.fail = { play: 1 };
    spotify.slow = { play: 700 };
    await tap('Copy', 450);
    await tap('Forward 25%', 50);
    assert.ok(Math.abs(bar() - 50) < 0.5);
    await wait(2_000);
    assert.match(all(), /then tap Restart\./);
    assert.ok(Math.abs(bar() - 25) < 0.5, `${bar()}`);
    assert.equal(button('Forward 25%').props.disabled, true);
    assert.deepEqual(seeks(), []);
    await tap('Restart', 4_000);
    assert.equal(spotify.now, 'n2');
    assert.ok(percent() < 9);
  });
}

test('a double tap decides one song', async () => {
  await listen();
  await act(async () => {
    button('Copy').props.onPress();
    await settle();
    button('Copy').props.onPress();
    await settle();
  });
  await wait(600);
  assert.equal(ns.round!.index, 1);
  assert.equal(ns.waiting, 1);
});

test('leaving stops the music and keeps the choices, also when the app is closed', async () => {
  await listen();
  await tap('Copy');
  await tap('Skip', 100);
  await show(StartScreen);
  await wait(3000);
  assert.equal(spotify.playing, false);
  await act(async () => ui.unmount());
  await wait(500);
  await listen();
  assert.equal(ns.round!.index, 2);
  assert.match(all(), /Song n3.*3\/5.*1 song added, 1 skipped/);
  assert.deepEqual(ids('dst'), ['old1', 'x1']);
});

test('without a connection nothing is lost, and trying again adds the songs once', async () => {
  await listen();
  await tap('Copy');
  await tap('Copy');
  refuse = 1;
  const said: string[] = [];
  (globalThis as any).window = { alert: (m: string) => said.push(m) };
  await tap('End & add 2 songs');
  delete (globalThis as any).window;
  assert.match(said.join(), /Could not add the songs.*No connection.*Your choices are kept/s);
  assert.match(all(), /2 songs added.*End & add 2 songs/);
  await tap('End & add 2 songs');
  assert.deepEqual(ids('dst'), ['old1', 'x1', 'n1', 'n2']);
});

test('after the last song the music stops and only ending is left; the song’s end decides nothing', async () => {
  playlists.src = playlists.src.slice(0, 2);
  await listen();
  spotify.userSeeks(58_000);
  await wait(9_000);
  assert.equal(ns.round!.index, 0);
  assert.equal(spotify.playing, false, 'what Spotify went on with is paused');
  assert.match(all(), /Song ended/);
  await tap('Skip');
  await tap('Skip', 3000);
  assert.equal(spotify.playing, false);
  assert.match(all(), /That was the last song.*2\/2/);
  assert.equal(button('Copy').props.disabled, true);
  await tap('End without adding songs');
  assert.equal(nav.went.at(-1), '/new-songs/added');
  assert.deepEqual(ids('dst'), ['old1', 'x1']);
});

test('previously skipped songs are marked when they are included', async () => {
  await listen();
  await tap('Skip');
  await tap('End without adding songs');
  await show(StartScreen);
  const include = ui.root.find(
    (n) => n.props.accessibilityLabel === 'Include previously skipped' && 'onValueChange' in n.props,
  );
  const goOn = ui.root.findAll((n) => 'onValueChange' in n.props)[0];
  await act(async () => {
    include.props.onValueChange(true);
    goOn.props.onValueChange(false);
  });
  assert.match(all(), /5new songs to check\(1 of them skipped previously\)/);
  await tap('Start listening');
  await show(ListenScreen);
  assert.match(all(), /1\/5/);
  assert.match(text(button('Skip')), /Previously skipped/);
  await tap('Skip');
  await tap('Go back');
  assert.match(text(button('Skip')), /✓ Your choice/);
});

test('a song put back from the list counts as one to check', async () => {
  await open(AlreadyThereScreen);
  assert.equal(nav.went.at(-1), '/new-songs', 'needs the start screen first');
  await show(StartScreen);
  await show(AlreadyThereScreen);
  const list = ui.root.findByType('FlatList' as any);
  assert.deepEqual(
    list.props.data.map((r: any) => r.title ?? r.match.kind),
    ['Different length · 1', 'length'],
  );
  await act(async () => ns.putBack('n6', true));
  await show(StartScreen);
  assert.match(all(), /6new songs to checkIncludes 1 you put back0 are already in/);
});
