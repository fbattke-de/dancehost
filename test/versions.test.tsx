// Duplicate songs: the same song by different artists. Keeping, hiding, removing, and undo.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import DuplicatesScreen from '../src/app/duplicates';
import type { Track } from '../src/engine/types';
import { KEYS } from '../src/lib/storage';
import { AuthContext } from '../src/state/auth';
import { DataProvider } from '../src/state/data';
import { DuplicatesProvider, useDuplicates } from '../src/state/duplicates';
import { PartyProvider } from '../src/state/party';
import { runUndo, useUndoInfo } from '../src/state/undo';
import { FakeSpotify, settle, wait } from './sim';
import { device, resetDevice } from './stubs';

const tr = (id: string, name: string, artist: string, sec: number): Track => ({
  id,
  uri: `spotify:track:${id}`,
  name,
  artists: [artist],
  durationMs: sec * 1000,
  isrc: `I${id}`,
});
const peggy = tr('p', 'Fever', 'Peggy Lee', 20);
const ella = tr('e', 'Fever', 'Ella Fitzgerald', 24);
const ray = tr('r', 'Fever', 'Ray Charles', 21);
const other = tr('o', 'Jive at Five', 'Count Basie', 17);

/** What the app said in a message. */
let said: string[];
(globalThis as any).window = { alert: (m: string) => said.push(m) };

let ui: ReactTestRenderer;
let lists: Record<string, Track[]>;
let locked: string[];
let dup: ReturnType<typeof useDuplicates>;
let label: string | null;
let spotify: FakeSpotify;

async function open() {
  const client = {
    ...spotify.client,
    myPlaylists: async () =>
      Object.keys(lists).map((id) => ({
        id,
        name: `List ${id}`,
        ownerId: 'me',
        ownerName: 'Me',
        trackCount: lists[id].length,
      })),
    playlistTracks: async (id: string) => lists[id],
    lastAdded: async () => null,
    removeCopies: async (id: string, ids: string[]) => {
      if (locked.includes(id)) throw new Error('Spotify is busy');
      const before = lists[id];
      lists[id] = before.filter((t) => !ids.includes(t.id));
      return { id, before };
    },
    restoreCopies: async ({ id, before }: { id: string; before: Track[] }) => {
      if (locked.includes(id)) throw new Error('Spotify is busy');
      lists[id] = before;
    },
  };
  const auth: any = { client, loggedIn: true, user: { id: 'me' }, clientId: 'c' };
  const Probe = () => {
    dup = useDuplicates();
    label = useUndoInfo()?.label ?? null;
    return null;
  };
  await act(async () => {
    ui = create(
      <AuthContext.Provider value={auth}>
        <DataProvider>
          <PartyProvider>
            <DuplicatesProvider>
              <Probe />
              <DuplicatesScreen />
            </DuplicatesProvider>
          </PartyProvider>
        </DataProvider>
      </AuthContext.Provider>,
    );
    await settle();
  });
  await wait(1_500);
}
beforeEach(() => {
  resetDevice();
  device.os = 'web';
  spotify = new FakeSpotify();
  globalThis.fetch = (async () => new Response(JSON.stringify({ content: [] }))) as typeof fetch;
  lists = { A: [peggy, ella, ray, other], B: [ray, other] };
  locked = [];
  said = [];
});
afterEach(async () => {
  await act(async () => ui.unmount());
});

const ids = (id: string) => lists[id].map((t) => t.id).join('');
const shown = () => [
  dup.found!.insideVersions.filter((i) => !i.group.kept).map((i) => i.group.recordings.length),
  dup.found!.acrossVersions.filter((g) => !g.kept).map((g) => g.recordings.length),
];
const go = (fn: () => unknown) =>
  act(async () => {
    await fn();
    await settle();
  });
const recs = (...want: string[]) =>
  dup.found!.acrossVersions[0].recordings.filter((r) => want.includes(r.versions[0].track.id));
const list = () => ui.root.findByType('FlatList' as any).props;
/** The part above the list, which the stand-in for FlatList doesn't draw. */
const words = (n: any): string =>
  Array.isArray(n)
    ? n.map(words).join('')
    : n && typeof n === 'object'
      ? `${n.props.label ?? ''}${words(n.props.children)} `
      : typeof n === 'string' || typeof n === 'number'
        ? String(n)
        : '';
const head = () => words(list().ListHeaderComponent);

