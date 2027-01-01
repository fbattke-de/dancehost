import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBackup } from '../lib/backup';
import { countOthers, type GeneratorContext } from './generator';
import * as P from './party';
import type { PartyState, Ruleset, Track } from './types';

const song = (list: string, n: number, more: Partial<Track> = {}): Track => ({
  uri: `spotify:track:${list}${n}`,
  id: `${list}${n}`,
  name: `${list} ${n}`,
  artists: [`Artist ${list}${n}`],
  durationMs: 180_000,
  ...more,
});
const songs = (list: string, n: number, from = 0) => Array.from({ length: n }, (_, i) => song(list, from + i));
const mix = (id: string, ...entries: [string, number, object?][]): Ruleset => ({
  id,
  name: id,
  entries: entries.map(([playlistId, percent, extra]) => ({ playlistId, playlistName: playlistId, percent, ...extra })),
});
function seeded(seed = 7) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const from = (id: string) => ({ kind: 'ruleset' as const, id });
const context = (
  pools: Record<string, Track[]>,
  parties: PartyState[],
  more: Partial<GeneratorContext> = {},
  ...mixes: Ruleset[]
): GeneratorContext => ({
  rulesets: Object.fromEntries((mixes.length ? mixes : [mix('A', ['a', 100])]).map((m) => [m.id, m])),
  structures: {},
  pools,
  backupPlaylistId: null,
  rng: seeded(),
  avoidedKeys: P.avoidedKeysOf(parties),
  ...more,
});
/** A party where these songs played (for 20 s unless said otherwise). */
function played(id: string, tracks: Track[], ms = 20_000): PartyState {
  const p = tracks.reduce(P.addManual, { ...P.createParty(id, null), id });
  return { ...p, manual: p.manual.map((i) => ({ ...i, playedMs: ms })) };
}
const party = (avoid: string[] | null, source = from('A'), planMs: number | null = null) =>
  P.createParty('new', source, planMs, null, avoid);
const ids = (list: { track: Track }[]) => list.map((i) => i.track.id);

test('songs of other parties come last in the mix, marked, and still before the backup', () => {
  const pools = { a: songs('a', 10), z: songs('z', 5) };
  const ctx = context(pools, [played('old', songs('a', 6))], { backupPlaylistId: 'z' });
  for (let seed = 1; seed <= 20; seed++) {
    const { auto } = P.topUp(party(['old']), { ...ctx, rng: seeded(seed) }, 13);
    assert.deepEqual(ids(auto.slice(0, 4)).sort(), ['a6', 'a7', 'a8', 'a9']);
    assert.deepEqual(ids(auto.slice(4, 10)).sort(), ['a0', 'a1', 'a2', 'a3', 'a4', 'a5']);
    assert.deepEqual(
      auto.map((i) => [i.source, !!i.playedBefore]),
      auto.map((_, n) => [n < 10 ? 'rules' : 'backup', n >= 4 && n < 10]),
    );
  }
});

test('off, empty, or only deleted parties: nothing is avoided', () => {
  const ctx = context({ a: songs('a', 10) }, [played('old', songs('a', 10))]);
  for (const avoid of [null, [], ['gone']])
    assert.ok(P.topUp(party(avoid), ctx, 10).auto.every((i) => !i.playedBefore));
  const { avoid: _, ...before091 } = party(null);
  assert.equal(P.topUp(before091, ctx, 10).auto.length, 10);
});

test('only songs played for 20 seconds count, and the whole list of a plan', () => {
  const short = played('short', songs('a', 5), 19_999);
  const plan = P.topUp(party(null, from('A'), 5 * 180_000), context({ a: songs('a', 5, 5) }, []));
  assert.equal(P.songsPlayedOrPlanned(short).length, 0);
  assert.equal(P.songsPlayedOrPlanned(plan).length, 5);
  const ctx = context({ a: songs('a', 10) }, [short, plan]);
  const { auto } = P.topUp(party(['short', plan.id]), ctx, 5);
  assert.deepEqual(ids(auto).sort(), ['a0', 'a1', 'a2', 'a3', 'a4']);
});

