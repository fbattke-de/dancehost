/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from './party';
import { isUsed, normalizeTitle, songKeys } from './songKey';
import { patternFor, pickTrack, rebalance, validateRuleset, type GeneratorContext } from './generator';
import {
  addManual,
  copyPlan,
  copyForReplay,
  partyAsPlan,
  addPlayed,
  createParty,
  moveAutoToManual,
  moveManual,
  playedTracks,
  regenerateFrom,
  removeAuto,
  removeManual,
  topUp,
  usedKeys,
  startItem,
  currentItem,
  setEndAfter,
  lastSongKey,
  countEndSong,
  isLastSong,
  endPlan,
  setPlanMs,
  totalMs,
  planTracks,
  planToLive,
  isPlan,
  nextItem,
  isSpread,
  spreadManual,
  spreadAllManual,
  bringBackSpread,
  upcomingItems,
} from './party';
import type { PartyState, Ruleset, Structure, Track } from './types';

/** Starts the next song, as the player does. */
function advance(state: PartyState, c: GeneratorContext, lookahead: number) {
  const item = nextItem(state);
  return { state: item ? startItem(state, item.key, c, lookahead) : state, item };
}

function seeded(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function tracks(prefix: string, n: number): Track[] {
  return Array.from({ length: n }, (_, i) => ({
    uri: `spotify:track:${prefix}${i}`,
    id: `${prefix}${i}`,
    name: `${prefix} song ${i}`,
    artists: [`${prefix} artist`],
    durationMs: 180_000,
    isrc: `${prefix.toUpperCase()}${i}`,
  }));
}

const A: Ruleset = { id: 'A', name: 'A', entries: [{ playlistId: 'pa', playlistName: 'pa', percent: 100 }] };
const B: Ruleset = {
  id: 'B',
  name: 'B',
  entries: [
    { playlistId: 'pb1', playlistName: 'pb1', percent: 80 },
    { playlistId: 'pb2', playlistName: 'pb2', percent: 20 },
  ],
};
const S: Structure = {
  id: 'S',
  name: 'S',
  steps: [
    { rulesetId: 'B', count: 2 },
    { rulesetId: 'A', count: 1 },
  ],
};

function ctx(pools: Record<string, Track[]>, backup: string | null = null): GeneratorContext {
  return { rulesets: { A, B }, structures: { S }, pools, backupPlaylistId: backup, rng: seeded() };
}

test('normalizeTitle strips release info but keeps distinct versions', () => {
  assert.equal(normalizeTitle('Hey Jude - Remastered 2015'), normalizeTitle('Hey Jude'));
  assert.equal(normalizeTitle('Song (feat. Someone)'), normalizeTitle('Song'));
  assert.notEqual(normalizeTitle('Song - Live'), normalizeTitle('Song'));
});

test('same song with different URIs is detected', () => {
  const a: Track = {
    uri: 'spotify:track:1',
    id: '1',
    name: 'Hey Jude',
    artists: ['The Beatles'],
    durationMs: 1,
    isrc: 'GBAYE0601690',
  };
  const b: Track = {
    uri: 'spotify:track:2',
    id: '2',
    name: 'Hey Jude - Remastered 2015',
    artists: ['The Beatles'],
    durationMs: 1,
  };
  const c: Track = {
    uri: 'spotify:track:3',
    id: '3',
    name: 'Other',
    artists: ['X'],
    durationMs: 1,
    isrc: 'gbaye0601690',
  };
  const used = new Set(songKeys(a));
  assert.ok(isUsed(b, used));
  assert.ok(isUsed(c, used));
});

test('structure pattern expands steps', () => {
  assert.deepEqual(patternFor({ kind: 'structure', id: 'S' }, { S }), ['B', 'B', 'A']);
  assert.deepEqual(patternFor({ kind: 'ruleset', id: 'A' }, { S }), ['A']);
});

test('percentages are roughly respected', () => {
  const c = ctx({ pb1: tracks('x', 5000), pb2: tracks('y', 5000) });
  let fromX = 0;
  const used = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const p = pickTrack(c, 'B', used)!;
    if (p.track.id.startsWith('x')) fromX++;
  }
  assert.ok(fromX > 740 && fromX < 860, `got ${fromX}`);
});

