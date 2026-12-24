import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addToken,
  canClose,
  exprError,
  exprText,
  matchesExpr,
  removeToken,
  renameTagInExpr,
  simpleToExpr,
} from './filterExpr';
import { entryTracks, validateRuleset, type GeneratorContext } from './generator';
import type { FilterToken, Ruleset, Track } from './types';

const tag = (t: string): FilterToken => ({ k: 'tag', tag: t });
const build = (...parts: FilterToken[]) => parts.reduce<FilterToken[]>((acc, t) => addToken(acc, t), []);

test('AND is added between parts, AND goes before OR, NOT and brackets work', () => {
  // (slow OR blues) AND NOT hard AND BPM < 120
  const e = build({ k: '(' }, tag('slow'), { k: 'or' }, tag('blues'), { k: ')' }, { k: 'not' }, tag('hard'), {
    k: 'bpm',
    op: '<',
    a: 120,
  });
  assert.equal(exprText(e), '(slow OR blues) AND NOT hard AND BPM < 120');
  assert.equal(exprError(e), null);
  assert.equal(matchesExpr(e, ['blues'], 100), true);
  assert.equal(matchesExpr(e, ['blues', 'hard'], 100), false);
  assert.equal(matchesExpr(e, ['slow'], 120), false);
  assert.equal(matchesExpr(e, ['fast'], 90), false);
  // a OR b AND c = a OR (b AND c)
  const p = build(tag('a'), { k: 'or' }, tag('b'), tag('c'));
  assert.equal(exprText(p), 'a OR b AND c');
  assert.equal(matchesExpr(p, ['a'], null), true);
  assert.equal(matchesExpr(p, ['b'], null), false);
  assert.equal(matchesExpr(p, ['b', 'c'], null), true);
});

test('BPM comparisons: between includes both ends, unknown tempo never passes', () => {
  const between = build({ k: 'bpm', op: 'between', a: 160, b: 200 });
  assert.deepEqual(
    [159, 160, 200, 201].map((b) => matchesExpr(between, [], b)),
    [false, true, true, false],
  );
  const ops = (['<', '<=', '>', '>='] as const).map((op) => matchesExpr(build({ k: 'bpm', op, a: 100 }), [], 100));
  assert.deepEqual(ops, [false, true, false, true]);
  assert.equal(matchesExpr(build({ k: 'not' }, { k: 'bpm', op: '<', a: 100 }), [], null), false);
});

test('unfinished filters say what is missing', () => {
  assert.match(exprError(build({ k: '(' }, tag('slow'), { k: 'or' }, tag('blues')))!, /bracket is still open/);
  assert.match(exprError(build(tag('slow'), { k: 'and' }))!, /ends with AND/);
  assert.equal(exprError([]), null);
  assert.equal(canClose(build({ k: '(' }, tag('a'))), true);
  assert.equal(canClose(build({ k: '(' })), false);
  assert.equal(canClose(build(tag('a'))), false);
});

test('removing a part keeps the rest tidy', () => {
  const e = build({ k: '(' }, tag('slow'), { k: 'or' }, tag('blues'), { k: ')' }, { k: 'not' }, tag('hard'));
  assert.equal(exprText(removeToken(e, 7)), '(slow OR blues)');
  assert.equal(exprText(removeToken(e, 6)), '(slow OR blues) AND hard');
  assert.equal(exprText(removeToken(e, 1)), '(blues) AND NOT hard');
  assert.equal(exprText(removeToken(e, 0)), 'slow OR blues AND NOT hard');
  assert.equal(exprText(renameTagInExpr(e, 'hard', null)), '(slow OR blues)');
  assert.equal(exprText(renameTagInExpr(e, 'slow', 'calm')), '(calm OR blues) AND NOT hard');
});

test('the simple filter turns into an expression', () => {
  assert.equal(
    exprText(simpleToExpr({ tags: ['slow', 'blues'], tagMode: 'any', bpmMin: 90, bpmMax: 120 })),
    '(slow OR blues) AND BPM between 90 and 120',
  );
  assert.equal(
    exprText(simpleToExpr({ tags: ['a', 'b'], tagMode: 'none', bpmMin: 90 })),
    'NOT a AND NOT b AND BPM >= 90',
  );
});

test('a mix can use the same playlist twice with different filters', () => {
  const t = (id: string, bpm: number): Track => ({
    uri: `spotify:track:${id}`,
    id,
    name: id,
    artists: [id],
    durationMs: 1,
  });
  const bpm: Record<string, number> = { s1: 90, s2: 100, f1: 170, f2: 190 };
  const r: Ruleset = {
    id: 'm',
    name: 'Mix',
    entries: [
      {
        playlistId: 'p',
        playlistName: 'P',
        percent: 80,
        filterMode: 'expr',
        expr: build({ k: 'bpm', op: '<', a: 120 }),
      },
      {
        playlistId: 'p',
        playlistName: 'P',
        percent: 20,
        filterMode: 'expr',
        expr: build({ k: 'bpm', op: 'between', a: 160, b: 200 }),
      },
    ],
  };
  assert.deepEqual(validateRuleset(r), []);
  const ctx: GeneratorContext = {
    rulesets: { m: r },
    structures: {},
    pools: { p: ['s1', 's2', 'f1', 'f2'].map((id) => t(id, bpm[id])) },
    backupPlaylistId: null,
    rng: Math.random,
    bpmOf: (x) => bpm[x.id],
  };
  assert.deepEqual(
    entryTracks(ctx, r.entries[0]).map((x) => x.id),
    ['s1', 's2'],
  );
  assert.deepEqual(
    entryTracks(ctx, r.entries[1]).map((x) => x.id),
    ['f1', 'f2'],
  );
  const broken = { ...r, entries: [{ ...r.entries[0], percent: 100, expr: build({ k: '(' }, tag('a')) }] };
  assert.match(validateRuleset(broken).join(), /not finished/);
});
