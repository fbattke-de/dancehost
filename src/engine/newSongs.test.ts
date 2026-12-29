import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as N from './newSongs';
import type { Track } from './types';

const song = (id: string, extra: Partial<Track> = {}): Track => ({
  uri: `spotify:track:${id}`,
  id,
  name: `Song ${id}`,
  artists: [`Artist ${id}`],
  durationMs: 180_000,
  isrc: `ISRC${id}`,
  ...extra,
});
const rows = (...tracks: Track[]): N.PlaylistRow[] => tracks.map((track) => ({ track, playable: true }));
const many = (n: number, from = 1) => Array.from({ length: n }, (_, i) => song(`s${from + i}`));
const ids = (list: Track[]) => list.map((t) => t.id);
const OPT = { goOn: true, skipped: false };

/** One source S and one target T, used as the screens do. */
function session(source: N.PlaylistRow[], target: N.PlaylistRow[], state: N.NewSongsState = N.NO_NEW_SONGS) {
  let c = N.comparePlaylists(source, target);
  let round: N.Round;
  let index = 0;
  const s = {
    get state() {
      return state;
    },
    get round() {
      return round;
    },
    get index() {
      return index;
    },
    get pair() {
      return state.pairs['S>T'];
    },
    view: () => N.look(c, state, 'S', 'T'),
    next: (o = OPT) => ids(N.songsToCheck(c, s.view(), o)),
    /** The label of the option: 17/54. */
    place: (o = OPT) => `${s.view().done}/${s.view().done + s.next({ ...o, goOn: true }).length}`,
    counter: () => `${round.before + index + 1}/${round.before + round.songs.length}`,
    start(o = OPT) {
      const r = N.startRound(state, c, 'S', 'T', o, 1);
      state = r.state;
      round = r.round;
      index = s.pair.open.length;
    },
    choose(what: string) {
      for (const w of what) state = N.decide(state, c, round, index++, w === 'c' ? 'copy' : 'skip', 2);
    },
    back: () => void index--,
    putBack: (id: string, on = true) => void (state = N.setPutBack(state, 'S', 'T', id, on)),
    /** Ends the round; the chosen songs are in the target then. */
    end() {
      const added = N.songsToAdd(s.pair, target);
      target = [...target, ...rows(...added)];
      state = N.endRound(state, 'S', 'T', s.pair.open.length === round.songs.length, 3);
      c = N.comparePlaylists(source, target);
      return ids(added);
    },
    source(next: N.PlaylistRow[]) {
      source = next;
      c = N.comparePlaylists(source, target);
    },
  };
  return s;
}

test('a song counts as there by track, recording code or title and main artist, also when greyed out', () => {
  const target: N.PlaylistRow[] = [
    ...rows(
      song('a'),
      song('x', { isrc: 'isrcb' }),
      song('y', { name: 'Song c - 2011 Remaster', artists: ['The Artist c'] }),
    ),
    { track: song('d2', { name: 'Song d', artists: ['Artist d'] }), playable: false },
  ];
  const c = N.comparePlaylists(rows(song('a'), song('b'), song('c'), song('d'), song('e')), target);
  assert.deepEqual([...c.matches.keys()], ['a', 'b', 'c', 'd']);
  assert.equal(c.matches.get('d')!.yours.playable, false);
});

test('songs that are twice in the source come up once, those that do not play not at all', () => {
  const c = N.comparePlaylists(
    [{ track: song('gone'), playable: false }, ...rows(song('a'), song('a'), song('a2', { isrc: 'ISRCa' }), song('b'))],
    [],
  );
  assert.deepEqual(ids(c.songs), ['a', 'b']);
  assert.equal(c.unplayable, 1);
});

test('the reason a song is left out says no more than is known', () => {
  const kind = (theirs: Partial<Track>, yours: Partial<Track>) =>
    N.comparePlaylists(
      rows(song('a', theirs)),
      rows(song('b', { name: 'Song a', artists: ['Artist a'], ...yours })),
    ).matches.get('a')!;
  assert.equal(kind({}, { isrc: 'ISRCa' }).kind, 'same');
  assert.equal(kind({}, { durationMs: 182_000 }).kind, 'title', 'other code, 2 s apart');
  const longer = kind({ durationMs: 261_000 }, { durationMs: 182_000 });
  assert.deepEqual([longer.kind, longer.longerBy], ['length', 79]);
  assert.equal(kind({}, { isrc: 'ISRCa', durationMs: 183_000 }).kind, 'length', 'also with the same code');
  // The closest of several copies is the one compared with.
  const c = N.comparePlaylists(
    rows(song('a')),
    rows(song('b', { name: 'Song a', artists: ['Artist a'], durationMs: 300_000 }), song('c', { isrc: 'ISRCa' })),
  );
  assert.equal(c.matches.get('a')!.yours.track.id, 'c');
});