test('validate and rebalance rulesets', () => {
  assert.deepEqual(validateRuleset(B), []);
  assert.equal(validateRuleset({ ...B, entries: [{ ...B.entries[0], percent: 50 }] }).length, 1);
  const r = rebalance([80, 15, 5], 0, 60);
  assert.equal(
    r.reduce((s, x) => s + x, 0),
    100,
  );
  assert.equal(r[0], 60);
  assert.deepEqual(rebalance([100, 0], 0, 70), [70, 30]);
});

test('auto-generation follows the structure and never repeats', () => {
  const c = ctx({ pa: tracks('a', 50), pb1: tracks('b', 50), pb2: tracks('c', 50) });
  let p = createParty('t', { kind: 'structure', id: 'S' });
  p = topUp(p, c, 30);
  assert.equal(p.auto.length, 30);
  assert.deepEqual(
    p.auto.slice(0, 6).map((i) => i.rulesetId),
    ['B', 'B', 'A', 'B', 'B', 'A'],
  );
  assert.equal(new Set(p.auto.map((i) => i.track.id)).size, 30);
  assert.ok(p.auto.every((i) => i.source === 'rules'));
});

test('auto-generation skips manually added songs, even under another URI', () => {
  const pool = tracks('a', 3);
  const c = ctx({ pa: pool });
  let p = createParty('t', { kind: 'ruleset', id: 'A' });
  p = addManual(p, { ...pool[0], uri: 'spotify:track:other', id: 'other' });
  p = topUp(p, c, 10);
  // Only 2 fresh songs remain; there is no backup, so the rest are repeats.
  assert.ok(!p.auto.slice(0, 2).some((i) => i.track.isrc === pool[0].isrc));
  assert.equal(p.auto[2].source, 'repeat');
});

test('backup playlist is used when rulesets run out', () => {
  const c = ctx({ pa: tracks('a', 2), bk: tracks('k', 2) }, 'bk');
  let p = createParty('t', { kind: 'ruleset', id: 'A' });
  p = topUp(p, c, 6);
  assert.deepEqual(
    p.auto.map((i) => i.source),
    ['rules', 'rules', 'backup', 'backup', 'repeat', 'repeat'],
  );
});

test('removing an auto song replaces it in place with the same ruleset', () => {
  const c = ctx({ pa: tracks('a', 50), pb1: tracks('b', 50), pb2: tracks('c', 50) });
  let p = topUp(createParty('t', { kind: 'structure', id: 'S' }), c, 10);
  const victim = p.auto[2];
  p = removeAuto(p, victim.key, c);
  assert.equal(p.auto.length, 10);
  assert.equal(p.auto[2].rulesetId, 'A');
  assert.notEqual(p.auto[2].track.id, victim.track.id);
  // A removed song is never picked again.
  assert.ok(isUsed(victim.track, usedKeys(p)));
});

test('moving an auto song to manual appends it to the manual list', () => {
  const c = ctx({ pa: tracks('a', 50) });
  let p = addManual(createParty('t', { kind: 'ruleset', id: 'A' }), tracks('m', 1)[0]);
  p = topUp(p, c, 5);
  const moved = p.auto[3];
  const autoBefore = p.auto.map((i) => i.key);
  p = moveAutoToManual(p, moved.key, c, 5);
  assert.equal(p.manual.at(-1)!.key, moved.key);
  // The slot is refilled in place; the other auto songs stay where they were.
  assert.equal(p.auto.length, 4);
  assert.notEqual(p.auto[3].key, moved.key);
  assert.deepEqual(
    p.auto.filter((_, i) => i !== 3).map((i) => i.key),
    autoBefore.filter((k) => k !== moved.key),
  );
});

