import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addToken,
  backspace,
  canClose,
  canJoin,
  exprError,
  exprText,
  insertToken,
  matchesExpr,
  removeAt,
  removeToken,
  renameTagInExpr,
  simpleToExpr,
  sameFilter,
  type Edited,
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
  // ) can come before its (, and the filter says what is missing.
  assert.equal(canClose(build(tag('a'))), true);
  assert.equal(canClose([]), false);
  assert.match(exprError(build(tag('a'), { k: ')' }))!, /has no \( before it/);
});

/** The expression with | for the cursor. */
const show = ({ tokens, cursor }: Edited) =>
  [...tokens.slice(0, cursor).map((t) => exprText([t])), '|', ...tokens.slice(cursor).map((t) => exprText([t]))].join(
    ' ',
  );
const at = (tokens: FilterToken[], cursor: number): Edited => ({ tokens, cursor });

test('brackets can be added to a finished expression', () => {
  // slow OR blues AND hard → (slow OR blues) AND hard
  const e = build(tag('slow'), { k: 'or' }, tag('blues'), tag('hard'));
  const open = insertToken(at(e, 0), { k: '(' });
  assert.equal(show(open), '( | slow OR blues AND hard');
  assert.match(exprError(open.tokens)!, /still open/);
  const closed = insertToken(at(open.tokens, 4), { k: ')' });
  assert.equal(show(closed), '( slow OR blues ) | AND hard');
  assert.equal(exprError(closed.tokens), null);
  // The other way round: first ), then (.
  const first = insertToken(at(e, 3), { k: ')' });
  assert.equal(exprText(insertToken(at(first.tokens, 0), { k: '(' }).tokens), '(slow OR blues) AND hard');
  // On the wrong side of AND or OR, a bracket goes to the side where it can stand.
  assert.equal(show(insertToken(at(e, 1), { k: '(' })), 'slow OR ( | blues AND hard');
  assert.equal(show(insertToken(at(e, 4), { k: ')' })), 'slow OR blues ) | AND hard');
  assert.equal(show(insertToken(at(e, 1), { k: 'not' })), 'slow OR NOT | blues AND hard');
});

test('parts are added at the cursor, joined on both sides', () => {
  const e = build(tag('a'), { k: 'or' }, tag('b'));
  assert.equal(show(insertToken(at(e, 0), tag('x'))), 'x | AND a OR b');
  assert.equal(show(insertToken(at(e, 1), tag('x'))), 'a AND x | OR b');
  assert.equal(show(insertToken(at(e, 2), tag('x'))), 'a OR x | AND b');
  assert.equal(show(insertToken(at(e, 3), tag('x'))), 'a OR b AND x |');
  assert.equal(show(insertToken(at(e, 1), { k: 'bpm', op: '<', a: 120 })), 'a AND BPM < 120 | OR b');
  assert.equal(show(insertToken(at(build({ k: 'not' }, tag('a')), 1), tag('x'))), 'NOT x | AND a');
  // AND and OR replace the one on either side.
  assert.equal(show(insertToken(at(e, 1), { k: 'and' })), 'a AND | b');
  assert.equal(show(insertToken(at(e, 2), { k: 'and' })), 'a AND | b');
  assert.equal(canJoin(e, 0), false);
  assert.equal(show(insertToken(at(e, 0), { k: 'and' })), '| a OR b');
});

test('the missing part is named before a bracket that is still open', () => {
  assert.match(exprError([{ k: '(' }, tag('a'), { k: 'or' }, { k: 'and' }, tag('b')])!, /^AND needs/);
  assert.match(exprError([{ k: 'or' }, tag('a')])!, /^OR needs/);
  assert.match(exprError([{ k: '(' }, { k: ')' }])!, /empty/);
  assert.match(exprError([{ k: '(' }, { k: 'not' }, { k: ')' }])!, /^\) needs/);
});

test('⌫ takes out one part before the cursor', () => {
  const e = build({ k: '(' }, tag('a'), { k: 'or' }, tag('b'), { k: ')' });
  assert.equal(show(backspace(at(e, 5))), '( a OR b |');
  assert.equal(show(backspace(at(e, 1))), '| a OR b )');
  assert.equal(show(backspace(at(e, 0))), '| ( a OR b )');
  const gap = backspace(at(e, 3));
  assert.equal(show(gap), '( a | b )');
  assert.match(exprError(gap.tokens)!, /AND or OR between/);
  assert.equal(show(insertToken(gap, { k: 'and' })), '( a AND | b )');
});

test('removing a part leaves the cursor between the same parts', () => {
  const e = build({ k: '(' }, tag('a'), { k: 'or' }, tag('b'), { k: ')' }, tag('c'));
  assert.equal(show(removeAt(at(e, 6), 3)), '( a ) AND | c');
  assert.equal(show(removeAt(at(e, 3), 0)), 'a OR | b AND c');
  assert.equal(show(removeAt(at(e, 1), 6)), '( | a OR b )');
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

test('looking at the other kind of filter is not a change', () => {
  const e = { playlistId: 'p', playlistName: 'P', percent: 100, tags: ['a', 'b'] };
  const looked = { ...e, filterMode: 'expr' as const, expr: simpleToExpr(e) };
  assert.equal(sameFilter(e, looked), true);
  assert.equal(sameFilter(e, { ...looked, filterMode: 'simple' }), true);
  assert.equal(sameFilter(e, { ...e, tags: ['b', 'a'], bpmMin: null }), true);
  assert.equal(sameFilter(e, { ...e, tagMode: 'all' }), false);
  assert.equal(sameFilter(e, { ...looked, expr: [tag('c')] }), false);
  assert.equal(
    sameFilter({ ...looked, expr: [tag('c')] }, { ...looked, filterMode: 'simple', expr: [tag('c')] }),
    false,
  );
});
