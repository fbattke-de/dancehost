import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import TempoScreen from '../src/app/bpm/[id]';
import AddedScreen from '../src/app/new-songs/added';
import AlreadyThereScreen from '../src/app/new-songs/already';
import ListenScreen from '../src/app/new-songs/listen';
import StartScreen from '../src/app/new-songs/index';
import type { Track } from '../src/engine/types';
import { bpmOf, setBpm } from '../src/lib/bpm';
import { SpotifyError } from '../src/lib/spotify';
import { KEYS } from '../src/lib/storage';
import { AuthContext } from '../src/state/auth';
import { DataProvider } from '../src/state/data';
import { NewSongsProvider, useNewSongs } from '../src/state/newSongs';
import { PartyProvider } from '../src/state/party';
import { dismissUndo, runUndo, useUndoInfo } from '../src/state/undo';
import { FakeSpotify, settle, song, wait } from './sim';
import { AccessibilityInfo, device, nav, resetDevice } from './stubs';

const mine = { ownerId: 'me', ownerName: 'Me', trackCount: 0 };
const theirs = { id: 'src', name: 'Friday', ownerId: 'zoe', ownerName: 'zoe', trackCount: 6 };
const lists = [
  { ...mine, id: 'dst', name: 'All Lindy' },
  { ...mine, id: 'other', name: 'Other' },
];

let spotify: FakeSpotify;
let playlists: Record<string, Track[]>;
let refuse: number;
/** What Spotify lists of a playlist. */
let listed: (t: Track[]) => Track[];
/** Tempos the online service knows, and how long it takes. */
let online: Record<string, number>;
let onlineMs: number;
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
    playlistTracks: async (id: string) => listed(playlists[id]),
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
      // The panel for the song before has its own Copy and Skip.
      !(/^(Copy|Skip) /.test(n.props.accessibilityLabel ?? '') && n.props.accessibilityLabel !== name) &&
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
  listed = (t) => [...t];
  online = {};
  onlineMs = 0;
  globalThis.fetch = (async (url: string) => {
    if (onlineMs) await new Promise((r) => setTimeout(r, onlineMs));
    const asked = url.split('ids=')[1].split(',');
    const content = asked.filter((x) => online[x]).map((x) => ({ href: `https://x/track/${x}`, tempo: online[x] }));
    return new Response(JSON.stringify({ content }));
  }) as unknown as typeof fetch;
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
  assert.match(all(), /1 song added to All Lindy2 skipped · 2 not decided yetSkipped songs won’t come up again/);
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
  await tap('Skip');
  await tap('Go back');
  await tap('Skip');
  await wait(6_500);
  spotify.userSeeks(58_000);
  await wait(9_000);
  assert.equal(ns.round!.index, 1);
  assert.equal(spotify.playing, false, 'nothing else starts');
  assert.match(all(), /Song ended/);
  assert.equal(ns.open.length, 1);
  await tap('Go back');
  assert.equal(spotify.now, 'n1');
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

/** Lets the song that plays reach its end. */
const toTheEnd = async (ms = 5_000) => {
  await wait(6_500);
  spotify.userSeeks(57_000);
  await wait(ms);
};
const counted = () =>
  all()
    .match(/(\d+) songs? added, (\d+) skipped/)!
    .slice(1)
    .map(Number);

test('a song that ends undecided: the next one plays from its beginning, and it comes up again', async () => {
  await listen();
  await tap('Copy');
  await toTheEnd();
  assert.equal(spotify.now, 'n3');
  assert.ok(spotify.position < 4_000, `from the beginning: ${spotify.position}`);
  assert.ok(bar() < 7);
  assert.ok(!spotify.started.some((x) => x.startsWith('autoplay')), 'Spotify adds nothing of its own');
  assert.match(all(), /Song n3.*3\/5/);
  assert.deepEqual(counted(), [1, 0], 'n2 is not counted');
  await tap('Skip');
  assert.ok(spotify.position >= 15_000, 'after a tap, 25 % in as before');
  await tap('Go back');
  await tap('Go back');
  assert.equal(spotify.now, 'n2');
  assert.ok(!all().includes('Your choice'));
  await tap('Go back');
  assert.match(text(button('Copy')), /✓ Your choice/);
  await toTheEnd();
  assert.deepEqual(counted(), [1, 1], 'a choice from before stays');
  assert.equal(spotify.now, 'n2');

  await tap('End & add 1 song');
  await show(AddedScreen);
  assert.match(all(), /1 skipped · 3 not decided yet/);
  await tap('Continue with the other 3');
  await show(ListenScreen);
  assert.match(all(), /Song n2.*3\/5/);
  await show(StartScreen);
  assert.match(all(), /Continue from where I left off \(2\/5\)/);
});

