import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBackup } from '../lib/backup';
import { findingText, quarterText } from '../lib/overviewText';
import { DEFAULT_CHECKS, newChecks, readChecks } from './checks';
import * as O from './overview';
import * as P from './party';
import type { PartyItem, PartyState, PlanChecks, Track } from './types';

const MIN = 60_000;
type Extra = Partial<PartyItem> & { bpm?: number | null; ok?: boolean; tags?: string[]; by?: string[]; min?: number };
const info = new Map<string, Extra>();
let n = 0;
/** A song with what the tests need to know about it. */
function item(x: Extra = {}): PartyItem {
  const id = `t${n++}`;
  info.set(id, x);
  const { bpm: _b, ok: _o, tags: _t, by, min, ...rest } = x;
  const track: Track = {
    id,
    uri: `spotify:track:${id}`,
    name: `Song ${id}`,
    artists: by ?? [`Artist ${id}`],
    durationMs: (min ?? 3) * MIN,
  };
  return { key: `k${id}`, track, auto: true, rulesetId: 'm', source: 'rules', playedMs: 0, ...rest };
}
function plan(auto: PartyItem[], manual: PartyItem[] = [], extra: Partial<PartyState> = {}): PartyState {
  return { ...P.createParty('Plan', { kind: 'ruleset', id: 'm' }, 60 * MIN), auto, manual, ...extra };
}
const check = (items: PartyItem[], c: Partial<PlanChecks> = {}, over: Partial<O.CheckInput> = {}) =>
  O.runChecks({
    spots: O.timeline(plan(items)),
    checks: { ...DEFAULT_CHECKS, ...c },
    fast: 180,
    slow: 120,
    bpmOf: (t) => info.get(t.id)?.bpm ?? null,
    confirmed: (t) => info.get(t.id)?.ok !== false,
    tagsOf: (t) => info.get(t.id)?.tags ?? [],
    artistSpacing: 1,
    ...over,
  });
const only = (...ids: PlanChecks['off']) => ({
  off: (['fast', 'slow', 'jump', 'tempo', 'tag', 'artistOften', 'artistClose', 'leftovers', 'twice'] as const).filter(
    (id) => !ids.includes(id),
  ),
});
const bpms = (...list: (number | null)[]) => list.map((bpm) => item({ bpm }));
const keys = (list: PartyItem[], ...at: number[]) => at.map((i) => list[i].key);

test('timeline of a plan: every song by its length, manual ones first', () => {
  const [a, b, c] = [item({ min: 2 }), item({ min: 3 }), item({ min: 4 })];
  const spots = O.timeline(plan([b, c], [a]));
  assert.deepEqual(
    spots.map((s) => [s.item.key, s.startMs / MIN, s.endMs / MIN]),
    [
      [a.key, 0, 2],
      [b.key, 2, 5],
      [c.key, 5, 9],
    ],
  );
  assert.equal(O.lengthOf(spots), 9 * MIN);
  assert.deepEqual(O.timeline(plan([])), []);
  assert.equal(O.lengthOf([]), 0);
});

test('timeline of a live party: played, current and upcoming songs, no skipped ones', () => {
  const played = item({ playedMs: 20_000 });
  const skipped = item({ playedMs: 19_000 });
  const current = item({ playedMs: 1_000 });
  const next = item();
  const auto = item();
  const s = plan([auto], [played, skipped, current, next], { planMs: null, currentKey: current.key });
  assert.deepEqual(
    O.timeline(s).map((x) => x.item.key),
    [played, current, next, auto].map((i) => i.key),
  );
  assert.equal(O.timeline({ ...s, currentKey: null }).length, 5, 'not started yet: nothing was skipped');
});

