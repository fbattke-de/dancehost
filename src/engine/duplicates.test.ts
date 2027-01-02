import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findDuplicates,
  mergeDuplicateChoices,
  withAnswer,
  withVersionAnswer,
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

const pairOf = (a: string, b: string, artist = 'Count Basie', sec = 205) =>
  find([list('A', tr('a', a, 'Count Basie', 200, 'X1'), tr('b', b, artist, sec, 'X2'))]);
const isSimilar = (a: string, b: string) => pairOf(a, b).unsure[0]?.why === 'title';

test('nearly the same title by the same artist is for the user to decide', () => {
  for (const [a, b] of [
    ["Stompin' at the Savoy", 'Stomping at the Savoy'],
    ["Don't Be That Way", 'Dont Be That Way'],
    ['Salt & Pepper', 'Salt and Pepper'],
    ['Lavender Coffin', 'Lavendar Coffin'],
    ['Shiny Stockings', 'Shiny Stokcings'],
    ['Flat Foot Floogie', 'Flat Foot Floogie (The Floy Floy)'],
    ["(I Can't Get No) Satisfaction", 'Satisfaction'],
    ["One O'Clock Jump", '1 O’Clock Jump'],
    ['Jam, Pt. 2', 'Jam (Part II)'],
  ])
    assert.ok(isSimilar(a, b), `${a} / ${b}`);
  for (const [a, b] of [
    ['Blue', 'Blues'],
    ['Opus One', 'Opus Two'],
    ['Night Session 1', 'Night Session 2'],
    ['Jam, Pt. I', 'Jam, Pt. II'],
    ['Jumpin at the Woodside', 'Jumpin at the Woodside - Live'],
    ['Jumpin at the Woodside', 'Jumpin at the Woodside (Live) - 2011 Remaster'],
    ['Jumpin at the Woodside', 'Jumpin at the Woodside (Alternate Take)'],
    ['Lester Leaps In (Take 1)', 'Lester Leaps In (Take 2)'],
    ['Corner Pocket', 'Corner Pocket (Instrumental)'],
    ['Corner Pocket', 'Corner Pocket (Reprise)'],
    ['Every Day', 'Every Night'],
  ])
    assert.equal(pairOf(a, b).unsure.length, 0, `${a} / ${b}`);
  assert.equal(pairOf('Lavender Coffin', 'Lavendar Coffin', 'Count Basie', 221).unsure.length, 0, 'too far apart');
  const d = find([list('A', tr('a', 'Lavender Coffin', 'X', 200), tr('b', 'Lavendar Coffin', 'X', 200))]);
  const { a, b } = d.unsure[0];
  const lists = [list('A', a.versions[0].track, b.versions[0].track)];
  assert.equal(find(lists, withAnswer({}, a.versions, b.versions, 'different')).unsure.length, 0);
  assert.equal(find(lists, withAnswer({}, a.versions, b.versions, 'same')).inside.length, 1);
});

const fever = (id: string, artist: string, name = 'Fever', sec = 200) => tr(id, name, artist, sec, `F${id}`);
const peggy = fever('p', 'Peggy Lee');
const ella = fever('e', 'Ella Fitzgerald', 'Fever - Remastered', 300);
const ray = fever('r', 'Ray Charles', 'Fever (You Give Me)', 150);
const elvis = fever('v', 'Elvis Presley');
const who = (g: { recordings: { versions: { track: Track }[] }[] }) =>
  g.recordings.map((r) => r.versions[0].track.id).join('');