test('an undecided song can still be decided after going back, in the order of the round', async () => {
  await listen();
  await toTheEnd();
  await tap('Copy');
  await tap('Go back');
  await tap('Go back');
  await tap('Copy');
  assert.deepEqual(counted(), [2, 0]);
  await tap('End & add 2 songs');
  assert.deepEqual(ids('dst').slice(-2), ['n1', 'n2']);
});

/** The song that can still be decided at the top. */
const previous = () => all().match(/Previous: (Song n\d)/)?.[1];

test('a song that ends undecided can be decided at the top for 30 seconds', async () => {
  phone();
  AccessibilityInfo.said.length = 0;
  await listen();
  assert.equal(previous(), undefined);
  await toTheEnd();
  assert.equal(previous(), 'Song n1');
  assert.equal(AccessibilityInfo.said.length, 1);
  assert.match(AccessibilityInfo.said[0], /Song n1/);
  const n = spotify.commands.length;
  await tap('Copy Song n1');
  assert.equal(previous(), undefined);
  assert.deepEqual(counted(), [1, 0]);
  assert.equal(ns.round!.index, 1);
  assert.equal(spotify.now, 'n2');
  assert.equal(spotify.commands.length, n, 'the song plays on untouched');
  await toTheEnd();
  await tap('Skip Song n2');
  assert.deepEqual(counted(), [1, 1]);
  await tap('End & add 1 song');
  assert.deepEqual(ids('dst').slice(-1), ['n1']);
  await show(StartScreen);
  assert.deepEqual(
    ns.found!.view.skipped.map((t) => t.id),
    ['n2'],
    'remembered as skipped',
  );
});

test('the panel closes after 30 seconds, and the song stays undecided', async () => {
  await listen();
  await toTheEnd();
  await wait(24_000);
  assert.equal(previous(), 'Song n1');
  await wait(6_000);
  assert.equal(previous(), undefined);
  assert.deepEqual(counted(), [0, 0]);
  await tap('End without adding songs');
  await show(StartScreen);
  assert.match(all(), /5new songs to check/);
});

test('the panel stays for the same song when the current one is decided, and changes with a newer one', async () => {
  await listen();
  await toTheEnd();
  await tap('Skip');
  assert.equal(previous(), 'Song n1');
  await tap('Copy');
  assert.equal(previous(), 'Song n1');
  assert.deepEqual(counted(), [1, 1]);
  await tap('Copy Song n1');
  assert.deepEqual(counted(), [2, 1]);
  assert.deepEqual(
    ns.open.map((d) => d.track.id),
    ['n1', 'n2', 'n3'],
  );
  assert.equal(ns.round!.index, 3);
  await toTheEnd();
  assert.equal(previous(), 'Song n4');
});

test('another undecided song takes over the panel, with its own 30 seconds', async () => {
  await listen();
  await toTheEnd();
  await toTheEnd();
  assert.equal(previous(), 'Song n2');
  await wait(24_000);
  assert.equal(previous(), 'Song n2');
  await wait(6_000);
  assert.equal(previous(), undefined);
});

test('the panel closes with a late tap, going back, ending and leaving', async () => {
  await listen();
  await wait(6_500);
  spotify.userSeeks(57_000);
  while (ns.round!.index === 0) await wait(50);
  await wait(300);
  assert.equal(previous(), 'Song n1');
  await tap('Skip');
  assert.equal(previous(), undefined);
  assert.deepEqual(counted(), [0, 1]);
  assert.equal(ns.round!.index, 1);
  await toTheEnd();
  assert.equal(previous(), 'Song n2');
  await tap('Skip');
  await tap('Go back');
  assert.equal(previous(), 'Song n2', 'not that song yet');
  await tap('Go back');
  assert.equal(previous(), undefined);
  await toTheEnd();
  assert.equal(previous(), 'Song n2');
  await show(StartScreen);
  await tap('Continue listening');
  await show(ListenScreen);
  assert.equal(previous(), undefined);
});

test('no panel for a song with a choice, or after the last song', async () => {
  playlists.src = playlists.src.slice(0, 2);
  await listen();
  await tap('Copy');
  await tap('Go back');
  await toTheEnd();
  assert.equal(ns.round!.index, 1);
  assert.equal(previous(), undefined);
  await toTheEnd();
  assert.match(all(), /Song ended/);
  assert.equal(previous(), undefined);
});