test('a song moved to the manual list is replaced by the same structure step', () => {
  const c = ctx({ pa: tracks('a', 50), pb1: tracks('b', 50), pb2: tracks('c', 50) });
  let p = topUp(createParty('t', { kind: 'structure', id: 'S' }), c, 9);
  const slot = p.auto.findIndex((i) => i.rulesetId === 'A');
  const moved = p.auto[slot];
  const rulesetsBefore = p.auto.map((i) => i.rulesetId);
  p = moveAutoToManual(p, moved.key, c, 9);
  assert.deepEqual(
    p.auto.map((i) => i.rulesetId),
    rulesetsBefore,
  );
  assert.equal(p.auto[slot].patternIndex, moved.patternIndex);
  assert.ok(p.auto[slot].track.id.startsWith('a'));
  assert.notEqual(p.auto[slot].track.id, moved.track.id);
});

test('regenerate replaces from the selected song onward with new songs', () => {
  const c = ctx({ pa: tracks('a', 100) });
  let p = topUp(createParty('t', { kind: 'ruleset', id: 'A' }), c, 10);
  const before = p.auto.map((i) => i.track.id);
  p = regenerateFrom(p, p.auto[4].key, c);
  const after = p.auto.map((i) => i.track.id);
  assert.deepEqual(after.slice(0, 4), before.slice(0, 4));
  assert.equal(after.length, 10);
  for (const id of after.slice(4)) assert.ok(!before.includes(id));
});

test('playback moves auto songs into the fixed list; manual adds play next', () => {
  const c = ctx({ pa: tracks('a', 100) });
  let p = topUp(createParty('t', { kind: 'ruleset', id: 'A' }), c, 5);
  let r = advance(p, c, 5);
  p = r.state;
  assert.equal(p.manual.length, 1);
  assert.equal(p.currentKey, r.item!.key);
  const m = tracks('m', 1)[0];
  p = addManual(p, m);
  r = advance(p, c, 5);
  assert.equal(r.item!.track.id, m.id);
  // Played songs and the current song are locked.
  p = r.state;
  assert.equal(removeManual(p, p.manual[0].key), p);
  assert.equal(moveManual(p, p.manual[1].key, 0), p);
});

test('play now keeps skipped-over songs in the list', () => {
  const c = ctx({ pa: tracks('a', 100) });
  let p = topUp(createParty('t', { kind: 'ruleset', id: 'A' }), c, 5);
  const ids = p.auto.map((i) => i.track.id);
  p = startItem(p, p.auto[3].key, c, 5);
  assert.equal(currentItem(p)!.track.id, ids[3]);
  assert.deepEqual(
    p.auto.slice(0, 3).map((i) => i.track.id),
    ids.slice(0, 3),
  );
  // Playing a later manual song moves it right after the current one.
  p = addManual(addManual(p, tracks('m', 2)[0]), tracks('m', 2)[1]);
  const second = p.manual.at(-1)!;
  p = startItem(p, second.key);
  assert.equal(p.manual[1].key, second.key);
  assert.equal(p.manual[2].track.id, 'm0');
});

test('only songs played for 20 seconds are saved', () => {
  const c = ctx({ pa: tracks('a', 100) });
  let p = topUp(createParty('t', { kind: 'ruleset', id: 'A' }), c, 5);
  const keys: string[] = [];
  for (const ms of [30_000, 5_000, 20_000]) {
    const r = advance(p, c, 5);
    p = addPlayed(r.state, r.item!.key, ms);
    keys.push(r.item!.track.id);
  }
  assert.deepEqual(
    playedTracks(p).map((t) => t.id),
    [keys[0], keys[2]],
  );
});

test('end party mode counts down the songs and time left', () => {
  const c = ctx({ pa: tracks('a', 50) });
  let p = topUp(createParty('t', { kind: 'ruleset', id: 'A' }), c, 10);
  p = advance(p, c, 10).state;
  p = setEndAfter(p, 3);
  assert.deepEqual(endPlan(p, 60_000), { songs: 4, ms: 120_000 + 3 * 180_000 });
  for (let i = 0; i < 3; i++) {
    assert.ok(!isLastSong(p));
    p = countEndSong(advance(p, c, 10).state);
  }
  assert.ok(isLastSong(p));
  assert.deepEqual(endPlan(p, 0), { songs: 1, ms: 180_000 });
  p = setEndAfter(p, null);
  assert.equal(endPlan(p), null);
  assert.ok(!isLastSong(p));
});