test('nearest song: the one at that time, or the closest of those given', () => {
  const list = [item({ min: 3 }), item({ min: 3 }), item({ min: 3 })];
  const spots = O.timeline(plan(list));
  const at = (min: number, of = spots) => O.nearestSpot(of, min * MIN)?.item.key;
  assert.equal(at(0), list[0].key);
  assert.equal(at(3), list[1].key, 'a song starts where the one before ends');
  assert.equal(at(99), list[2].key);
  assert.equal(at(-5), list[0].key);
  assert.equal(at(4, [spots[0], spots[2]]), list[0].key);
  assert.equal(at(5, [spots[0], spots[2]]), list[2].key);
  assert.equal(O.nearestSpot([], 0), null);
  const empty = O.timeline(plan([item({ min: 0 }), item({ min: 0 })]));
  assert.ok(O.nearestSpot(empty, 0), 'songs without a length can be reached');
});

test('by hand: manual, spread and upcoming manual songs; not auto songs that played', () => {
  const played = item({ playedMs: 60_000 });
  const moved = item();
  const hand = item({ auto: false, rulesetId: undefined });
  const spread = item({ auto: false, spread: true });
  const auto = item();
  const s = plan([spread, auto], [played, hand, moved], { planMs: null, currentKey: played.key });
  assert.deepEqual(
    [played, hand, moved, spread, auto].map((i) => O.isByHand(s, i)),
    [false, true, true, true, false],
  );
});

test('after a change the song now in that place is selected', () => {
  const [a, b, c, d] = [item(), item(), item(), item()];
  const before = plan([b, c], [a]);
  const next = (after: Partial<PartyState>, key: string) => O.songInPlace(before, { ...before, ...after }, key);
  assert.equal(next({ auto: [d, c] }, b.key), d.key, 'replaced');
  assert.equal(next({ auto: [d, c] }, c.key), c.key, 'another song was replaced');
  assert.equal(next({ manual: [a, b], auto: [d, c] }, b.key), d.key, 'moved to manual: its spot has a new song');
  assert.equal(next({ manual: [] }, a.key), b.key, 'removed: the next one');
  assert.equal(next({ auto: [b] }, c.key), b.key, 'the last song is gone');
  assert.equal(next({ manual: [], auto: [b, { ...a, spread: true }, c] }, a.key), a.key, 'spread: follows the song');
  assert.equal(next({ manual: [a, b], auto: [c], currentKey: b.key, planMs: null }, b.key), b.key, 'starts to play');
  assert.equal(next({ manual: [], auto: [] }, b.key), null);
  assert.equal(next({ id: 'other' }, b.key), null);
});

test('average line: known songs with their known neighbours', () => {
  assert.deepEqual(O.smoothed([100, 110, 120, 130, 140]), [110, 115, 120, 125, 130]);
  assert.deepEqual(O.smoothed([100, null, 200], 1), [150, null, 150]);
  assert.deepEqual(O.smoothed([null]), [null]);
  assert.deepEqual(O.smoothed([]), []);
});

test('time axis: half hours and the end, without labels that touch', () => {
  const t = (min: number) => O.timeTicks(min * MIN).map((ms) => ms / MIN);
  assert.deepEqual(t(84), [0, 30, 60, 84]);
  assert.deepEqual(t(95), [0, 30, 60, 95]);
  assert.deepEqual(t(12), [0, 5, 12]);
  assert.deepEqual(t(300), [0, 60, 120, 180, 240, 300]);
  assert.deepEqual(t(0), [0]);
  assert.ok(t(24 * 60).length <= 6);
  assert.ok(t(50 * 60).length <= 7);
});

test('bpm axis holds all values', () => {
  for (const v of [[120], [90, 240], [100, 103], []]) {
    const { min, max, ticks } = O.bpmAxis(v);
    assert.ok(min < max && ticks.length >= 2 && ticks.length <= 7, String(v));
    assert.ok(v.every((x) => x > min && x < max));
  }
});

