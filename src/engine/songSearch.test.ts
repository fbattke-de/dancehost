import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fold, highlight, indexSongs, nameFits, searchSongs } from './songSearch';
import type { Track } from './types';

const t = (id: string, name: string, artist = 'X', extra: Partial<Track> = {}): Track => ({
  uri: `spotify:track:${id}`,
  id,
  name,
  artists: [artist],
  durationMs: 1000,
  ...extra,
});
const ids = (index: ReturnType<typeof indexSongs>, q: string) => searchSongs(index, q).map((f) => f.track.id);

test('words in any order, title and artist, without case and accents', () => {
  const index = indexSongs([
    {
      id: 'p',
      tracks: [
        t('1', 'In the Mood', 'Glenn Miller'),
        t('2', 'Déjà Vu', 'Beyoncé'),
        t('3', "Don't Stop", 'Ørsted'),
        t('4', 'Катюша', 'Хор'),
      ],
    },
  ]);
  assert.deepEqual(ids(index, 'miller mood'), ['1']);
  assert.deepEqual(ids(index, 'BEYONCE deja'), ['2']);
  assert.deepEqual(ids(index, 'dont orsted'), ['3']);
  assert.deepEqual(ids(index, 'катюша'), ['4']);
  assert.deepEqual(ids(index, 'mood beyonce'), []);
  assert.deepEqual(ids(index, '  '), []);
  assert.deepEqual(ids(index, '?'), []);
});

test('each recording once, with all its playlists', () => {
  const index = indexSongs([
    { id: 'a', tracks: [t('1', 'Jumpin', 'Basie', { isrc: 'I1' }), t('1', 'Jumpin', 'Basie', { isrc: 'I1' })] },
    { id: 'b', tracks: [t('2', 'Jumpin - 2011 Remaster', 'Basie', { isrc: 'I2' })] },
    { id: 'c', tracks: [t('3', 'Jumpin', 'Other')] },
  ]);
  const found = searchSongs(index, 'jumpin');
  assert.equal(index.length, 2);
  assert.deepEqual(
    found.map((f) => f.playlistIds),
    [['a', 'b'], ['c']],
  );
  assert.deepEqual(ids(index, 'remaster'), ['2'], 'shows the version that fits');
});

test('a version that connects two others merges them', () => {
  const index = indexSongs([
    { id: 'a', tracks: [t('1', 'One', 'A', { isrc: 'I1' })] },
    { id: 'b', tracks: [t('2', 'Two', 'A', { isrc: 'I2' })] },
    { id: 'c', tracks: [t('3', 'Two', 'A', { isrc: 'I1' }), t('4', 'One', 'A', { isrc: 'I3' })] },
  ]);
  assert.equal(index.length, 1);
  assert.deepEqual(searchSongs(index, 'one')[0].playlistIds.sort(), ['a', 'b', 'c']);
});

test('best first: title starts with it, whole words, parts of words', () => {
  const index = indexSongs([{ id: 'p', tracks: [t('1', 'Swinging'), t('2', 'Let it Swing'), t('3', 'Upswing')] }]);
  assert.deepEqual(ids(index, 'swing'), ['1', '2', '3']);
});

test('highlight keeps the text as it is', () => {
  const show = (text: string, q: string) =>
    highlight(text, q)
      .map((p) => (p.hit ? `[${p.text}]` : p.text))
      .join('');
  assert.equal(show('In the Mood', 'mood in'), '[In] the [Mood]');
  assert.equal(show("Don't Stop", 'dont'), "[Don't] Stop");
  assert.equal(show('Große Café', 'grosse cafe'), '[Große] [Café]');
  assert.equal(show('Abc', 'x'), 'Abc');
});

test('playlist names, and the fast way for plain text gives the same', () => {
  assert.ok(nameFits('Lindy – Müde Füße', 'fusse lindy'));
  assert.ok(!nameFits('Lindy', 'blues'));
  assert.equal(fold('Abc 12'), 'abc 12');
});

test('thousands of songs are searched in a moment', () => {
  const tracks = Array.from({ length: 10_000 }, (_, i) => t(`${i}`, `Song number ${i}`, `Artist ${i % 500}`));
  const index = indexSongs([{ id: 'p', tracks }]);
  const at = performance.now();
  assert.equal(searchSongs(index, 'artist 42 number 1042').length, 1);
  assert.ok(performance.now() - at < 500);
});