test('other versions of a song are avoided too, and counted once', () => {
  const was = [
    song('x', 1, { name: 'Jersey Bounce', artists: ['Ella'] }),
    song('x', 2, { name: 'Shiny Stockings', isrc: 'US1' }),
    song('x', 3, { name: 'Jersey Bounce - 2011 Remaster', artists: ['Ella'] }),
  ];
  const now = [
    song('a', 1, { name: 'Jersey Bounce (Remastered)', artists: ['Ella'] }),
    song('a', 2, { name: 'Shiny Stockings live', isrc: 'us1' }),
    song('a', 3),
  ];
  const old = played('old', was);
  const ctx = context({ a: now }, [old]);
  assert.equal(P.avoidedSongs([old]).count, 2);
  assert.equal(countOthers(ctx, from('A'), P.avoidedSongs([old]).keys), 1);
  assert.deepEqual(
    P.topUp(party(['old']), ctx, 3).auto.map((i) => !!i.playedBefore),
    [false, true, true],
  );
});

test('artist spacing gives way before a song to avoid is used', () => {
  const same = songs('s', 4).map((t) => ({ ...t, artists: ['Same'] }));
  const ctx = context({ a: [...same, ...songs('a', 20)] }, [played('old', songs('a', 20))], { artistSpacing: 3 });
  const { auto } = P.topUp(party(['old']), ctx, 6);
  assert.deepEqual(ids(auto.slice(0, 4)).sort(), ['s0', 's1', 's2', 's3']);
  assert.ok(auto.slice(4).every((i) => i.playedBefore));
});

test('songs that come back follow the percentages', () => {
  const pools = { a: songs('a', 1000), b: songs('b', 1000) };
  const old = played('old', [...pools.a, ...pools.b]);
  const ctx = context(pools, [old], {}, mix('A', ['a', 80], ['b', 20]));
  const { auto } = P.topUp(party(['old']), ctx, 400);
  const a = auto.filter((i) => i.playlistId === 'a').length;
  assert.ok(Math.abs(a - 320) < 40, `${a} of 400`);
});

test('the backup prefers songs that are not avoided', () => {
  const ctx = context({ a: [], z: songs('z', 6) }, [played('old', songs('z', 4))], { backupPlaylistId: 'z' });
  const { auto } = P.topUp(party(['old']), ctx, 7);
  assert.deepEqual(ids(auto.slice(0, 2)).sort(), ['z4', 'z5']);
  assert.deepEqual(
    auto.map((i) => [i.source, !!i.playedBefore]),
    [...Array(2).fill(['backup', false]), ...Array(4).fill(['backup', true]), ['repeat', false]],
  );
});

test('recently added songs do not bring back a song to avoid while there are others', () => {
  const added = songs('n', 5).map((t) => ({ ...t, addedAt: new Date().toISOString() }));
  const ctx = context({ a: [...added, ...songs('a', 10)] }, [played('old', added)]);
  const p = P.createParty('p', from('A'), null, { days: 7, percent: 100 }, ['old']);
  const { auto } = P.topUp(p, ctx, 15);
  assert.ok(auto.slice(0, 10).every((i) => !i.isNew && !i.playedBefore));
  assert.ok(auto.slice(10).every((i) => i.isNew && i.playedBefore));
});

test('replacing, regenerating, moving and filling a plan avoid them too, also in a blend', () => {
  const pools = { a: songs('a', 60), b: songs('b', 60) };
  const old = played('old', [...songs('a', 20), ...songs('b', 20)]);
  const blends = {
    bl: {
      id: 'bl',
      name: 'bl',
      keys: [
        { atMs: 0, target: { kind: 'ruleset' as const, id: 'A' } },
        { atMs: 1_800_000, target: { kind: 'ruleset' as const, id: 'B' } },
      ],
    },
  };
  const ctx = context(pools, [old], { blends }, mix('A', ['a', 100]), mix('B', ['b', 100]));
  const clean = (s: PartyState) =>
    assert.ok([...s.manual, ...s.auto].every((i) => !i.playedBefore && Number(i.track.id.slice(1)) >= 20));
  let s = P.topUp(P.createParty('p', { kind: 'blend', id: 'bl' }, 15 * 180_000, null, ['old']), ctx);
  assert.equal(s.auto.length, 15);
  clean(s);
  for (const step of [
    (x: PartyState) => P.removeAuto(x, x.auto[2].key, ctx),
    (x: PartyState) => P.moveAutoToManual(x, x.auto[4].key, ctx),
    (x: PartyState) => P.regenerateFrom(x, x.auto[1].key, ctx),
    (x: PartyState) => P.setPlanMs(x, 18 * 180_000, ctx),
  ]) {
    s = step(s);
    clean(s);
  }
  // By hand, anything goes, and it gets no mark.
  const choice = { track: pools.a[3], playlistId: 'a', entryIndex: 0 };
  const chosen = P.chooseAuto(s, s.auto[0].key, choice, ctx);
  assert.equal(chosen.auto[0].track.id, 'a3');
  assert.ok(!chosen.auto[0].playedBefore);
  assert.equal(P.addManual(s, pools.a[4]).manual.at(-1)!.track.id, 'a4');
});

