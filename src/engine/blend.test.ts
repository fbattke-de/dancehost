/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blendAt, blendScale, rulesetIdsOf, smooth, type GeneratorContext } from './generator';
import { createParty, regenerateFrom, removeAuto, setPlanMs, topUp } from './party';
import type { Blend, Ruleset, Structure, Track } from './types';

function seeded(seed = 7) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const MIN = 60_000;
function tracks(prefix: string, n: number): Track[] {
  return Array.from({ length: n }, (_, i) => ({
    uri: `spotify:track:${prefix}${i}`,
    id: `${prefix}${i}`,
    name: `${prefix} song ${i}`,
    artists: [`${prefix} artist ${i}`],
    durationMs: 3 * MIN,
  }));
}
const mix = (id: string): Ruleset => ({
  id,
  name: id,
  entries: [{ playlistId: 'p' + id, playlistName: id, percent: 100 }],
});
const SLOW = mix('slow');
const FAST = mix('fast');
const BLUES = mix('blues');
const EARLY: Structure = {
  id: 'early',
  name: 'Early',
  steps: [
    { rulesetId: 'fast', count: 2 },
    { rulesetId: 'blues', count: 1 },
  ],
};
// Early until 1:00, then change to Slow (a single mix) by 2:00.
const EVENING: Blend = {
  id: 'ev',
  name: 'Evening',
  keys: [
    { atMs: 0, target: { kind: 'structure', id: 'early' } },
    { atMs: 60 * MIN, target: { kind: 'structure', id: 'early' } },
    { atMs: 120 * MIN, target: { kind: 'ruleset', id: 'slow' } },
  ],
};

function ctx(): GeneratorContext {
  return {
    rulesets: { slow: SLOW, fast: FAST, blues: BLUES },
    structures: { early: EARLY },
    blends: { ev: EVENING },
    pools: { pslow: tracks('s', 200), pfast: tracks('f', 200), pblues: tracks('b', 200) },
    backupPlaylistId: null,
    rng: seeded(),
  };
}

test('blend share: hold, smooth change, then stay at the last keyframe', () => {
  assert.equal(blendAt(EVENING, 30 * MIN)!.toShare, 0);
  assert.equal(blendAt(EVENING, 30 * MIN)!.from.id, 'early');
  const mid = blendAt(EVENING, 90 * MIN)!;
  assert.equal(mid.from.id, 'early');
  assert.equal(mid.to.id, 'slow');
  assert.ok(Math.abs(mid.toShare - 0.5) < 1e-9);
  assert.ok(blendAt(EVENING, 70 * MIN)!.toShare < 1 / 6, 'starts gently');
  const after = blendAt(EVENING, 500 * MIN)!;
  assert.equal(after.from.id, 'slow');
  assert.equal(after.toShare, 0);
  assert.equal(smooth(0), 0);
  assert.equal(smooth(1), 1);
});

test('blend uses all mixes of its keyframes', () => {
  assert.deepEqual(rulesetIdsOf({ kind: 'blend', id: 'ev' }, { early: EARLY }, { ev: EVENING }).sort(), [
    'blues',
    'fast',
    'slow',
  ]);
});

test('live party with a blend: early songs follow the structure, late songs the last keyframe', () => {
  const c = ctx();
  // 60 songs of 3 min = 3 hours.
  const p = topUp(createParty('p', { kind: 'blend', id: 'ev' }), c, 60);
  const early = p.auto.slice(0, 20);
  assert.ok(early.every((i) => i.via?.id === 'early'));
  assert.deepEqual(
    early.slice(0, 6).map((i) => i.rulesetId),
    ['fast', 'fast', 'blues', 'fast', 'fast', 'blues'],
  );
  const late = p.auto.slice(40);
  assert.ok(late.every((i) => i.via?.id === 'slow' && i.rulesetId === 'slow'));
  const changing = p.auto.slice(20, 40);
  assert.ok(changing.some((i) => i.via?.id === 'early') && changing.some((i) => i.via?.id === 'slow'));
});

test('replacing a blend song keeps its mix', () => {
  const c = ctx();
  const p = topUp(createParty('p', { kind: 'blend', id: 'ev' }), c, 60);
  for (const i of [2, 25, 30, 50]) {
    const old = p.auto[i];
    const after = removeAuto(p, old.key, c);
    assert.equal(after.auto[i].rulesetId, old.rulesetId);
    assert.deepEqual(after.auto[i].via, old.via);
  }
});

test('plan fitted to play time stretches the blend; off keeps keyframe times', () => {
  assert.equal(blendScale(EVENING, 60 * MIN, true), 0.5);
  assert.equal(blendScale(EVENING, 60 * MIN, undefined), 0.5);
  assert.equal(blendScale(EVENING, 60 * MIN, false), 1);
  const c = ctx();
  const fit = setPlanMs(createParty('p', { kind: 'blend', id: 'ev' }, 60 * MIN), 60 * MIN, c);
  assert.equal(fit.auto.length, 20);
  // Stretched: Early until 0:30, Slow by 1:00, so the last songs are mostly Slow.
  assert.ok(fit.auto.slice(0, 10).every((i) => i.via?.id === 'early'));
  assert.ok(fit.auto.slice(17).filter((i) => i.via?.id === 'slow').length >= 2);
  const fixed = setPlanMs({ ...createParty('p', { kind: 'blend', id: 'ev' }, 60 * MIN), blendFit: false }, 60 * MIN, c);
  assert.ok(fixed.auto.every((i) => i.via?.id === 'early'));
});

test('regenerate from here re-rolls with the current timing', () => {
  const c = ctx();
  const p = setPlanMs({ ...createParty('p', { kind: 'blend', id: 'ev' }, 60 * MIN), blendFit: false }, 60 * MIN, c);
  assert.ok(p.auto.every((i) => i.via?.id === 'early'));
  const refit = regenerateFrom({ ...p, blendFit: true }, p.auto[0].key, c);
  assert.ok(refit.auto.some((i) => i.via?.id === 'slow'));
});