test('end party mode marks the last song that will play', () => {
  const c = ctx({ pa: tracks('a', 50) });
  let p = topUp(createParty('t', { kind: 'ruleset', id: 'A' }), c, 10);
  p = advance(p, c, 10).state;
  assert.equal(lastSongKey(p), null, 'no end set');
  assert.equal(lastSongKey(setEndAfter(p, 0)), p.currentKey);
  p = setEndAfter(p, 3);
  assert.equal(lastSongKey(p), p.auto[2].key);
  // A manual song comes before the auto songs, so the end moves up by one auto song.
  const added = addManual(p, tracks('m', 1)[0]);
  assert.equal(lastSongKey(added), p.auto[1].key);
  assert.equal(lastSongKey(setEndAfter(added, 1)), added.manual[added.manual.length - 1].key);
  // Playing on keeps the same last song.
  const last = lastSongKey(p);
  for (let i = 0; i < 3; i++) {
    p = countEndSong(advance(p, c, 10).state);
    assert.equal(lastSongKey(p), last);
  }
  assert.equal(p.currentKey, last);
  // Further away than the songs picked so far: not known yet. Without auto songs the list just ends.
  assert.equal(lastSongKey(setEndAfter(p, 40)), null);
  const manualOnly = addManual(createParty('t', null), tracks('m', 1)[0]);
  assert.equal(lastSongKey(setEndAfter(manualOnly, 5)), manualOnly.manual[0].key);
});

test('rebalance spreads a change over all other playlists', () => {
  const base = [40, 20, 20, 20];
  // A drag to 10% in 1% steps, always from the same starting point.
  let last = base;
  for (let v = 39; v >= 10; v--) last = rebalance(base, 0, v);
  assert.deepEqual(last, [10, 30, 30, 30]);
  assert.deepEqual(rebalance([10, 60, 30], 2, 60), [6, 34, 60]);
});

test('setup export files round-trip and bad files are refused', async () => {
  const { parseBackup } = await import('../lib/backup');
  const b = {
    app: 'spotifyparty',
    version: 1,
    exportedAt: 'x',
    settings: { lookahead: 30 },
    rulesets: [A, B],
    structures: [S],
    tags: { p1: ['fast'] },
    tagCatalog: ['fast'],
  };
  const back = parseBackup(JSON.stringify(b));
  assert.deepEqual(back.rulesets, [A, B]);
  assert.deepEqual(back.structures, [S]);
  assert.deepEqual(back.tags, { p1: ['fast'] });
  assert.equal((back.settings as { lookahead: number }).lookahead, 30);
  assert.throws(() => parseBackup('{'), /not valid JSON/);
  assert.throws(() => parseBackup('{"app":"other"}'), /not a DanceHost export/);
});

test('setup export files carry parties and tempos; parties merge by newer version', async () => {
  const { mergeParties, parseBackup } = await import('../lib/backup');
  const party = (id: string, updatedAt: number, name = id) =>
    ({ ...createParty(name, null), id, createdAt: 1, updatedAt }) as PartyState;
  const file = {
    app: 'spotifyparty',
    version: 1,
    rulesets: [],
    structures: [],
    parties: [party('a', 5, 'A new'), party('b', 1), { id: 'broken' }],
    tempos: { t1: { bpm: 120, confirmed: true }, t2: { bpm: 98, online: true }, t3: { bpm: 5 } },
  };
  const back = parseBackup(JSON.stringify(file));
  assert.deepEqual(
    back.parties!.map((p) => p.id),
    ['a', 'b'],
  );
  assert.deepEqual(back.tempos, { t1: { bpm: 120, confirmed: true }, t2: { bpm: 98, online: true } });
  // Old files (no parties, no tempos) still load.
  const old = parseBackup(JSON.stringify({ app: 'spotifyparty', version: 1, rulesets: [], structures: [] }));
  assert.deepEqual(old.parties, []);

  const mine = [party('a', 3, 'A old'), party('c', 9), party('b', 4, 'B mine')];
  const r = mergeParties(mine, back.parties!, [null]);
  assert.equal(r.added, 0);
  assert.equal(r.updated, 1);
  assert.deepEqual(
    r.parties.map((p) => `${p.id}:${p.name}`),
    ['c:c', 'a:A new', 'b:B mine'],
  );
  // The open party is never replaced.
  assert.equal(mergeParties(mine, back.parties!, ['a', null]).updated, 0);
  assert.equal(mergeParties([], back.parties!, []).added, 2);
});