test('keep all: hidden, stored, counted out, and back with undo', async () => {
  await open();
  assert.deepEqual(shown(), [[3], [3]]);
  assert.match(head(), /Same playlist 1.*Across playlists 3.*Multiple versions 1/);
  assert.equal(dup.summary!.inside, 1);
  await go(() => dup.keepVersions(dup.found!.insideVersions[0].group, true));
  assert.deepEqual(shown(), [[], []]);
  assert.match(label!, /kept all 3 versions/);
  assert.match(head(), /Same playlist 0.*Across playlists 2.*1 song hidden because you kept all versions/);
  assert.deepEqual([dup.summary!.inside, dup.summary!.perPlaylist], [0, {}]);
  assert.equal(Object.values(JSON.parse(device.store.get(KEYS.dupAnswers)!)).filter((a) => a === 'kept').length, 3);
  await go(runUndo);
  assert.deepEqual(shown(), [[3], [3]]);
  await go(() => dup.keepVersions(dup.found!.insideVersions[0].group, true));
  await go(() => dup.keepVersions(dup.found!.insideVersions[0].group, false));
  assert.deepEqual(shown(), [[3], [3]], 'chosen under Show hidden');
});

test('removing from two playlists: the kept ones are remembered, undo takes all back', async () => {
  await open();
  const group = dup.found!.acrossVersions[0];
  const versions = recs('r')[0].versions;
  const removals = ['A', 'B'].map((playlistId) => ({ playlistId, versions }));
  await go(async () => assert.equal(await dup.removeVersions(group, removals, recs('p', 'e')), null));
  assert.deepEqual([ids('A'), ids('B'), shown()], ['peo', 'o', [[], []]]);
  assert.match(label!, /removed from 2 playlists/);
  await go(runUndo);
  assert.deepEqual([ids('A'), ids('B'), shown()], ['pero', 'ro', [[3], [3]]]);
});

test('one playlist cannot be changed: it says which, and undo is for the other', async () => {
  await open();
  const group = dup.found!.acrossVersions[0];
  const versions = recs('r')[0].versions;
  const removals = ['A', 'B'].map((playlistId) => ({ playlistId, versions }));
  locked = ['B'];
  let problem: string | null = null;
  await go(async () => (problem = await dup.removeVersions(group, removals, recs('p', 'e'))));
  assert.equal(problem, 'Removed from “List A”, but not from “List B”: Spotify is busy');
  assert.deepEqual([ids('A'), ids('B'), label], ['peo', 'ro', 'Removed from “List A”']);
  assert.deepEqual(shown(), [[], [3]], 'still in the other playlist');
  await go(runUndo);
  assert.deepEqual([ids('A'), shown()], ['pero', [[3], [3]]]);
  locked = ['A', 'B'];
  await go(() => assert.rejects(dup.removeVersions(group, removals, recs('p', 'e')), /Spotify is busy/));
  assert.deepEqual([shown(), dup.found!.acrossVersions[0].kept], [[[3], [3]], false], 'nothing remembered');
});

test('a different song leaves the group; undo brings it back', async () => {
  await open();
  await go(() => dup.notThisSong(dup.found!.acrossVersions[0], recs('r')));
  assert.deepEqual(shown(), [[2], []]);
  assert.match(label!, /one is a different song/);
  assert.equal(ids('A'), 'pero');
  await go(runUndo);
  assert.deepEqual(shown(), [[3], [3]]);
});

// What was started in the panel stops with the decision.
const text = (n: ReactTestInstance | string): string => (typeof n === 'string' ? n : n.children.map(text).join(''));
const sheet = () => ui.root.findAll((n) => (n.type as unknown) === 'Modal' && n.props.visible)[0];
const press = async (name: string | RegExp, at = 0) => {
  const fits = (t: string) => (typeof name === 'string' ? t === name : name.test(t));
  const found = sheet().findAll(
    (n) =>
      (n.type as unknown) === 'Pressable' &&
      !!n.props.onPress &&
      (fits(n.props.accessibilityLabel ?? '') || fits(text(n))),
  );
  assert.ok(found[at], `no ${name}`);
  await go(() => found[at].props.onPress());
  await wait(600);
};
/** Opens the sheet of the first finding of this kind under Same playlist. */
const openSheet = async (kind: 'versions' | 'recording') => {
  const { data, renderItem } = list();
  const item = data.find((x: any) => x.kind === kind);
  await go(() => renderItem({ item, index: 0 }).props.onPress());
  assert.ok(sheet());
};
/** Ella, Peggy, Ray are the rows. */
const listenTo = async (row: number, id: string) => {
  await press('Listen', row);
  assert.deepEqual([spotify.now, spotify.playing], [id, true]);
};
const pauses = () => spotify.commands.filter((c) => c === 'pause').length;