test('choosing a song for a marked spot takes the mark away', () => {
  const ctx = context({ a: songs('a', 5) }, [played('old', songs('a', 5))]);
  const s = P.topUp(party(['old']), ctx, 3);
  assert.ok(s.auto[0].playedBefore);
  const next = P.chooseAuto(s, s.auto[0].key, { track: song('q', 1), playlistId: 'a', entryIndex: 0 }, ctx);
  assert.ok(!next.auto[0].playedBefore);
});

test('the setting can be changed later, and stays unless changed', () => {
  const ctx = context({ a: songs('a', 40) }, [played('old', songs('a', 20))]);
  const s = P.topUp(party(null), ctx, 15);
  const on = P.setSource(s, from('A'), ctx, 15, null, ['old']);
  assert.ok(on.auto.every((i) => Number(i.track.id.slice(1)) >= 20));
  assert.deepEqual(P.setSource(on, from('A'), ctx, 15).avoid, ['old']);
  assert.equal(P.setSource(on, from('A'), ctx, 15, null, null).avoid, null);
});

test('a party never avoids its own songs', () => {
  const p = { ...played('me', songs('a', 3)), source: from('A'), avoid: ['me'] };
  assert.deepEqual(
    P.avoidedParties(['me', 'old'], [p, played('old', [])], 'me').map((x) => x.id),
    ['old'],
  );
  const ctx = context({ a: songs('a', 3) }, [p]);
  assert.ok(P.topUp({ ...p, manual: [], excludedSongKeys: [] }, ctx, 3).auto.every((i) => !i.playedBefore));
});

test('the same setup also avoids the party it comes from; the other copies keep the list', () => {
  const p = { ...played('p', songs('a', 3)), avoid: ['x', 'y'], planMs: 600_000, blendFit: false };
  const same = P.sameSetup(p, 'q');
  assert.deepEqual(same.avoid, ['p', 'x', 'y']);
  assert.equal(same.planMs, 600_000);
  assert.equal(same.blendFit, false);
  assert.equal(same.manual.length, 0);
  assert.deepEqual(P.sameSetup({ ...p, avoid: undefined }, 'q').avoid, ['p']);
  assert.deepEqual(P.sameSetup({ ...p, avoid: ['p'] }, 'q').avoid, ['p'], 'not twice');
  assert.equal(P.sameSetup(p, 'q', null).avoid, null);
  assert.equal(P.sameSetup(p, 'q', []).avoid, null);
  assert.deepEqual(P.sameSetup(p, 'q', ['x']).avoid, ['x']);
  for (const copy of [P.copyForReplay, P.copyPlan, P.partyAsPlan, P.planToLive])
    assert.deepEqual(copy(p, 'q').avoid, ['x', 'y']);
});

test('an export keeps the setting; files without it still load', () => {
  const p = party(['old']);
  const { avoid: _, ...old } = party(null);
  const file = (parties: unknown[]) =>
    parseBackup(JSON.stringify({ app: 'spotifyparty', version: 1, rulesets: [], structures: [], parties })).parties!;
  assert.deepEqual(file([p])[0].avoid, ['old']);
  assert.equal(file([old])[0].avoid, null);
  assert.deepEqual(file([{ ...p, avoid: ['old', 5, null] }])[0].avoid, ['old']);
  assert.equal(file([{ ...p, avoid: 'old' }])[0].avoid, null);
});