test('gaps: the longest stretch without something, from the start and to the end', () => {
  const list = [item(), item({ tags: ['x'] }), item(), item(), item({ tags: ['x'] }), item()];
  const spots = O.timeline(plan(list));
  const has = (tag: string) => (s: O.Spot) => !!info.get(s.item.track.id)!.tags?.includes(tag);
  assert.deepEqual(
    O.gaps(spots, has('x')).map((g) => g.keys.length),
    [1, 2, 1],
  );
  assert.deepEqual(O.longestGap(spots, has('x')), { fromMs: 6 * MIN, toMs: 12 * MIN, keys: keys(list, 2, 3) });
  assert.equal(O.longestGap(spots, has('y'))?.keys.length, 6);
  assert.equal(
    O.longestGap(spots, () => true),
    null,
  );
  assert.equal(
    O.longestGap([], () => false),
    null,
  );
});

test('mix rows: the mixes of the source first, then others, by hand, backup and repeated', () => {
  const list = [
    item({ rulesetId: 'b' }),
    item({ rulesetId: 'gone' }),
    item({ rulesetId: undefined }),
    item({ auto: false }),
    item({ rulesetId: 'a', spread: true }),
    item({ rulesetId: 'a', source: 'backup' }),
    item({ rulesetId: 'old' }),
  ];
  const rows = O.mixRows(O.timeline(plan(list)), ['a', 'b'], (id) => id !== 'gone');
  assert.deepEqual(
    rows.map((r) => [r.kind, r.id, r.spots.length]),
    [
      ['mix', 'a', 0],
      ['mix', 'b', 1],
      ['mix', undefined, 2],
      ['mix', 'old', 1],
      ['hand', undefined, 2],
      ['backup', undefined, 1],
    ],
  );
});

test('quarters: limits with a quarter of the songs beyond them', () => {
  const list = Array.from({ length: 100 }, (_, i) => 100 + i);
  const q = O.tempoQuarters(list);
  assert.deepEqual(q, { count: 100, fast: 174, slow: 125 });
  assert.equal(O.countFaster(list, q.fast!), 25);
  assert.equal(O.countSlower(list, q.slow!), 25);
  assert.deepEqual(O.tempoQuarters([]), { count: 0, fast: null, slow: null });
  assert.deepEqual(O.tempoQuarters([90, 120, 150]), { count: 3, fast: null, slow: null }, 'too few');
  assert.deepEqual(O.tempoQuarters([150, 90, 120, 180]), { count: 4, fast: 150, slow: 120 });
  const same = O.tempoQuarters([128, 128, 128, 128]);
  assert.equal(O.countFaster([128, 128, 128, 128], same.fast!), 0, 'songs of one tempo: none is fast');
  assert.equal(O.countSlower([128, 128, 128, 128], same.slow!), 0);
});

test('fast and slow songs in a row: from the 4th, unknown tempos end the row', () => {
  const four = bpms(150, 190, 190, 181, 200, 150);
  const [f, ...more] = check(four, only('fast'));
  assert.deepEqual([f.id, f.keys, f.fromMs, f.toMs], ['fast', keys(four, 1, 2, 3, 4), 3 * MIN, 15 * MIN]);
  assert.equal(more.length, 0);
  assert.equal(check(bpms(190, 190, 190, 180), only('fast')).length, 0, 'the limit itself is not fast');
  assert.equal(check(bpms(190, 190, null, 190, 190), only('fast')).length, 0);
  assert.equal(check(bpms(190, 190, 190), only('fast')).length, 0);
  assert.equal(check(bpms(190, 190, 190), { ...only('fast'), fastRow: 2 }).length, 1);
  assert.equal(check(four, only('fast'), { fast: null }).length, 0, 'limit not known yet');
  assert.equal(check(bpms(100, 100, 100, 100, 150, 119, 119, 119, 119), only('slow')).length, 2);
  assert.equal(check(bpms(120, 120, 120, 120), only('slow')).length, 0);
});

test('big tempo change: more than the share of the span, never under 30 bpm', () => {
  const list = bpms(100, 200, 150, 149, 90);
  // Span 110: more than 55.
  assert.deepEqual(
    check(list, only('jump')).map((f) => f.keys),
    [keys(list, 0, 1), keys(list, 3, 4)],
  );
  assert.equal(check(list, { ...only('jump'), jumpShare: 100 }).length, 0);
  assert.equal(check(bpms(100, 129), only('jump')).length, 0, '29 bpm is the whole span, but small');
  assert.equal(check(bpms(100, 130), only('jump')).length, 1);
  assert.equal(check(bpms(100, null, 200), only('jump')).length, 0);
});

