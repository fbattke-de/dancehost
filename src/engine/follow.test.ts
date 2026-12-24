/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  followLive,
  followPreview,
  NOTHING_SEEN,
  QUEUE_AFTER_MS,
  type LiveInput,
  type Report,
  type Seen,
} from './follow';
import { addManual, allItems, createParty, setEndAfter, startItem } from './party';
import type { PartyState, Track } from './types';

const DURATION = 180_000;
const track = (n: number): Track => ({
  uri: `spotify:track:t${n}`,
  id: `t${n}`,
  name: `Song ${n}`,
  artists: ['Artist'],
  durationMs: DURATION,
  isrc: `ISRC${n}`,
});

/** A live party with three manual songs, playing the first. */
function party(): PartyState {
  let s = createParty('Test', null);
  for (const n of [1, 2, 3]) s = addManual(s, track(n));
  return startItem(s, s.manual[0].key);
}

const report = (n: number, progressMs: number, isPlaying = true): Report => ({
  trackUri: `spotify:track:t${n}`,
  progressMs,
  isPlaying,
});
const saw = (n: number, progress: number, at: number, playing = true): Seen => ({
  uri: `spotify:track:t${n}`,
  progress,
  at,
  playing,
});

function input(over: Partial<LiveInput>): LiveInput {
  return {
    state: party(),
    pb: null,
    prev: NOTHING_SEEN,
    now: 100_000,
    prefetchedKey: null,
    queuedDuring: null,
    stopped: false,
    ignoreEndUntil: 0,
    prefetchNext: true,
    endTimerKey: null,
    ...over,
  };
}

test('follow: listening time counts, a seek does not', () => {
  const played = followLive(input({ pb: report(1, 31_500), prev: saw(1, 30_000, 98_500) }));
  assert.equal(played?.playedMs, 1500);
  const seek = followLive(input({ pb: report(1, 90_000), prev: saw(1, 30_000, 98_500) }));
  assert.equal(seek?.playedMs, 0);
});

test('follow: queues the next song once, after the first seconds', () => {
  const s = party();
  const early = followLive(input({ state: s, pb: report(1, 2000), prev: saw(1, 500, 98_500) }));
  assert.deepEqual(early?.step, { kind: 'watch', queue: null, stopInMs: null });
  const later = followLive(
    input({ state: s, pb: report(1, QUEUE_AFTER_MS + 1000), prev: saw(1, QUEUE_AFTER_MS - 500, 98_500) }),
  );
  assert.equal(later?.step.kind === 'watch' && later.step.queue?.key, s.manual[1].key);
  const again = followLive(
    input({ state: s, queuedDuring: s.manual[0].key, pb: report(1, 20_000), prev: saw(1, 18_500, 98_500) }),
  );
  assert.equal(again?.step.kind === 'watch' && again.step.queue, null);
  const off = followLive(input({ state: s, prefetchNext: false, pb: report(1, 20_000), prev: saw(1, 18_500, 98_500) }));
  assert.equal(off?.step.kind === 'watch' && off.step.queue, null);
});

test('follow: Spotify went on to the queued song', () => {
  const s = party();
  const d = followLive(
    input({ state: s, prefetchedKey: s.manual[1].key, pb: report(2, 500), prev: saw(1, DURATION - 1000, 98_500) }),
  );
  assert.deepEqual(d?.step, { kind: 'follow', key: s.manual[1].key });
});

test('follow: a song that ended moves on, noting songs Spotify played unexpectedly', () => {
  const s = party();
  // Spotify stopped at the end.
  const stopped = followLive(
    input({ state: s, pb: report(1, DURATION - 500, false), prev: saw(1, DURATION - 500, 98_500, false) }),
  );
  assert.deepEqual(stopped?.step, { kind: 'advance', leftovers: false });
  // Spotify went on to a song the app didn't queue.
  const other = followLive(
    input({
      state: s,
      pb: { trackUri: 'spotify:track:x', progressMs: 500, isPlaying: true },
      prev: saw(1, DURATION - 2000, 98_500),
    }),
  );
  assert.deepEqual(other?.step, { kind: 'advance', leftovers: true });
  // Checks were missed while the phone slept: the song should be over by now.
  const slept = followLive(input({ state: s, pb: null, prev: saw(1, DURATION - 60_000, 30_000) }));
  assert.equal(slept?.step.kind, 'advance');
});