test('a BPM range only picks songs with a known tempo inside it', () => {
  const pool = tracks('a', 30);
  const bpm: Record<string, number> = {};
  pool.forEach((t, i) => {
    if (i < 25) bpm[t.id] = 100 + i * 4; // a0..a24: 100..196 BPM, a25..a29 unknown
  });
  const F: Ruleset = {
    id: 'F',
    name: 'F',
    entries: [{ playlistId: 'pa', playlistName: 'pa', percent: 100, bpmMin: 120, bpmMax: 140 }],
  };
  const c: GeneratorContext = {
    rulesets: { F },
    structures: {},
    pools: { pa: pool },
    backupPlaylistId: null,
    rng: seeded(),
    bpmOf: (t) => bpm[t.id],
  };
  let p = topUp(createParty('t', { kind: 'ruleset', id: 'F' }), c, 10);
  const ids = p.auto.filter((i) => i.source === 'rules').map((i) => i.track.id);
  assert.deepEqual([...ids].sort(), ['a10', 'a5', 'a6', 'a7', 'a8', 'a9']);
  for (const id of ids) assert.ok(bpm[id] >= 120 && bpm[id] <= 140);
  assert.ok(validateRuleset({ ...F, entries: [{ ...F.entries[0], bpmMin: 150, bpmMax: 140 }] }).length > 0);
});

test('only confirmed bpm: a BPM range skips songs whose tempo is only an online value', () => {
  const pool = tracks('a', 30);
  const bpm: Record<string, number> = {};
  pool.forEach((t, i) => {
    if (i < 25) bpm[t.id] = 100 + i * 4; // a5..a10 lie in 120..140
  });
  const confirmed = new Set(['a5', 'a7', 'a9']);
  const F: Ruleset = {
    id: 'F',
    name: 'F',
    entries: [{ playlistId: 'pa', playlistName: 'pa', percent: 100, bpmMin: 120, bpmMax: 140, onlyConfirmed: true }],
  };
  const c: GeneratorContext = {
    rulesets: { F },
    structures: {},
    pools: { pa: pool },
    backupPlaylistId: null,
    rng: seeded(),
    bpmOf: (t) => bpm[t.id],
    bpmConfirmed: (t) => confirmed.has(t.id),
  };
  const p = topUp(createParty('t', { kind: 'ruleset', id: 'F' }), c, 10);
  const ids = p.auto.filter((i) => i.source === 'rules').map((i) => i.track.id);
  assert.deepEqual([...ids].sort(), ['a5', 'a7', 'a9']);
});

test('plan-ahead: auto songs fill up to the play time, not a song count', () => {
  const c = ctx({ pa: tracks('a', 100) });
  // 3:00 songs, 1:30 plan → 30 songs (5400 s)
  let s = topUp(createParty('p', { kind: 'ruleset', id: 'A' }, 90 * 60_000), c, 5);
  assert.ok(isPlan(s));
  assert.equal(s.auto.length, 30);
  assert.ok(totalMs(s) >= 90 * 60_000);
  s = addManual(s, tracks('m', 1)[0]);
  s = topUp(s, c);
  // one manual 3:00 song → one auto song fewer
  assert.equal(s.auto.length, 29);
  s = setPlanMs(s, 30 * 60_000, c);
  assert.equal(s.manual.length + s.auto.length, 10);
  s = setPlanMs(s, 61 * 60_000, c);
  assert.ok(totalMs(s) >= 61 * 60_000 && totalMs(s) - 180_000 < 61 * 60_000);
});