test('54 new songs: stop at 17, go on at 18 with the other 37', () => {
  const s = session(rows(...many(54)), []);
  assert.equal(s.view().done, 0);
  s.start();
  assert.equal(s.counter(), '1/54');
  s.choose('cscscscscscssssss');
  assert.equal(s.counter(), '18/54');
  assert.equal(s.end().length, 6);
  assert.deepEqual([s.view().fresh.length, s.view().skipped.length, s.view().left.length], [37, 11, 6]);
  assert.equal(s.place(), '17/54');
  s.start();
  assert.equal(s.counter(), '18/54');
  assert.equal(s.round.songs[0].track.id, 's18');
  // From the top: the same songs, counted from 1.
  s.start({ goOn: false, skipped: false });
  assert.equal(s.counter(), '1/37');
});

test('skipped songs come up when included, marked as such; when going on, only those after the place', () => {
  const s = session(rows(...many(10)), []);
  s.start();
  s.choose('ssssssssss');
  s.end();
  assert.equal(s.view().done, 0, 'finished: nothing to continue');
  assert.deepEqual(s.next(), []);
  assert.equal(s.next({ goOn: false, skipped: true }).length, 10);
  s.start({ goOn: false, skipped: true });
  assert.ok(s.round.songs.every((x) => x.skippedBefore));
  s.choose('scs');
  s.end();
  assert.equal(s.place({ goOn: true, skipped: true }), '3/10');
  assert.deepEqual(s.next({ goOn: true, skipped: true }), ['s4', 's5', 's6', 's7', 's8', 's9', 's10']);
  assert.equal(s.next({ goOn: false, skipped: true }).length, 9);
});

test('skips are kept per target and hold for any source; copying a song forgets its skip', () => {
  const s = session(rows(...many(3)), []);
  s.start();
  s.choose('ss');
  s.end();
  const same = N.comparePlaylists(rows(song('other', { isrc: 'ISRCs1' }), song('new')), []);
  assert.deepEqual(ids(N.look(same, s.state, 'S2', 'T').fresh), ['new']);
  assert.deepEqual(ids(N.look(same, s.state, 'S2', 'T2').fresh), ['other', 'new']);
  s.start({ goOn: false, skipped: true });
  s.choose('c');
  s.end();
  assert.ok(!s.state.skips.T.includes('isrc:ISRCS1'));
  assert.ok(s.state.skips.T.includes('isrc:ISRCS2'));
});

test('going back and deciding again replaces the choice and keeps the counts right', () => {
  const s = session(rows(...many(5)), []);
  s.start();
  s.choose('cc');
  s.back();
  s.back();
  s.choose('s');
  assert.deepEqual(
    s.pair.open.map((d) => d.what),
    ['skip', 'copy'],
  );
  assert.equal(s.pair.done, 2);
  assert.deepEqual(ids(N.chosen(s.pair).map((d) => d.track)), ['s2']);
});

test('an unfinished round survives without being ended', () => {
  const first = session(rows(...many(6)), []);
  first.start();
  first.choose('csc');
  // The app was closed: only what is stored is left.
  const s = session(rows(...many(6)), [], JSON.parse(JSON.stringify(first.state)));
  assert.equal(s.place(), '3/6');
  assert.equal(s.view().waiting, 2);
  assert.deepEqual([s.view().fresh.length, s.view().skipped.length], [3, 1]);
  s.start();
  assert.equal(s.counter(), '4/6');
  s.back();
  s.choose('s');
  assert.equal(s.counter(), '4/6');
  // From the top instead: the copy chosen before is still added.
  s.start({ goOn: false, skipped: true });
  assert.equal(s.counter(), '1/5');
  s.choose('sc');
  assert.deepEqual(s.end(), ['s1', 's3']);
});

test('the place is found again after the source has changed', () => {
  const s = session(rows(...many(10)), []);
  s.start({ goOn: false, skipped: false });
  s.choose('ssssssssss');
  s.end();
  s.start({ goOn: false, skipped: true });
  s.choose('ssss');
  s.end();
  // Two songs new at the top, the fourth one gone.
  const now = [...many(2, 90), ...many(10)].filter((t) => t.id !== 's4');
  s.source(rows(...now));
  assert.deepEqual(s.next({ goOn: true, skipped: true }), ['s90', 's91', 's5', 's6', 's7', 's8', 's9', 's10']);
});

test('a song put back joins the round, once', () => {
  const s = session(
    rows(song('a', { durationMs: 261_000 }), song('b')),
    rows(song('a2', { name: 'Song a', artists: ['Artist a'] })),
  );
  assert.deepEqual(s.next(), ['b']);
  s.putBack('a');
  assert.deepEqual(s.next(), ['a', 'b']);
  assert.equal(s.view().putBack.size, 1);
  assert.equal(s.view().left.length, 0);
  s.putBack('a', false);
  assert.deepEqual(s.next(), ['b']);
  s.putBack('a');
  s.start();
  s.choose('c');
  assert.deepEqual(s.end(), ['a'], 'added although a song of that name is there');
  assert.deepEqual(s.next(), ['b']);
  assert.equal(s.view().left.length, 1);
});

