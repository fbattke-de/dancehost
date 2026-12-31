import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countRecent, mixSongs, type GeneratorContext } from './generator';
import * as P from './party';
import type { Ruleset, Track } from './types';

const DAY = 86_400_000;
const song = (list: string, n: number, daysAgo?: number): Track => ({
  uri: `spotify:track:${list}${n}`,
  id: `${list}${n}`,
  name: `${list} ${n}`,
  artists: [`Artist ${list}${n}`],
  durationMs: 180_000,
  ...(daysAgo === undefined ? {} : { addedAt: new Date(Date.now() - daysAgo * DAY).toISOString() }),
});
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const mix = (id: string, ...entries: [string, number, object?][]): Ruleset => ({
  id,
  name: id,
  entries: entries.map(([playlistId, percent, extra]) => ({ playlistId, playlistName: playlistId, percent, ...extra })),
});
function seeded(seed = 7) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const context = (pools: Record<string, Track[]>, ...mixes: Ruleset[]): GeneratorContext => ({
  rulesets: Object.fromEntries(mixes.map((m) => [m.id, m])),
  structures: {},
  pools,
  backupPlaylistId: null,
  rng: seeded(),
});
const from = (id: string) => ({ kind: 'ruleset' as const, id });
const ids = (s: ReturnType<typeof P.createParty>) => s.auto.map((i) => i.track.id);

test('a chosen song changes only the song: the slot stays auto, with its mix and place', () => {
  const ctx = context({ a: range(60).map((n) => song('a', n)) }, mix('A', ['a', 100]));
  const s = P.topUp(P.createParty('p', from('A')), ctx, 8);
  const old = s.auto[3];
  const choice = mixSongs(ctx, 'A').find((c) => !ids(s).includes(c.track.id))!;
  const next = P.chooseAuto(s, old.key, choice, ctx);
  const item = next.auto[3];
  assert.equal(item.track, choice.track);
  assert.ok(item.auto && !P.isSpread(item));
  assert.equal(item.rulesetId, old.rulesetId);
  assert.equal(item.patternIndex, old.patternIndex);
  assert.notEqual(item.key, old.key);
  assert.deepEqual(
    ids(next).filter((_, i) => i !== 3),
    ids(s).filter((_, i) => i !== 3),
  );
  assert.equal(next.nextPatternIndex, s.nextPatternIndex);

  const again = P.regenerateFrom(next, next.auto[2].key, ctx);
  assert.ok(!ids(again).includes(choice.track.id), 'regenerate replaces it like any other');
  assert.ok(!ids(again).includes(old.track.id), 'the song that was there is not picked again');
  assert.equal(again.auto.length, 8);
});

test('the songs to choose from follow the filter, or are the whole playlists', () => {
  const ctx = context(
    { a: range(10).map((n) => song('a', n)), b: range(5).map((n) => song('b', n)) },
    mix('A', ['a', 50, { bpmMin: 100, bpmMax: 104 }], ['b', 50]),
  );
  ctx.bpmOf = (t) => 100 + Number(t.id.slice(1));
  assert.equal(mixSongs(ctx, 'A').length, 5 + 5);
  assert.equal(mixSongs(ctx, 'A', true).length, 10 + 5);
  assert.deepEqual(mixSongs(ctx, 'gone'), []);
});

test('a manual song goes exactly where the user puts it, and can be moved again', () => {
  const ctx = context({ a: range(60).map((n) => song('a', n)) }, mix('A', ['a', 100]));
  let s = P.topUp(P.createParty('p', from('A')), ctx, 6);
  s = P.addManual(s, song('m', 1));
  const key = s.manual[0].key;
  const before = ids(s);
  s = P.placeManual(s, key, s.auto[2].key);
  assert.equal(s.manual.length, 0);
  assert.deepEqual(ids(s), [...before.slice(0, 2), 'm1', ...before.slice(2)]);
  assert.ok(P.isSpread(s.auto[2]));
  s = P.placeManual(s, key, null);
  assert.deepEqual(ids(s), [...before, 'm1']);
  s = P.placeManual(s, key, s.auto[0].key);
  assert.deepEqual(ids(s), ['m1', ...before]);
  assert.equal(P.placeManual(s, s.auto[3].key, null), s, 'an auto song stays');
  assert.equal(P.placeManual(s, key, 'gone'), s);
  assert.deepEqual(P.startTimes([], s.auto).slice(0, 3), [0, 180_000, 360_000]);
});