test('plan-ahead: removing or keeping songs keeps the play time; save takes the whole list', () => {
  const c = ctx({ pa: tracks('a', 100) });
  let s = topUp(createParty('p', { kind: 'ruleset', id: 'A' }, 30 * 60_000), c);
  const n = s.auto.length;
  s = removeAuto(s, s.auto[3].key, c);
  assert.equal(s.auto.length, n);
  s = moveAutoToManual(s, s.auto[0].key, c);
  assert.equal(s.manual.length + s.auto.length, n);
  s = regenerateFrom(s, s.auto[4].key, c);
  assert.equal(s.manual.length + s.auto.length, n);
  assert.equal(planTracks(s).length, n);
  const keys = usedKeys(s);
  assert.equal(new Set(planTracks(s).map((t) => t.uri)).size, n);
  assert.ok(keys.size >= n);
});

test('plan-ahead: start as live party copies the list without the plan', () => {
  const c = ctx({ pa: tracks('a', 100) });
  let s = topUp(createParty('p', { kind: 'ruleset', id: 'A' }, 30 * 60_000), c);
  s = addManual(s, tracks('m', 1)[0]);
  const live = planToLive(s, 'live');
  assert.equal(isPlan(live), false);
  assert.notEqual(live.id, s.id);
  assert.deepEqual(
    planTracks(live).map((t) => t.uri),
    planTracks(s).map((t) => t.uri),
  );
  assert.equal(live.currentKey, null);
});

test('spread: a manual song moves among the auto songs, not into the next 2, and keeps its place', () => {
  const c = ctx({ pa: tracks('a', 60) });
  let p = topUp(createParty('t', { kind: 'ruleset', id: 'A' }), c, 10);
  const m = tracks('m', 3);
  for (const t of m) p = addManual(p, t);
  for (let seed = 1; seed < 30; seed++) {
    const r = spreadManual(p, p.manual[0].key, seeded(seed));
    assert.equal(r.state.manual.length, 2);
    const up = upcomingItems(r.state);
    const pos = up.findIndex((i) => i.track.id === 'm0');
    assert.ok(pos >= 2, `position ${pos}`);
    assert.equal(r.position, pos + 1);
  }
  const { state } = spreadManual(p, p.manual[0].key, seeded(3));
  const spreadKey = state.auto.find(isSpread)!.key;
  const at = state.auto.findIndex((i) => i.key === spreadKey);
  // Replacing or regenerating auto songs leaves the spread song where it is.
  const other = state.auto.find((i, k) => !isSpread(i) && k < at)!;
  const replaced = removeAuto(state, other.key, c);
  assert.equal(
    replaced.auto.findIndex((i) => i.key === spreadKey),
    at,
  );
  const regen = regenerateFrom(state, state.auto[0].key, c);
  assert.equal(
    regen.auto.findIndex((i) => i.key === spreadKey),
    at,
  );
  assert.equal(regen.auto.length, state.auto.length);
  // Removing it takes its slot: nothing replaces it.
  const removed = removeAuto(state, spreadKey, c);
  assert.equal(removed.auto.length, state.auto.length - 1);
  assert.ok(!removed.auto.some(isSpread));
  // ⤒ brings it back to the end of the manual list, no replacement.
  const back = moveAutoToManual(state, spreadKey, c, 10);
  assert.equal(back.manual[back.manual.length - 1].key, spreadKey);
  assert.ok(!back.auto.some(isSpread));
});

test('spread all: manual songs are spread out, never two in a row', () => {
  const c = ctx({ pa: tracks('a', 60) });
  let p = topUp(createParty('t', { kind: 'ruleset', id: 'A' }), c, 20);
  for (const t of tracks('m', 4)) p = addManual(p, t);
  for (let seed = 1; seed < 20; seed++) {
    const out = spreadAllManual(p, seeded(seed));
    assert.equal(out.manual.length, 0);
    const idx = out.auto.map((i, k) => (isSpread(i) ? k : -1)).filter((k) => k >= 0);
    assert.equal(idx.length, 4);
    assert.ok(idx[0] >= 2);
    for (let k = 1; k < idx.length; k++) assert.ok(idx[k] - idx[k - 1] > 1);
    // Plan trimming never drops spread songs.
    const plan = setPlanMs({ ...out, planMs: 1 }, 60_000, c);
    assert.equal(plan.auto.filter(isSpread).length, 4);
  }
});

