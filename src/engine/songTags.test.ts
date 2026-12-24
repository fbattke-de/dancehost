import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesTags, renameTag, tagFilterText, tagsOf, withTag } from './songTags';
import { entryTracks, type GeneratorContext } from './generator';
import type { Track } from './types';

const tr = (id: string, name: string, isrc?: string): Track => ({
  uri: `spotify:track:${id}`,
  id,
  name,
  artists: ['Count Basie'],
  durationMs: 180_000,
  isrc,
});

test('a song keeps its tags under another Spotify link', () => {
  const a = tr('a', 'Shiny Stockings', 'US1');
  const remaster = tr('b', 'Shiny Stockings - 2011 Remaster', 'US2');
  let m = withTag({}, [a], 'medium', true);
  m = withTag(m, [a], 'easy', true);
  assert.deepEqual(tagsOf(m, remaster, ['easy', 'medium']), ['easy', 'medium']);
  m = withTag(m, [remaster], 'easy', false);
  assert.deepEqual(tagsOf(m, remaster), ['medium']);
  assert.deepEqual(tagsOf(withTag(m, [a, remaster], 'medium', false), remaster), []);
});

test('rename and delete a tag on all songs', () => {
  const a = tr('a', 'Corner Pocket', 'US3');
  const m = withTag(withTag({}, [a], 'medium', true), [a], 'easy', true);
  assert.deepEqual(tagsOf(renameTag(m, 'medium', 'mid'), a).sort(), ['easy', 'mid']);
  assert.deepEqual(tagsOf(renameTag(m, 'medium', 'easy'), a), ['easy']);
  assert.deepEqual(tagsOf(renameTag(m, 'medium', null), a), ['easy']);
  assert.deepEqual(renameTag(renameTag(m, 'medium', null), 'easy', null), {});
});

test('tag filter: any of, all of, none of (untagged songs pass none of)', () => {
  assert.equal(matchesTags({ tags: ['fast', 'hard'], tagMode: 'any' }, ['fast']), true);
  assert.equal(matchesTags({ tags: ['fast', 'hard'], tagMode: 'all' }, ['fast']), false);
  assert.equal(matchesTags({ tags: ['fast', 'hard'], tagMode: 'all' }, ['hard', 'fast', 'x']), true);
  assert.equal(matchesTags({ tags: ['blues'], tagMode: 'none' }, []), true);
  assert.equal(matchesTags({ tags: ['blues'], tagMode: 'none' }, ['blues']), false);
  assert.equal(matchesTags({ tags: ['blues'] }, []), false);
  assert.equal(matchesTags({ tags: [] }, []), true);
  assert.equal(tagFilterText({ tags: ['medium', 'easy'] }), 'tagged medium or easy');
  assert.equal(tagFilterText({ tags: ['a', 'b', 'c'], tagMode: 'all' }), 'tagged a, b and c');
  assert.equal(tagFilterText({ tags: ['blues'], tagMode: 'none' }), 'not tagged blues');
});

test('a mix entry picks only songs that pass both its tag and tempo filters', () => {
  const songs = [tr('1', 'One', 'I1'), tr('2', 'Two', 'I2'), tr('3', 'Three', 'I3'), tr('4', 'Four', 'I4')];
  let m = withTag({}, [songs[0], songs[1]], 'medium', true);
  m = withTag(m, [songs[2]], 'fast', true);
  const bpm: Record<string, number> = { '1': 130, '2': 170, '3': 140 };
  const ctx: GeneratorContext = {
    rulesets: {},
    structures: {},
    pools: { p: songs },
    backupPlaylistId: null,
    rng: Math.random,
    bpmOf: (t) => bpm[t.id],
    tagsOf: (t) => tagsOf(m, t),
  };
  const ids = (e: Parameters<typeof entryTracks>[1]) => entryTracks(ctx, e).map((t) => t.id);
  const base = { playlistId: 'p', playlistName: 'P', percent: 100 };
  assert.deepEqual(ids({ ...base, tags: ['medium'] }), ['1', '2']);
  assert.deepEqual(ids({ ...base, tags: ['medium'], bpmMin: 120, bpmMax: 150 }), ['1']);
  assert.deepEqual(ids({ ...base, tags: ['medium', 'fast'], tagMode: 'none' }), ['4']);
  assert.deepEqual(ids(base), ['1', '2', '3', '4']);
});