test('a playing song cannot be placed among the auto songs', () => {
  const ctx = context({ a: range(60).map((n) => song('a', n)) }, mix('A', ['a', 100]));
  let s = P.addManual(P.topUp(P.createParty('p', from('A')), ctx, 6), song('m', 1));
  const key = s.manual[0].key;
  s = P.startItem(s, key, ctx, 6);
  assert.equal(P.placeManual(s, key, null), s);
});

test('while every playlist has new songs, the playlists keep their percentages', () => {
  const a = range(1000).map((n) => song('a', n, n < 500 ? 3 : 100));
  const b = range(1000).map((n) => song('b', n, n < 500 ? 3 : 100));
  const ctx = context({ a, b }, mix('A', ['a', 50], ['b', 50]));
  const s = P.topUp(P.createParty('p', from('A'), null, { days: 7, percent: 100 }), ctx, 400);
  const fromA = s.auto.filter((i) => i.playlistId === 'a');
  assert.ok(Math.abs(fromA.length - 200) < 40, `about half from a: ${fromA.length}`);
  assert.ok(s.auto.every((i) => i.isNew));
});

test('at 100%, a structure plays every new song of its mixes, in the first spots', () => {
  // 5 new songs fit "fast" and 10 fit "medium", all of these in its smallest playlist.
  const old = (list: string) => range(100).map((n) => song(list, n, 200));
  const added = (list: string, count: number) => range(count).map((n) => song(`new-${list}`, n, 3));
  const ctx = context(
    { f: [...old('f'), ...added('f', 5)], m1: old('m1'), m2: old('m2'), m3: [...old('m3'), ...added('m3', 10)] },
    mix('fast', ['f', 100]),
    mix('medium', ['m1', 60], ['m2', 35], ['m3', 5]),
  );
  ctx.structures.s = {
    id: 's',
    name: 's',
    steps: [
      { rulesetId: 'fast', count: 1 },
      { rulesetId: 'medium', count: 2 },
    ],
  };
  const party = P.createParty('p', { kind: 'structure', id: 's' }, null, { days: 7, percent: 100 });
  for (let seed = 1; seed <= 20; seed++) {
    ctx.rng = seeded(seed);
    const auto = P.topUp(party, ctx, 100).auto;
    assert.equal(auto.length, 100);
    assert.deepEqual(
      auto.map((i) => !!i.isNew),
      range(100).map((n) => n < 15),
    );
    assert.equal(new Set(auto.map((i) => i.track.id)).size, 100, 'nothing twice');
  }
});

test('artist spacing goes before new songs: a new song that is too close waits for a later spot', () => {
  const old = range(100).map((n) => song('a', n, 200));
  const added = range(5).map((n) => ({ ...song('new', n, 3), artists: ['Same'] }));
  const ctx = { ...context({ a: [...old, ...added] }, mix('A', ['a', 100])), artistSpacing: 3 };
  const party = P.createParty('p', from('A'), null, { days: 7, percent: 100 });
  const spots = (n: number) => P.topUp(party, ctx, n).auto.flatMap((i, at) => (i.isNew ? [at + 1] : []));
  assert.deepEqual(spots(30), [1, 4, 7, 10, 13]);
  assert.deepEqual(spots(8), [1, 4, 7], 'a short list ends before the others get their turn');
  const only = { ...ctx, pools: { a: added } };
  assert.equal(P.topUp(party, only, 5).auto.length, 5, 'spacing gives way when the mix has nothing else');
});

test('a share of 30% gives about 30% new songs, and goes on without them', () => {
  const a = range(3000).map((n) => song('a', n, n < 200 ? 10 : 100));
  const ctx = context({ a }, mix('A', ['a', 100]));
  const party = (n: number, days: number) =>
    P.topUp(P.createParty('p', from('A'), null, { days, percent: 30 }), ctx, n).auto;
  const some = party(400, 15).filter((i) => i.isNew).length;
  assert.ok(some > 90 && some < 180, `${some} of 400`);
  assert.equal(party(100, 7).filter((i) => i.isNew).length, 0, 'none that new');
  assert.equal(party(900, 15).length, 900, 'runs out of new songs, not of songs');
  assert.ok(
    P.topUp(P.createParty('p', from('A')), ctx, 100).auto.every((i) => !i.isNew),
    'off: no marks',
  );
});