test('at the end of the last song nothing starts; going back and ending work', async () => {
  playlists.src = playlists.src.slice(0, 2);
  await listen();
  await tap('Copy');
  await toTheEnd(8_000);
  assert.equal(ns.round!.index, 1);
  assert.equal(spotify.playing, false);
  assert.match(all(), /Song ended.*2\/2.*1 song added, 0 skipped/);
  const n = spotify.commands.length;
  await wait(20_000);
  assert.equal(spotify.commands.length, n, 'stays quiet');
  await tap('Go back');
  assert.equal(spotify.now, 'n1');
  await tap('End & add 1 song');
  assert.deepEqual(ids('dst').slice(-1), ['n1']);
  await show(StartScreen);
  assert.match(all(), /1new song to check/);
});

test('pausing, jumping, another song or no connection are not the end of a song', async () => {
  await listen();
  await wait(6_500);
  spotify.userSeeks(50_000);
  await wait(3_000);
  spotify.userPauses();
  await wait(60_000);
  assert.equal(ns.round!.index, 0, 'paused');
  await tap('Restart');
  await wait(6_500);
  spotify.userPlays('spotify:track:else');
  await wait(20_000);
  assert.equal(ns.round!.index, 0, 'another song');
  assert.equal(spotify.now, 'else', 'and it is left alone');
  await tap('Restart');
  await wait(6_500);
  await tap('Forward 25%');
  await tap('Forward 25%');
  await wait(4_000);
  assert.equal(ns.round!.index, 0, 'jumped');
  await tap('Restart');
  await wait(6_500);
  spotify.error = new SpotifyError('No connection', 0, 'NETWORK');
  spotify.fail = { playback: 1_000 };
  await wait(20_000);
  assert.equal(ns.round!.index, 0, 'no connection');
  spotify.fail = {};
  await wait(12_000);
  assert.equal(spotify.now, 'n1');
  assert.equal(ns.round!.index, 0, 'back again');
});

test('set to repeat, the song still ends', async () => {
  await listen();
  // The check that goes on in time is missed.
  await wait(6_500);
  spotify.userSeeks(50_000);
  await wait(3_000);
  spotify.fail = { playback: 3 };
  spotify.queued = ['spotify:track:n1'];
  await wait(12_000);
  assert.equal(ns.round!.index, 1);
  assert.equal(spotify.now, 'n2');
});

for (const late of [false, true])
  test(`Copy ${late ? 'just after' : 'just before'} the song ends decides that song, once`, async () => {
    await listen();
    await wait(6_500);
    spotify.userSeeks(50_000);
    await wait(3_000);
    while (ns.round!.index === 0 && (late || spotify.position < 59_600)) await wait(50);
    await wait(late ? 300 : 0);
    await tap('Copy', 5_000);
    assert.deepEqual(
      ns.open.map((d) => d.track.id),
      ['n1'],
    );
    assert.equal(ns.round!.index, 1);
    assert.equal(spotify.now, 'n2');
  });

test('direct: goes on by itself in the Spotify app too', async () => {
  phone();
  await listen();
  await toTheEnd(6_000);
  assert.equal(ns.round!.index, 1);
  assert.equal(spotify.now, 'n2');
  assert.ok(spotify.position < 6_000);
});

test('a song skipped before and left undecided now comes up again when going on', async () => {
  await listen();
  await tap('Skip');
  await tap('End without adding songs');
  await show(StartScreen);
  await act(async () => ns.start({ goOn: false, skipped: true }));
  await show(ListenScreen);
  await toTheEnd();
  await tap('Skip');
  await tap('End without adding songs');
  assert.deepEqual(
    ns.found!.view.skippedAfter.map((t) => t.id),
    ['n1'],
  );
});

test('Jump in at: counts from the next song, is remembered, and Restart stays', async () => {
  await open(StartScreen);
  assert.match(all(), /Songs jump in at 25%\./);
  await tap('Start listening');
  await show(ListenScreen);
  const flip = () =>
    ui.root.find((n) => (n.type as unknown) === 'Pressable' && n.props['aria-label']?.startsWith('Jump in at'));
  assert.equal(flip().props['aria-checked'], false);
  await wait(3_000);
  const at = spotify.position;
  await act(async () => flip().props.onPress());
  await wait(1_000);
  assert.equal(flip().props['aria-checked'], true);
  assert.equal(flip().props['aria-label'], 'Jump in at: Start');
  assert.ok(spotify.position > at, 'the song goes on');
  await tap('Copy');
  assert.ok(spotify.position < 3_000);
  await tap('Go back');
  assert.ok(spotify.position < 3_000);
  await wait(3_000);
  await tap('Forward 25%');
  assert.ok(spotify.position > 15_000);
  await show(StartScreen);
  assert.match(all(), /Songs jump in at the start\./);
  await act(async () => ui.unmount());
  await wait(500);
  await listen();
  assert.equal(ns.fromStart, true, 'after closing the app');
  assert.ok(spotify.position < 3_000, 'the first song too');
  await act(async () => flip().props.onPress());
  await tap('Restart');
  assert.ok(spotify.position < 3_000);
  await toTheEnd();
  assert.ok(spotify.position < 4_000, 'after a song without a tap: always the beginning');
  await tap('Skip');
  assert.ok(spotify.position >= 15_000);
});