test('the same song by different artists is a group of versions', () => {
  const d = find([list('A', peggy, ella, shiny), list('B', ray)]);
  assert.deepEqual(
    d.insideVersions.map((i) => [i.playlistId, who(i.group), i.group.artists]),
    [['A', 'ep', 2]],
  );
  assert.deepEqual(
    d.acrossVersions.map((g) => [who(g), g.artists, g.name, g.kept]),
    [['epr', 3, 'Fever', false]],
  );
  assert.deepEqual([d.inside.length, d.across.length, d.unsure.length], [0, 0, 0]);
  const alone = find([list('A', peggy, ella)]);
  assert.deepEqual([alone.insideVersions.length, alone.acrossVersions.length], [1, 0], 'not repeated across');
  const live = find([list('A', peggy, fever('l', 'Ella Fitzgerald', 'Fever - Live'))]);
  assert.equal(live.insideVersions.length, 0);
  const related = find([list('A', shiny, tr('o', 'Shiny Stockings', 'Count Basie Orchestra', 250, 'O'))]);
  assert.equal(related.insideVersions.length, 0, 'the same artist');
  const typo = find([
    list('A', tr('1', 'Honeysuckle Rose', 'Fats Waller', 200), tr('2', 'Honeysukle Rose', 'Lena Horne', 180)),
    list('B', tr('3', 'Blue', 'X', 200), tr('4', 'Blues', 'Y', 200)),
  ]);
  assert.deepEqual(
    typo.insideVersions.map((i) => who(i.group)),
    ['12'],
  );
  assert.equal(find([list('A', peggy, { ...ella, artists: [] })]).insideVersions.length, 0, 'artist unknown');
});

test('kept versions come back when another one is added, a different song stays out', () => {
  const two = [list('A', peggy, ella)];
  const { recordings } = find(two).insideVersions[0].group;
  const kept = withVersionAnswer({}, recordings, recordings, 'kept');
  assert.equal(find(two, kept).insideVersions[0].group.kept, true);
  assert.equal(find([list('B', peggy), list('C', ella)], kept).acrossVersions[0].kept, true, 'in any playlist');
  assert.equal(find([list('A', peggy, ella, ray)], kept).insideVersions[0].group.kept, false);
  const copy = fever('p2', 'Peggy Lee');
  assert.equal(find([list('A', peggy, ella, copy)], kept).insideVersions[0].group.kept, true, 'only another copy');
  assert.deepEqual(withVersionAnswer(kept, recordings, recordings, null), {});

  const three = find([list('A', peggy, ella, ray)]).insideVersions[0].group.recordings;
  const rays = three.filter((r) => r.versions[0].track.id === 'r');
  const split = withVersionAnswer({}, rays, three, 'different');
  assert.deepEqual(
    find([list('A', ray, peggy, ella, elvis)], split).insideVersions.map((i) => who(i.group)),
    ['evp'],
  );
  assert.equal(find([list('A', peggy, ray)], split).insideVersions.length, 0);
});

test('"not the same recording" says nothing about versions, and the other way round', () => {
  const long = fever('q', 'Peggy Lee', 'Fever', 212);
  const lists = [list('A', peggy, long, ella)];
  const d = find(lists);
  const { a, b } = d.unsure[0];
  const answers = withAnswer({}, a.versions, b.versions, 'different');
  const g = find(lists, answers).insideVersions[0].group;
  assert.deepEqual([g.recordings.length, g.artists], [3, 2]);
  const kept = withVersionAnswer(answers, g.recordings, g.recordings, 'kept');
  assert.equal(find(lists, kept).unsure.length, 0);
  assert.equal(find(lists, withVersionAnswer({}, g.recordings, g.recordings, 'kept')).unsure.length, 1);
});

test('choices about versions are in the export file; damaged ones are left out', async () => {
  const { parseDuplicateChoices } = await import('./duplicates');
  const answers = { 'song:a|b': 'kept', 'song:a|c': 'different', 'a|b': 'same' };
  assert.deepEqual(parseDuplicateChoices({ answers, skipped: [] })?.answers, answers);
  const bad = { 'song:a|b': 'same', 'a|b': 'kept', 'song:a': 'kept' };
  assert.deepEqual(parseDuplicateChoices({ answers: bad, skipped: [] })?.answers, {});
});

test('a big library is checked quickly', () => {
  const words = 'swing blue jump night rhythm moon river lady boogie train corner sugar honey stomp basie'.split(' ');
  const tracks = Array.from({ length: 12_000 }, (_, i) =>
    tr(
      `t${i}`,
      [i % 15, (i * 7) % 13, (i * 11) % 14, i % 11].map((n) => words[n]).join(' ') + (i % 3 ? '' : 's'),
      `Band ${i % 400}`,
      120 + (i % 200),
      `Z${i}`,
    ),
  );
  const at = performance.now();
  find([list('A', ...tracks)]);
  const ms = performance.now() - at;
  assert.ok(ms < 20_000, `${Math.round(ms)} ms`);
});