test('follow: no end right after a restart, or after the party was ended', () => {
  const s = party();
  const near = { state: s, pb: report(1, 1000), prev: saw(1, DURATION - 2000, 98_500) };
  assert.equal(followLive(input(near))?.step.kind, 'advance');
  assert.equal(followLive(input({ ...near, ignoreEndUntil: 200_000 }))?.step.kind, 'watch');
  assert.equal(followLive(input({ ...near, stopped: true }))?.step.kind, 'watch');
});

test('follow: the last song of an ending party stops at its end', () => {
  const s = setEndAfter(party(), 0);
  const d = followLive(input({ state: s, pb: report(1, DURATION - 2000), prev: saw(1, DURATION - 3500, 98_500) }));
  assert.deepEqual(d?.step, { kind: 'watch', queue: null, stopInMs: 1700 });
  // Spotify already went on to a queued song: end now.
  const queued = followLive(
    input({ state: s, prefetchedKey: s.manual[1].key, pb: report(2, 500), prev: saw(1, DURATION - 1000, 98_500) }),
  );
  assert.deepEqual(queued?.step, { kind: 'endNow' });
});

test('follow: nothing to follow without a current song', () => {
  assert.equal(followLive(input({ state: createParty('Empty', null), pb: report(1, 1000) })), null);
});

test('preview: queues the next song, follows it, and replaces unexpected songs', () => {
  const items = allItems(party());
  const base = {
    items,
    key: items[0].key,
    queued: null,
    startedAt: 0,
    prev: saw(1, 10_000, 98_500),
    now: 100_000,
    prefetchNext: true,
  };
  assert.deepEqual(followPreview({ ...base, pb: report(1, 11_500) }), { kind: 'queue', item: items[1] });
  assert.deepEqual(followPreview({ ...base, queued: items[1].key, pb: report(2, 500) }), {
    kind: 'followQueued',
    key: items[1].key,
  });
  assert.deepEqual(
    followPreview({
      ...base,
      prev: saw(1, DURATION - 1000, 98_500),
      pb: { trackUri: 'spotify:track:x', progressMs: 500, isPlaying: true },
    }),
    { kind: 'replace', key: items[1].key },
  );
  assert.deepEqual(followPreview({ ...base, queued: 'none', pb: report(1, DURATION - 1000, false) }), {
    kind: 'playNext',
    key: items[1].key,
  });
  assert.deepEqual(followPreview({ ...base, startedAt: 99_000, pb: report(1, 500) }), { kind: 'none' });
  assert.deepEqual(followPreview({ ...base, key: 'gone', pb: report(1, 500) }), { kind: 'lost' });
});

test('follow: near the end, start the next song ourselves unless it waits in Spotify queue', () => {
  const s = party();
  const near = { state: s, pb: report(1, DURATION - 2000), prev: saw(1, DURATION - 3500, 98_500) };
  // Not queued (queueing off, failed, or the next song changed since): switch just before the end.
  const d = followLive(input({ ...near, queuedDuring: s.manual[0].key }));
  assert.equal(d?.step.kind === 'watch' && d.step.switchInMs, 1750);
  assert.equal(d?.step.kind === 'watch' && d.step.checkInMs, null);
  // Queued: Spotify goes on by itself; check right after the end.
  const q = followLive(input({ ...near, queuedDuring: s.manual[0].key, prefetchedKey: s.manual[1].key }));
  assert.equal(q?.step.kind === 'watch' && q.step.checkInMs, 2400);
  assert.equal(q?.step.kind === 'watch' && q.step.switchInMs, null);
  // A timer for this song is already set: nothing new.
  const set = followLive(input({ ...near, queuedDuring: s.manual[0].key, endTimerKey: s.manual[0].key }));
  assert.deepEqual(set?.step, { kind: 'watch', queue: null, stopInMs: null });
});

test('follow: after a pause near the end, or once the party was ended, nothing starts by itself', () => {
  const s = party();
  const prev = saw(1, DURATION - 3500, 98_500);
  // Paused in the app two seconds before the end: not the end of the song.
  const paused = followLive(input({ state: s, paused: true, pb: report(1, DURATION - 2000, false), prev }));
  assert.deepEqual(paused?.step, { kind: 'watch', queue: null, stopInMs: null });
  // An answer from just before the pause (or the end of the party) still says "playing".
  for (const hold of [{ paused: true }, { stopped: true }]) {
    const late = followLive(input({ state: s, ...hold, pb: report(1, DURATION - 2000), prev }));
    assert.deepEqual(late?.step, { kind: 'watch', queue: null, stopInMs: null });
  }
});