test('bring back: spread songs return to the manual list and no auto songs are added', () => {
  const c = ctx({ pa: tracks('a', 60) });
  let p = topUp(createParty('t', { kind: 'ruleset', id: 'A' }), c, 20);
  for (const t of tracks('m', 3)) p = addManual(p, t);
  const spread = spreadAllManual(p, seeded(5));
  const order = spread.auto.filter(isSpread).map((i) => i.key);
  const back = bringBackSpread(spread);
  assert.deepEqual(
    back.manual.map((i) => i.key),
    order,
  );
  assert.equal(back.auto.length, spread.auto.length - 3);
  assert.ok(!back.manual.some(isSpread));
});

test('artist spacing: no artist twice within the spacing, as long as other artists are left', () => {
  const byArtist = (artist: string, n: number): Track[] =>
    Array.from({ length: n }, (_, i) => ({
      uri: `spotify:track:${artist}${i}`,
      id: `${artist}${i}`,
      name: `${artist} tune ${i}`,
      artists: [artist],
      durationMs: 180_000,
      isrc: `${artist}${i}`,
    }));
  const pool = [...byArtist('Basie', 10), ...byArtist('Ella', 10), ...byArtist('Hampton', 10)];
  const c: GeneratorContext = { ...ctx({ pa: pool }), artistSpacing: 3 };
  const s = topUp(createParty('Spacing', { kind: 'ruleset', id: 'A' }), c, 24);
  const artists = s.auto.map((i) => i.track.artists[0]);
  for (let i = 2; i < artists.length; i++) {
    assert.equal(new Set(artists.slice(i - 2, i + 1)).size, 3, `songs ${i - 2}-${i}: ${artists.slice(i - 2, i + 1)}`);
  }
  // A replacement in the middle also keeps clear of the songs after it.
  const removed = removeAuto(s, s.auto[5].key, c);
  const a = removed.auto.map((i) => i.track.artists[0]);
  assert.equal(new Set(a.slice(3, 8)).size >= 3, true);
  assert.notEqual(a[5], a[4]);
  assert.notEqual(a[5], a[6]);
  // Only one artist left: spacing gives way, the mix still fills up.
  const one: GeneratorContext = { ...ctx({ pa: byArtist('Basie', 10) }), artistSpacing: 3 };
  assert.equal(topUp(createParty('One', { kind: 'ruleset', id: 'A' }), one, 8).auto.length, 8);
});

test('a plan can be copied, and a party used as a new plan', () => {
  const tr = (n: number) => ({
    uri: `spotify:track:c${n}`,
    id: `c${n}`,
    name: `C${n}`,
    artists: ['A'],
    durationMs: 200_000,
  });
  let plan = createParty('Plan', null, 30 * 60_000);
  plan = addManual(addManual(plan, tr(1)), tr(2));
  const copy = copyPlan(plan, 'Plan (copy)');
  assert.notEqual(copy.id, plan.id);
  assert.equal(copy.name, 'Plan (copy)');
  assert.equal(copy.planMs, plan.planMs);
  assert.deepEqual(
    copy.manual.map((i) => i.track.id),
    ['c1', 'c2'],
  );
  let live = createParty('Live', null);
  live = addManual(addManual(addManual(live, tr(1)), tr(2)), tr(3));
  const asPlan = partyAsPlan(live, 'Live (plan)');
  assert.ok(isPlan(asPlan));
  assert.equal(asPlan.planMs, 600_000);
  assert.deepEqual(
    asPlan.manual.map((i) => i.track.id),
    ['c1', 'c2', 'c3'],
  );
});