test('tempo missing or not confirmed: one entry', () => {
  const list = [item({ bpm: 100 }), item({ bpm: null }), item({ bpm: 120, ok: false }), item({ bpm: null })];
  const [f, ...more] = check(list, only('tempo'));
  assert.equal(more.length, 0);
  assert.ok(f.id === 'tempo');
  assert.deepEqual([f.missing, f.unconfirmed, f.keys], [2, 1, keys(list, 1, 2, 3)]);
  assert.equal(check([list[0]], only('tempo')).length, 0);
});

test('long time without a tag: only for chosen tags, each with its minutes', () => {
  const list = [item(), item(), item(), item({ tags: ['x'] }), item(), item()];
  assert.equal(check(list, only('tag')).length, 0);
  const gaps = (minutes: number) => check(list, { ...only('tag'), tagGaps: [{ tag: 'x', minutes }] });
  assert.deepEqual(
    gaps(5).map((f) => f.keys.length),
    [3, 2],
  );
  assert.equal(gaps(6).length, 1, 'exactly the limit is fine');
  assert.equal(gaps(9).length, 0);
});

test('same artist too often: also as a guest, artists with the same songs are one entry', () => {
  const duo = ['Ann', 'Bo'];
  const list = [item({ by: duo }), item({ by: ['bo', 'ANN'] }), item(), item({ by: duo }), item({ by: duo })];
  const found = check(list, only('artistOften'));
  assert.equal(found.length, 1);
  assert.ok(found[0].id === 'artistOften');
  assert.equal(found[0].artist, 'Ann, Bo');
  assert.equal(check(list.slice(1), only('artistOften')).length, 0, '3 songs are fine');
  assert.equal(check(list.slice(1), { ...only('artistOften'), artistMax: 2 }).length, 1);
});

test('same artist too close: follows the setting until changed, counts manual songs', () => {
  const list = [
    item({ by: ['Ann'] }),
    item(),
    item({ by: ['Ann'], auto: false }),
    item(),
    item(),
    item({ by: ['Ann'] }),
  ];
  const found = (c: Partial<PlanChecks>, artistSpacing: number) =>
    check(list, { ...only('artistClose'), ...c }, { artistSpacing }).map((f) => f.keys);
  assert.deepEqual(found({}, 1), [], 'spacing is off');
  assert.deepEqual(found({}, 2), [], 'two songs apart');
  assert.deepEqual(found({}, 3), [keys(list, 0, 2)]);
  assert.deepEqual(found({}, 4), [keys(list, 0, 2, 5)]);
  assert.deepEqual(found({ artistApart: 2 }, 4), []);
});

test('backup, repeated and played before songs: an entry each', () => {
  const list = [item({ source: 'backup' }), item({ source: 'repeat' }), item({ source: 'backup' }), item()];
  const found = check([...list, item({ playedBefore: true })], only('leftovers'));
  assert.deepEqual(
    found.map((f) => f.id === 'leftovers' && [f.kind, f.keys.length]),
    [
      ['backup', 2],
      ['repeat', 1],
      ['playedBefore', 1],
    ],
  );
});

test('same song twice, also as another version', () => {
  const as = (name: string, isrc?: string) => {
    const i = item({ by: ['Ann'] });
    return { ...i, track: { ...i.track, name, isrc } };
  };
  // The third shares something with each of the first two, which have nothing in common.
  const list = [as('One', 'A1'), item(), as('Two', 'B2'), as('One - 2011 Remaster', 'B2'), as('Three')];
  const found = check(list, only('twice'));
  assert.deepEqual(
    found.map((f) => f.id === 'twice' && [f.keys, f.otherVersion]),
    [[keys(list, 0, 2, 3), true]],
  );
  const copy = { ...list[4], key: 'again' };
  const [same] = check([list[4], copy], only('twice'));
  assert.ok(same.id === 'twice' && !same.otherVersion);
});

