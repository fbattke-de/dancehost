import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OwnQueue, type OwnSong } from './ownQueue';

test('a song that starts leaves the queue, with everything in front of it', () => {
  const q = new OwnQueue();
  for (const u of ['a', 'b', 'c']) q.add(u, 0);
  q.started('x');
  assert.deepEqual(q.uris, ['a', 'b', 'c']);
  q.started('b');
  assert.deepEqual(q.uris, ['c']);
});

test('a song started directly leaves its queued copy', () => {
  const q = new OwnQueue();
  q.add('a', 0);
  q.startedDirectly('a');
  q.started('a');
  assert.deepEqual(q.uris, ['a']);
  q.started('a', true);
  assert.deepEqual(q.uris, []);
});

test('songs missing in the list of Spotify go only after a while', () => {
  const q = new OwnQueue();
  q.add('a', 0);
  q.add('b', 50_000);
  q.compare([], 60_000);
  assert.deepEqual(q.uris, ['b']);
});

test('saved songs come back as not certain, old ones are dropped', () => {
  let saved: OwnSong[] = [];
  const q = new OwnQueue((s) => (saved = s));
  q.add('old', 0);
  q.add('new', 13 * 3_600_000);
  const again = new OwnQueue();
  again.restore(saved, 13 * 3_600_000 + 1);
  assert.deepEqual(again.uris, ['new']);
  assert.ok(again.isUnsure('new'));
  again.confirm('new');
  assert.ok(!again.isUnsure('new'));
});
