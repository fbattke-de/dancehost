import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findDuplicates,
  mergeDuplicateChoices,
  withAnswer,
  withoutCopies,
  type Answers,
  type SongList,
} from './duplicates';
import type { Track } from './types';

const tr = (id: string, name: string, artist: string, sec: number, isrc?: string): Track => ({
  id,
  uri: `spotify:track:${id}`,
  name,
  artists: [artist],
  durationMs: sec * 1000,
  isrc,
});
const list = (id: string, ...tracks: Track[]): SongList => ({ id, name: id, tracks });
const find = (lists: SongList[], answers: Answers = {}) => findDuplicates(lists, answers);

const shiny = tr('1', 'Shiny Stockings', 'Count Basie', 317, 'US1');
const shinyBest = tr('2', 'Shiny Stockings - Remastered', 'Count Basie', 317, 'us1');
const shinyOther = tr('3', 'Shiny Stockings', 'Count Basie', 318, 'US2');
const shinyLong = tr('4', 'Shiny Stockings', 'Count Basie', 330, 'US3');

test('the same recording on two albums is a duplicate, by code or by title, artist and length', () => {
  const byCode = find([list('A', shiny, shinyBest)]);
  assert.equal(byCode.inside.length, 1);
  assert.equal(byCode.inside[0].recording.by, 'code');
  assert.equal(byCode.across.length, 0);
  const byTitle = find([list('A', shiny), list('B', shinyOther)]);
  assert.equal(byTitle.inside.length, 0);
  assert.equal(byTitle.across[0].by, 'title');
});

test('a song that is in a playlist twice under the same link is a duplicate', () => {
  const d = find([list('A', shiny, shiny)]);
  assert.equal(d.inside.length, 1);
  assert.equal(d.inside[0].recording.versions.length, 1);
});

test('another length or a similar artist name is for the user to decide', () => {
  const d = find([list('A', shiny, shinyLong)]);
  assert.equal(d.inside.length, 0);
  assert.deepEqual([d.unsure[0].why, d.unsure[0].diffMs], ['length', 13_000]);
  const orchestra = tr('5', 'Shiny Stockings', 'Count Basie Orchestra', 317, 'US5');
  assert.equal(find([list('A', shiny, orchestra)]).unsure[0].why, 'artist');
  const wrongCode = tr('6', 'Something Else', 'Count Basie', 200, 'US1');
  assert.equal(find([list('A', shiny, wrongCode)]).unsure.length, 1, 'same code, lengths far apart');
});

test('covers, live versions and much longer versions are not duplicates', () => {
  const others = [
    tr('7', 'Shiny Stockings', 'Ella Fitzgerald', 317, 'US7'),
    tr('8', 'Shiny Stockings - Live', 'Count Basie', 317, 'US8'),
    tr('9', 'Shiny Stockings', 'Count Basie', 400, 'US9'),
  ];
  const d = find([list('A', shiny, ...others)]);
  assert.deepEqual([d.inside.length, d.across.length, d.unsure.length], [0, 0, 0]);
});

test('answers are kept and also hold for copies added later', () => {
  const lists = [list('A', shiny, shinyLong)];
  const { a, b } = find(lists).unsure[0];
  const same = find(lists, withAnswer({}, a.versions, b.versions, 'same'));
  assert.equal(same.inside[0].recording.by, 'answer');
  assert.equal(same.unsure.length, 0);
  const no = withAnswer({}, a.versions, b.versions, 'different');
  const later = find([list('A', shiny, shinyLong, shinyBest)], no);
  assert.equal(later.unsure.length, 0);
  assert.equal(later.inside.length, 1);
  assert.equal(later.inside[0].recording.versions.length, 2);
});

test('a song marked as different stays apart, also when a third copy matches both', () => {
  const no = withAnswer({}, [{ track: shiny, playlistIds: [] }], [{ track: shinyOther, playlistIds: [] }], 'different');
  const third = tr('10', 'Shiny Stockings', 'Count Basie', 317);
  const groups = find([list('A', shiny, shinyOther, third)], no).inside.map((i) => i.recording.versions.length);
  assert.deepEqual(groups, [2]);
});

test('removing copies leaves the kept song in the playlist once', () => {
  const [a, b] = withoutCopies([list('A', shinyBest, shiny, shinyLong, shiny), list('B', shinyBest)], 'A', ['2'], '1');
  assert.deepEqual(
    a.tracks.map((t) => t.id),
    ['1', '4'],
  );
  assert.equal(b.tracks.length, 1);
});

test('export files: answers and playlists left out are read, damaged parts left out, merged with what is here', async () => {
  const { parseBackup } = await import('../lib/backup');
  const file = (more: object) =>
    parseBackup(JSON.stringify({ app: 'spotifyparty', version: 1, rulesets: [], structures: [], ...more }));
  const old = file({});
  assert.deepEqual([old.duplicates, old.newSongsLast], [undefined, undefined], 'files from before 0.88');
  const mine = { answers: { 'a|b': 'same' as const, 'c|d': 'different' as const }, skipped: ['p'] };
  assert.deepEqual(file({ duplicates: mine }).duplicates, mine);
  const bad = file({ duplicates: { answers: { 'a|b': 'maybe', x: 'same', 'c|d': 'same' }, skipped: ['p', 5, ''] } });
  assert.deepEqual(bad.duplicates, { answers: { 'c|d': 'same' }, skipped: ['p'] });
  assert.deepEqual(file({ duplicates: { answers: [], skipped: 'p' } }).duplicates, { answers: {}, skipped: [] });
  assert.deepEqual(
    mergeDuplicateChoices(mine, { answers: { 'a|b': 'different', 'e|f': 'same' }, skipped: ['q', 'p'] }),
    {
      answers: { 'a|b': 'same', 'c|d': 'different', 'e|f': 'same' },
      skipped: ['p', 'q'],
    },
  );
  const source = { id: 's', name: 'S', ownerId: 'o', ownerName: 'O', trackCount: 3 };
  assert.deepEqual(file({ newSongsLast: { source, targetId: 't' } }).newSongsLast, { source, targetId: 't' });
  assert.deepEqual(file({ newSongsLast: { source: { id: 's' }, targetId: 5 } }).newSongsLast, {
    source: null,
    targetId: null,
  });
});