/** Adds the first songs of the round and shows the end screen. */
async function add(n: number) {
  await listen();
  for (let i = 0; i < n; i++) await tap('Copy');
  await tap(`End & add ${n} song${n === 1 ? '' : 's'}`);
  await show(AddedScreen);
}
/** The tempo screen as the end screen opens it. */
async function openTempos() {
  assert.equal(nav.went.at(-1), '/bpm/dst?added=1');
  nav.id = 'dst';
  nav.params = { added: '1' };
  await show(TempoScreen);
}
async function forget() {
  for (const id of ['n1', 'n2', 'n3', 'n4', 'n5', 'n6']) await setBpm(id, null);
}

test('end screen: tempos of the added songs, and tap through for the open ones', async () => {
  await forget();
  await setBpm('n2', 138);
  online = { n3: 168 };
  onlineMs = 3_000;
  await add(4);
  assert.match(all(), /Set the tempos nowLooking up tempos…Tap through these 3 songs/);
  assert.match(text(ui.root), /Artist n1looking up….*Artist n2✓ 138 bpm/);
  await wait(4_000);
  assert.match(all(), /2 without a tempo, 1 to confirm/);
  assert.match(all(), /Artist n1no bpm.*Artist n3168 bpm · online.*Artist n4no bpm/);

  // Spotify doesn't list the newest song yet.
  listed = (t) => t.slice(0, -1);
  await tap('Tap through these 3 songs');
  await openTempos();
  assert.equal(spotify.now, 'n1');
  assert.match(all(), /Song 1\/3/);
  const list = ui.root.findByType('FlatList' as any).props;
  assert.deepEqual(
    list.data.map((t: Track) => t.id),
    ['n1', 'n2', 'n3', 'n4'],
  );
  await tap('Skip ⏭');
  assert.equal(spotify.now, 'n3', 'n2 has its tempo');
  await tap('✓ Confirm 168 & next ⏭');
  assert.equal(spotify.now, 'n4');
  await tap('Stop');
  assert.equal(nav.went.at(-1), 'back');
  assert.equal(spotify.playing, false);
  await show(AddedScreen);
  assert.match(all(), /2 without a tempoTap through these 2 songs/);
  assert.match(all(), /Artist n3✓ 168 bpm/);

  await setBpm('n1', 100);
  await wait(100);
  await tap('Tap through this song');
  await openTempos();
  await setBpm('n4', 90);
  await tap('Next ⏭');
  assert.equal(nav.went.at(-1), 'back', 'after the last song');
  await show(AddedScreen);
  assert.match(all(), /✓ All 4 tempos are set/);
  assert.ok(!all().includes('Tap through'));
  await forget();
});

test('end screen: undo keeps the tempos; nothing added, no panel', async () => {
  await forget();
  await add(1);
  assert.match(all(), /1 without a tempoTap through this song/);
  await setBpm('n1', 120);
  await wait(100);
  assert.match(all(), /✓ The tempo is set/);
  await act(async () => {
    await runUndo();
    await settle();
  });
  assert.deepEqual(ids('dst'), ['old1', 'x1']);
  assert.equal(nav.went.at(-1), '/new-songs');
  assert.equal(bpmOf('n1'), 120);
  await forget();
  await show(StartScreen);
  await tap('Continue listening');
  await show(ListenScreen);
  await tap('Go back');
  await tap('Skip');
  await tap('End without adding songs');
  await show(AddedScreen);
  assert.ok(!/tempo/i.test(all()));
});

test('the tempo screen opened without a round behind it shows the whole playlist', async () => {
  nav.id = 'dst';
  nav.params = { added: '1' };
  await open(TempoScreen);
  await wait(1_000);
  assert.equal(ui.root.findByType('FlatList' as any).props.data.length, 2);
  assert.equal(spotify.commands.length, 0);
});