test('new songs are counted once, with the filters', () => {
  const both = song('x', 1, 2);
  const ctx = context(
    { a: [both, song('a', 1, 2), song('a', 2, 20), song('a', 3)], b: [both, song('b', 1, 5)] },
    mix('A', ['a', 50], ['b', 50]),
  );
  assert.equal(countRecent(ctx, from('A'), 7), 3);
  assert.equal(countRecent(ctx, from('A'), 30), 4);
  assert.equal(countRecent(ctx, null, 30), 0);
});

test('copies keep the preference', () => {
  const p = P.createParty('p', from('A'), null, { days: 7, percent: 40 });
  assert.deepEqual(P.copyForReplay(p, 'q').recent, p.recent);
  assert.deepEqual(P.planToLive(p, 'q').recent, p.recent);
});

test('the preference can be changed later, for the same mix or together with another one', () => {
  const pool = (list: string) => range(100).map((n) => song(list, n, n < 50 ? 3 : 200));
  const ctx = context({ a: pool('a'), b: pool('b') }, mix('A', ['a', 100]), mix('B', ['b', 100]));
  let s = P.addManual(P.topUp(P.createParty('p', from('A'), 30 * 180_000), ctx), song('m', 1));
  s = P.placeManual(s, s.manual[0].key, s.auto[5].key);
  const on = P.setSource(s, from('A'), ctx, undefined, { days: 7, percent: 100 });
  assert.deepEqual(on.recent, { days: 7, percent: 100 });
  assert.equal(on.auto[5].track.id, 'm1', 'the spread song stays');
  assert.ok(
    on.auto.every((i) => i.isNew || P.isSpread(i)),
    'also before the spread song',
  );
  const other = P.setSource(on, from('B'), ctx);
  assert.deepEqual(other.recent, on.recent, 'kept unless changed');
  assert.ok(other.auto.every((i) => P.isSpread(i) || (i.isNew && i.playlistId === 'b')));
  const off = P.setSource(other, from('B'), ctx, undefined, null);
  assert.equal(off.recent, null);
  assert.ok(off.auto.every((i) => !i.isNew));
});

test('adding a song by hand replaces its upcoming auto copy, in the same spot with the same mix', () => {
  const ctx = context({ a: range(60).map((n) => song('a', n)) }, mix('A', ['a', 100]));
  const s = P.topUp(P.createParty('p', from('A')), ctx, 8);
  const old = s.auto[3];
  // Another release of the same song.
  const track = { ...old.track, id: 'other', uri: 'spotify:track:other', name: `${old.track.name} - 2003 Remaster` };
  const added = P.addManual(s, track);
  assert.deepEqual(
    P.autoCopies(added, track).map((i) => i.key),
    [old.key],
  );
  const next = P.replaceCopies(added, track, ctx, 8);
  assert.equal(next.auto.length, 8);
  assert.deepEqual(
    next.auto.map((i, at) => i.key === s.auto[at].key),
    range(8).map((n) => n !== 3),
  );
  assert.equal(next.auto[3].rulesetId, old.rulesetId);
  assert.equal(next.auto[3].patternIndex, old.patternIndex);
  assert.deepEqual(P.autoCopies(next, track), []);
  assert.equal(next.manual[0].track, track);
});

test('spread manual songs and played songs are not touched when the same song is added again', () => {
  const ctx = context({ a: range(60).map((n) => song('a', n)) }, mix('A', ['a', 100]));
  let s = P.topUp(P.createParty('p', from('A')), ctx, 6);
  const played = s.auto[0];
  s = P.startItem(s, played.key, ctx, 6);
  s = P.addManual(s, song('m', 1));
  s = P.placeManual(s, s.manual[1].key, s.auto[2].key);
  for (const track of [song('m', 1), played.track]) {
    const again = P.addManual(s, track);
    assert.equal(P.replaceCopies(again, track, ctx, 6), again);
  }
});