test('playing a party again copies it as it is, leaving out skipped songs', () => {
  const tr = (n: number) => ({
    uri: `spotify:track:r${n}`,
    id: `r${n}`,
    name: `R${n}`,
    artists: ['A'],
    durationMs: 200_000,
  });
  const item = (n: number, auto: boolean, playedMs: number) => ({
    key: `k${n}`,
    track: tr(n),
    auto,
    playedMs,
    ...(auto ? { rulesetId: 'mix', patternIndex: n, playlistId: 'pl' } : {}),
  });
  const played: PartyState = {
    ...createParty('Live', { kind: 'ruleset', id: 'mix' }),
    // r1 played, r2 skipped after 5 s, r3 playing now, r4 an upcoming own song; r5, r6 upcoming auto songs.
    manual: [item(1, true, 60_000), item(2, true, 5_000), item(3, true, 30_000), item(4, false, 0)],
    auto: [item(5, true, 0), item(6, true, 0)],
    currentKey: 'k3',
    nextPatternIndex: 7,
  };
  const again = copyForReplay(played, 'Live (again)');
  assert.deepEqual(
    again.manual.map((i) => [i.track.id, i.auto, i.rulesetId]),
    [
      ['r1', true, 'mix'],
      ['r3', true, 'mix'],
      ['r4', false, undefined],
    ],
  );
  assert.deepEqual(
    again.auto.map((i) => i.track.id),
    ['r5', 'r6'],
  );
  assert.ok([...again.manual, ...again.auto].every((i) => i.playedMs === 0 && !i.key.startsWith('k')));
  assert.equal(again.nextPatternIndex, 7);
  assert.equal(again.currentKey, null);
  assert.equal(partyAsPlan(played, 'Live (plan)').planMs, 1_000_000);
});

test('parseBackup leaves out damaged songs and values', async () => {
  const { parseBackup } = await import('../lib/backup');
  const good = {
    key: 'k',
    auto: false,
    playedMs: 1,
    track: { uri: 'u', id: 'i', name: 'n', artists: ['a'], durationMs: 1 },
  };
  const b = parseBackup(
    JSON.stringify({
      app: 'spotifyparty',
      version: 1,
      settings: { lookahead: 'many', artistSpacing: 2 },
      rulesets: [{ id: 'r', name: 'R', entries: [null, { playlistId: 'p', playlistName: 'P', percent: 100 }] }],
      blends: [{ id: 'b', name: 'B', keys: [null] }],
      parties: [
        {
          id: 'p',
          name: 'P',
          createdAt: 1,
          currentKey: 'gone',
          manual: [good, null, { key: 'x' }],
          auto: [{ key: 'y', track: {} }],
        },
      ],
    }),
  );
  assert.deepEqual(b.settings, { artistSpacing: 2 });
  assert.equal(b.rulesets[0].entries.length, 1);
  assert.equal(b.blends!.length, 0);
  assert.equal(b.parties![0].manual.length, 1);
  assert.equal(b.parties![0].auto.length, 0);
  assert.equal(b.parties![0].currentKey, null);
});

test('song keys tell songs in other scripts apart and stay the same for Latin ones', () => {
  const t = (name: string, artist: string) => ({ uri: name, id: name, name, artists: [artist], durationMs: 1 });
  assert.notDeepEqual(songKeys(t('Катюша', 'Хор')), songKeys(t('Калинка', 'Хор')));
  assert.ok(songKeys(t('Védtelen', 'Björk')).some((k) => k.includes('vedtelen')));
});

test('setSource keeps spread manual songs at their places', () => {
  const ctx = {
    rulesets: { r: { id: 'r', name: 'R', entries: [{ playlistId: 'p', playlistName: 'P', percent: 100 }] } },
    structures: {},
    blends: {},
    pools: {
      p: Array.from({ length: 30 }, (_, i) => ({
        uri: `u${i}`,
        id: `u${i}`,
        name: `S${i}`,
        artists: [`A${i}`],
        durationMs: 1000,
      })),
    },
    backupPlaylistId: null,
    rng: Math.random,
  } as unknown as GeneratorContext;
  let s = P.topUp(P.createParty('x', { kind: 'ruleset', id: 'r' }), ctx, 5);
  s = P.addManual(s, { uri: 'm', id: 'm', name: 'Mine', artists: ['Me'], durationMs: 1000 });
  s = P.spreadManual(s, s.manual[0].key).state;
  const at = s.auto.findIndex(P.isSpread);
  const next = P.setSource(s, { kind: 'ruleset', id: 'r' }, ctx, 5);
  assert.equal(next.auto.findIndex(P.isSpread), at);
  assert.equal(next.auto.filter(P.isSpread).length, 1);
});