test('songs added to the target meanwhile are not doubled', () => {
  const s = session(rows(...many(3)), []);
  s.start();
  s.choose('ccc');
  const target = rows(song('zz', { isrc: 'ISRCs2' }), song('s3'));
  assert.deepEqual(ids(N.songsToAdd(s.pair, target)), ['s1']);
  // Unless they are there from an attempt of ours that got no answer.
  const sent = N.setSending(s.state, 'S>T', many(3), []);
  assert.deepEqual(ids(N.songsToAdd(sent.pairs['S>T'], rows(song('s3')))), ['s1', 's2', 's3']);
});

test('undo brings the choices back, and leaves alone what was changed since', () => {
  const s = session(rows(...many(4)), [], { skips: { T: ['isrc:ISRCS2', 'old'] }, pairs: {} });
  s.start({ goOn: false, skipped: true });
  s.choose('sc');
  const before = s.state;
  const after = N.endRound(before, 'S', 'T', false, 5);
  assert.deepEqual(new Set(after.skips.T), new Set(['old', 'isrc:ISRCS1', 'ta:song s1|artist s1']));
  const undone = N.restoreRound(after, before, after, 'S>T');
  assert.deepEqual(new Set(undone.skips.T), new Set(before.skips.T));
  assert.equal(undone.pairs['S>T'].open.length, 2);
  const used = N.setPutBack(after, 'S', 'T', 's9', true);
  const kept = N.restoreRound(used, before, after, 'S>T');
  assert.equal(kept.pairs['S>T'], used.pairs['S>T']);
  assert.ok(kept.skips.T.includes('isrc:ISRCS1') && kept.skips.T.includes('isrc:ISRCS2'));
});

test('export files: round trip, damaged parts left out, merged with what is here', async () => {
  const s = session(rows(...many(4)), []);
  s.start();
  s.choose('cs');
  const { parseBackup } = await import('../lib/backup');
  const file = (newSongs: unknown) =>
    parseBackup(JSON.stringify({ app: 'spotifyparty', version: 1, rulesets: [], structures: [], newSongs }));
  assert.equal(file(undefined).newSongs, undefined, 'files from before 0.87');
  assert.deepEqual(file(s.state).newSongs, s.state);
  const bad = file({ skips: { T: ['k', 5], U: 'x' }, pairs: { 'S>T': { open: [{ what: 'copy', track: {} }] }, x: 1 } });
  assert.deepEqual(bad.newSongs!.skips, { T: ['k'] });
  assert.deepEqual(bad.newSongs!.pairs['S>T'].open, []);
  const merged = N.mergeNewSongs({ skips: { T: ['k'] }, pairs: {} }, { ...s.state, skips: { T: ['k', 'l'] } });
  assert.deepEqual(merged, { skips: { T: ['k', 'l'] }, pairs: s.state.pairs });
  // Songs still to be added here are never replaced.
  const mine = N.mergeNewSongs(s.state, { skips: {}, pairs: { 'S>T': { ...s.pair, at: 99, open: [] } } });
  assert.equal(mine.pairs['S>T'], s.pair);
});

test('songEnded: the end, a crossfade and a repeat; not a pause or a change before it', () => {
  const song = { uri: 'a', endsAt: 100_000, durationMs: 60_000 };
  const at = (now: number, trackUri: string | null, isPlaying: boolean, progressMs: number) =>
    N.songEnded(song, { trackUri, isPlaying, progressMs }, now);
  assert.equal(at(100_500, 'a', false, 0), true, 'stopped');
  assert.equal(at(100_500, 'a', false, 60_000), true);
  assert.equal(at(101_000, 'b', true, 1_000), true, 'something else follows');
  assert.equal(at(99_000, 'b', true, 3_000), true, 'crossfade');
  assert.equal(at(900_000, 'b', true, 5_000), true, 'noticed late');
  assert.equal(at(101_000, 'a', true, 900), true, 'repeats');
  assert.equal(at(101_000, 'a', false, 50_000), false, 'paused');
  assert.equal(at(80_000, 'a', false, 0), false, 'moved to the start and paused');
  assert.equal(at(101_000, 'b', true, 20_000), false, 'another song since long before the end');
  assert.equal(at(80_000, 'b', true, 1_000), false);
  assert.equal(at(100_800, 'a', true, 59_400), false, 'plays a little longer');
  assert.equal(at(130_000, 'a', true, 40_000), false, 'moved back');
});

test('an export keeps songs left undecided, and nothing damaged', () => {
  const pair = { at: 1, done: 1, place: null, putBack: [], open: [], carried: [] };
  const read = (passed: unknown) => N.parseNewSongs({ skips: {}, pairs: { 'a>b': { ...pair, passed } } })!.pairs['a>b'];
  assert.deepEqual(read(['x', 5]), { ...pair, passed: ['x'] });
  assert.deepEqual(read([]), pair);
});
