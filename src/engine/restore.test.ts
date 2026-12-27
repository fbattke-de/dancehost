import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restoreItems, restoreKeys, restoreSongTags, restoreWords } from './restore';

const it = (id: string, v = 0) => ({ id, v });

test('a removed item goes back to its place, items changed since stay', () => {
  const before = [it('a'), it('b'), it('c')];
  const after = [before[0], it('c', 1)]; // b removed, c changed by it
  assert.deepEqual(restoreItems(after, before, after), before);
  const edited = [it('a', 5), after[1], it('new')];
  assert.deepEqual(restoreItems(edited, before, after), [it('a', 5), it('b'), it('c'), it('new')]);
  const cEdited = [after[0], it('c', 9)];
  assert.deepEqual(restoreItems(cEdited, before, after), [it('a'), it('b'), it('c', 9)]);
  // Deleted since: it doesn't come back.
  assert.deepEqual(restoreItems([after[0]], before, after), [it('a'), it('b')]);
});

test('items the change added go away again, unless edited since', () => {
  const before = [it('a')];
  const after = [it('x'), it('y')];
  assert.deepEqual(restoreItems(after, before, after), before);
  assert.deepEqual(restoreItems([after[0], it('y', 2)], before, after), [it('a'), it('y', 2)]);
});

test('words: order is kept, words added since stay', () => {
  assert.deepEqual(restoreWords(['a', 'c', 'new'], ['a', 'b', 'c'], ['a', 'c']), ['a', 'b', 'c', 'new']);
  assert.deepEqual(restoreWords(['x', 'c'], ['a', 'b', 'c'], ['x', 'c']), ['a', 'b', 'c']);
});

test('song tags: a tag comes back next to tags given since', () => {
  const before = { s1: ['slow', 'easy'], s2: ['slow'], s3: ['easy'] };
  const after = { s1: ['easy'], s3: before.s3 };
  assert.deepEqual(restoreSongTags(after, before, after), before);
  const now = { ...after, s1: ['easy', 'blue'], s3: ['hard'], s4: ['red'] };
  assert.deepEqual(restoreSongTags(now, before, after), {
    s1: ['slow', 'easy', 'blue'],
    s2: ['slow'],
    s3: ['hard'],
    s4: ['red'],
  });
});

test('keys: only what the change touched goes back', () => {
  const before: Record<string, number> = { a: 1, b: 2 };
  const after = { a: 1, b: 3, c: 4 };
  assert.deepEqual(restoreKeys({ a: 7, b: 3, c: 4 }, before, after), { a: 7, b: 2 });
  assert.deepEqual(restoreKeys({ a: 1, b: 9 }, before, after), { a: 1, b: 9 });
});