test('no songs, one song and no tempos: nothing stands out by mistake', () => {
  assert.deepEqual(check([]), []);
  assert.deepEqual(check([item({ bpm: 250 })]), []);
  const none = check([item(), item()]);
  assert.deepEqual(
    none.map((f) => f.id),
    ['tempo'],
  );
  assert.deepEqual(check([item(), item()], { off: ['tempo'] }), []);
});

test('stored choices: old parties, damaged values, new plans', () => {
  assert.deepEqual(readChecks(undefined), DEFAULT_CHECKS);
  assert.deepEqual(readChecks('x'), DEFAULT_CHECKS);
  const damaged = {
    off: ['fast', 'nope', 3],
    fastBpm: 'a',
    slowRow: -4,
    jumpShare: 1e9,
    tagGaps: [null, { tag: 'x' }],
  };
  assert.deepEqual(readChecks(damaged), {
    ...DEFAULT_CHECKS,
    off: ['fast'],
    slowRow: 1,
    jumpShare: 100,
    tagGaps: [{ tag: 'x', minutes: 30 }],
  });
  const mine: PlanChecks = { ...DEFAULT_CHECKS, fastBpm: 200, slowBpm: 90, fastRow: 5, off: ['twice'] };
  assert.deepEqual(readChecks(JSON.parse(JSON.stringify(mine))), mine);
  assert.deepEqual(newChecks(mine), { ...mine, fastBpm: null, slowBpm: null });
});

test('copies keep the choices; the same setup works the bpm limits out again', () => {
  const checks: PlanChecks = { ...DEFAULT_CHECKS, fastBpm: 200, artistMax: 5 };
  const s = plan([item()], [], { checks });
  for (const copy of [P.copyPlan(s, 'x'), P.planToLive(s, 'x'), P.copyForReplay(s, 'x'), P.partyAsPlan(s, 'x')])
    assert.deepEqual(copy.checks, checks);
  assert.deepEqual(P.sameSetup(s, 'x').checks, { ...checks, fastBpm: null });
  assert.equal(P.sameSetup(plan([]), 'x').checks, undefined, 'the app then takes the last choices');
});

test('setup files: choices come along, old files have none, damaged ones are repaired', () => {
  const file = (extra: object) =>
    parseBackup(
      JSON.stringify({ app: 'spotifyparty', version: 1, settings: {}, parties: [{ ...plan([item()]), ...extra }] }),
    ).parties![0].checks;
  const mine = { ...DEFAULT_CHECKS, fastBpm: 200 };
  assert.deepEqual(file({ checks: mine }), mine);
  assert.equal(file({}), null);
  assert.deepEqual(file({ checks: { fastRow: 'x' } }), DEFAULT_CHECKS);
  const { settings } = parseBackup(
    JSON.stringify({ app: 'spotifyparty', version: 1, settings: { planChecks: { off: 7 }, lookahead: 9 } }),
  );
  assert.deepEqual(settings, { planChecks: DEFAULT_CHECKS, lookahead: 9 });
});

test('texts of findings', () => {
  const list = bpms(100, 200);
  const spots = O.timeline(plan(list));
  const songOf = (key: string) => {
    const s = spots.find((x) => x.item.key === key);
    return s && { title: s.item.track.name, startMs: s.startMs };
  };
  const [jump] = check(list, only('jump'));
  assert.deepEqual(findingText(jump, songOf), {
    title: 'Big tempo change: 100 to 200 bpm',
    text: `At 0:03, from “${list[0].track.name}” to “${list[1].track.name}”.`,
  });
  const q = { count: 212, fast: 185, slow: 120 };
  assert.equal(
    quarterText('fast', 185, 53, q, 'this plan'),
    'A quarter of the 212 songs with a known tempo in this plan are faster than 185 bpm.',
  );
  assert.equal(
    quarterText('slow', 90, 1, q, 'this party'),
    '1 of the 212 songs with a known tempo in this party is slower than 90 bpm.',
  );
});