const DECISIONS: [string, () => Promise<void>][] = [
  ['keep all', () => press(/^Keep all 3/)],
  ['remove', async () => (await press('Keep Ray Charles'), await press(/^Remove 1 song/))],
  ['different song', async () => (await press('Keep Ray Charles'), await press(/different song$/))],
];
for (const [name, decide] of DECISIONS)
  test(`${name}: the song started in the panel stops, and undo leaves it stopped`, async () => {
    await open();
    await openSheet('versions');
    await listenTo(2, 'r');
    await wait(8_000);
    await decide();
    assert.equal(sheet(), undefined);
    assert.deepEqual([spotify.playing, pauses()], [false, 1]);
    await go(runUndo);
    await wait(8_000);
    assert.deepEqual([spotify.playing, pauses(), shown()], [false, 1, [[3], [3]]]);
  });

test('the panel for the same recording does the same', async () => {
  const copy = { ...peggy, id: 'p2', uri: 'spotify:track:p2' };
  for (const decision of [/^Remove the other/, 'Not the same song']) {
    lists = { A: [peggy, copy] };
    spotify = new FakeSpotify();
    await open();
    await openSheet('recording');
    await listenTo(0, 'p');
    await press(decision);
    assert.equal(sheet(), undefined);
    assert.equal(spotify.playing, false, String(decision));
    if (decision !== 'Not the same song') await act(async () => ui.unmount());
  }
});

test('a failed removal or closing without a decision lets the song play on', async () => {
  await open();
  await openSheet('versions');
  await listenTo(2, 'r');
  locked = ['A'];
  await press('Keep Ray Charles');
  await press(/^Remove 1 song/);
  await wait(8_000);
  assert.ok(sheet(), 'still open');
  assert.match(said.join(), /Spotify is busy/);
  assert.deepEqual([spotify.playing, pauses()], [true, 0]);
  await go(() => sheet().props.onRequestClose());
  await wait(8_000);
  assert.equal(sheet(), undefined);
  assert.deepEqual([spotify.playing, pauses()], [true, 0]);
  // Opened again: the song is from before.
  await openSheet('versions');
  await press(/^Keep all 3/);
  await wait(8_000);
  assert.deepEqual([spotify.playing, pauses()], [true, 0]);
});

test('other music plays on, also when it was started only just now', async () => {
  await open();
  spotify.userPlays('spotify:track:x1');
  await openSheet('versions');
  await press(/^Keep all 3/);
  await wait(8_000);
  assert.deepEqual([spotify.now, spotify.playing], ['x1', true]);
  await go(() => dup.keepVersions(dup.found!.insideVersions[0].group, false));
  await openSheet('versions');
  await listenTo(2, 'r');
  spotify.userPlays('spotify:track:x1');
  await press(/^Keep all 3/);
  await wait(8_000);
  assert.deepEqual([spotify.now, spotify.playing, pauses()], ['x1', true, 0]);
});

test('a pause that fails changes nothing about the decision and shows no message', async () => {
  await open();
  await openSheet('versions');
  await listenTo(2, 'r');
  await wait(8_000);
  spotify.fail = { pause: 9 };
  await press(/^Keep all 3/);
  await wait(3_000);
  assert.equal(sheet(), undefined);
  assert.deepEqual([shown(), pauses()], [[[], []], 1]);
  assert.ok(!text(ui.root).includes('Bad gateway'));
  assert.deepEqual(said, []);
});

test('a song Spotify shows only after a moment stops too', async () => {
  await open();
  await openSheet('versions');
  await listenTo(2, 'r');
  spotify.fail = { playback: 2 };
  await press(/^Keep all 3/);
  await wait(5_000);
  assert.equal(spotify.playing, false);
});

test('a decision while the song is still starting stops it once it plays', async () => {
  await open();
  await openSheet('versions');
  spotify.slow = { play: 8_000 };
  await press('Listen', 2);
  await press(/^Keep all 3/);
  assert.equal(spotify.playing, false);
  await wait(7_000);
  assert.equal(spotify.now, 'r', 'it came through');
  await wait(3_000);
  assert.deepEqual([spotify.playing, pauses()], [false, 1]);
});
