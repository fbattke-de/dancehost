import * as P from './party';
import type { PartyItem, PartyState } from './types';

/**
 * Following Spotify while a party plays. The app checks what Spotify plays every POLL_MS and
 * decides from that (and from what it saw last time) what to do next. These functions only
 * decide; the party state (src/state/party.tsx) carries the decisions out.
 */

/** How often the app asks Spotify what it plays. */
export const POLL_MS = 1500;
/** Queue the next song this long before the current one ends. */
export const PREFETCH_MS = 15_000;
/** Queue the next song once the current one has played this long (a quick skip queues nothing). */
export const QUEUE_AFTER_MS = 8_000;
/**
 * Near the end of a song: when the right next song is not waiting in Spotify's queue (queueing is
 * off or failed, or the next song changed after it was queued), the app starts it itself this long
 * before the end, so Spotify never goes on to something else first.
 */
export const SWITCH_EARLY_MS = 250;
/** Check again this long after a song should have ended, instead of waiting for the next regular check. */
export const CHECK_AFTER_END_MS = 400;

/** What Spotify reported (the parts that matter here). */
export interface Report {
  isPlaying: boolean;
  progressMs: number;
  trackUri: string | null;
}

/** What Spotify reported at the last check, and when. */
export interface Seen {
  uri: string | null;
  progress: number;
  at: number;
  playing: boolean;
}

export const NOTHING_SEEN: Seen = { uri: null, progress: 0, at: 0, playing: false };

export function seen(pb: Report | null, now: number): Seen {
  return pb
    ? { uri: pb.trackUri, progress: pb.progressMs, at: now, playing: pb.isPlaying }
    : { ...NOTHING_SEEN, at: now };
}

/**
 * Where the song should be by now. Checks can be missed while the phone sleeps or the connection
 * drops, so this goes on from the last known position.
 */
export function expectedProgress(prev: Seen, now: number): number {
  return prev.playing ? prev.progress + (now - prev.at) : prev.progress;
}

/**
 * The same song was next in Spotify's queue: only a jump from the end back to the start shows that
 * Spotify went on to it.
 */
function startedOver(pb: Report, prev: Seen, now: number, durationMs: number): boolean {
  if (prev.uri !== pb.trackUri || !pb.isPlaying) return false;
  const expected = expectedProgress(prev, now);
  // Also when the checks stopped for a while: it is where it would be if it started at the end.
  if (expected > durationMs && Math.abs(expected - durationMs - pb.progressMs) < 3000) return true;
  return expected > durationMs - 5000 && pb.progressMs < prev.progress - 5000;
}

/**
 * The song jumped back to its start in the middle, and not by this app: somebody pressed next in
 * Spotify while the same song waited in its queue, or went back to the start there.
 */
export function jumpedToStart(pb: Report | null, prev: Seen, now: number, durationMs: number): boolean {
  return (
    !!pb &&
    pb.isPlaying &&
    prev.playing &&
    prev.uri === pb.trackUri &&
    expectedProgress(prev, now) <= durationMs - 5000 &&
    pb.progressMs <= now - prev.at + 500 &&
    pb.progressMs < prev.progress - 2000
  );
}

export interface LiveInput {
  state: PartyState;
  pb: Report | null;
  prev: Seen;
  now: number;
  /** The song queued in Spotify ahead of time, if any. */
  prefetchedKey: string | null;
  /** The song during which the next one was already queued (queue at most once per song). */
  queuedDuring: string | null;
  /** The party was ended ("End party" reached its last song): don't move on by itself. */
  stopped: boolean;
  /** The user paused in the app: a song paused close to its end hasn't ended. */
  paused?: boolean;
  /** Right after starting a song, a check still under way may report the old one: no end before this. */
  ignoreEndUntil: number;
  /** Setting: queue the next song in Spotify ahead of time. */
  prefetchNext: boolean;
  /** The song for which a timer to stop at the end is already set. */
  endTimerKey: string | null;
}

export type LiveStep =
  /**
   * Nothing to do now, apart from the other fields: queue: queue this song in Spotify. stopInMs:
   * the last song ends then (stop there). switchInMs: start the next song then, because Spotify
   * would go on to something else. checkInMs: check again then (the song is about to end).
   */
  | {
      kind: 'watch';
      queue: PartyItem | null;
      stopInMs: number | null;
      switchInMs?: number | null;
      checkInMs?: number | null;
    }
  /** Spotify went on to the song the app queued: make it the current song. */
  | { kind: 'follow'; key: string }
  /** Spotify went on to the queued song, but the party should have ended with the one before. */
  | { kind: 'endNow' }
  /** The current song is over: start the next one. leftovers: Spotify played something unexpected. */
  | { kind: 'advance'; leftovers: boolean };

export interface LiveDecision {
  /** Listening time to add to the current song. */
  playedMs: number;
  step: LiveStep;
}

export function followLive(i: LiveInput): LiveDecision | null {
  const { state, pb, prev, now } = i;
  const cur = P.currentItem(state);
  if (!cur) return null;
  // Nothing may start by itself. (An answer from just before the pause can still say "playing".)
  const holding = i.stopped || !!i.paused;
  const onCurrent = !!pb && pb.trackUri === cur.track.uri;
  const playing = onCurrent && pb!.isPlaying;

  // Listening time for the current song. A jump bigger than the time passed is a seek, not listening.
  let playedMs = 0;
  if (playing && prev.uri === cur.track.uri && prev.playing) {
    const delta = pb!.progressMs - prev.progress;
    if (delta > 0 && delta <= now - prev.at + 2000) playedMs = delta;
  }

  const next = P.nextItem(state);
  // Spotify moved on to the song the app queued: follow it.
  if (
    next &&
    pb &&
    pb.trackUri === next.track.uri &&
    i.prefetchedKey === next.key &&
    (!onCurrent || startedOver(pb, prev, now, cur.track.durationMs))
  ) {
    return { playedMs, step: P.isLastSong(state) ? { kind: 'endNow' } : { kind: 'follow', key: next.key } };
  }

  // The current song ended: Spotify stopped at its end, started it over, or went on to
  // something else.
  const wasNearEnd =
    !holding && prev.uri === cur.track.uri && expectedProgress(prev, now) > cur.track.durationMs - 5000;
  const stoppedAtEnd = !holding && onCurrent && !pb!.isPlaying && pb!.progressMs > cur.track.durationMs - 3000;
  const ended =
    now > i.ignoreEndUntil &&
    (stoppedAtEnd ||
      (!holding && !!pb && startedOver(pb, prev, now, cur.track.durationMs)) ||
      (wasNearEnd &&
        (!pb || !onCurrent || (!pb.isPlaying && pb.progressMs < 3000) || pb.progressMs < prev.progress - 5000)));
  if (ended) {
    // Spotify went on to a song that isn't the next one: something was left in its queue.
    const leftovers = !!pb && !!pb.trackUri && !onCurrent && pb.trackUri !== next?.track.uri;
    return { playedMs, step: { kind: 'advance', leftovers } };
  }

  // Last song of the party: stop right at its end, before Spotify goes on to anything else
  // (a song left in its queue, or its own autoplay).
  let stopInMs: number | null = null;
  let switchInMs: number | null = null;
  let checkInMs: number | null = null;
  const left = playing ? cur.track.durationMs - pb!.progressMs : Infinity;
  if (P.isLastSong(state) && playing && i.endTimerKey !== cur.key) {
    if (left < POLL_MS + 1500) stopInMs = Math.max(0, left - 300);
  } else if (playing && !holding && next && i.endTimerKey !== cur.key && left < POLL_MS + 1500) {
    // The right song waits in Spotify's queue: Spotify goes on by itself; only check right after
    // the end, so a wrong song (if any) is replaced at once. Otherwise start the next song ourselves.
    if (i.prefetchedKey === next.key) checkInMs = Math.max(0, left) + CHECK_AFTER_END_MS;
    else switchInMs = Math.max(0, left - SWITCH_EARLY_MS);
  }

  // Queue the next song in Spotify early in the current one (once per song), so Spotify goes on
  // by itself even if this app is in the background or loses its connection.
  const queue =
    playing &&
    !holding &&
    next &&
    !P.isLastSong(state) &&
    i.prefetchNext &&
    i.queuedDuring !== cur.key &&
    (pb!.progressMs > QUEUE_AFTER_MS || cur.track.durationMs - pb!.progressMs < PREFETCH_MS)
      ? next
      : null;

  return {
    playedMs,
    step:
      switchInMs !== null || checkInMs !== null
        ? { kind: 'watch', queue, stopInMs, switchInMs, checkInMs }
        : { kind: 'watch', queue, stopInMs },
  };
}

export interface PreviewInput {
  /** The plan's songs, in order. */
  items: PartyItem[];
  /** The song being listened to. */
  key: string;
  /** The next song, once queued in Spotify ('none': queueing failed, don't retry). */
  queued: string | null;
  /** When listening to this song started. */
  startedAt: number;
  pb: Report;
  prev: Seen;
  now: number;
  prefetchNext: boolean;
}

export type PreviewStep =
  /** The song is no longer in the plan. */
  | { kind: 'lost' }
  /** Spotify went on to the queued next song: listen along. */
  | { kind: 'followQueued'; key: string }
  /** The song ended and Spotify played something else: play the right song (null: plan is over). */
  | { kind: 'replace'; key: string | null }
  /** Queue the next song in Spotify. */
  | { kind: 'queue'; item: PartyItem }
  /** Spotify stopped at the end of the song: play the next one. */
  | { kind: 'playNext'; key: string }
  | { kind: 'none' };

/** Moves down a plan while listening to it: queues the next song, follows when Spotify gets there. */
export function followPreview(i: PreviewInput): PreviewStep {
  const { items, pb, prev, now } = i;
  const idx = items.findIndex((x) => x.key === i.key);
  if (idx < 0) return { kind: 'lost' };
  const cur = items[idx];
  const next = items[idx + 1] ?? null;
  if (
    next &&
    pb.trackUri === next.track.uri &&
    i.queued === next.key &&
    (next.track.uri !== cur.track.uri || startedOver(pb, prev, now, cur.track.durationMs))
  )
    return { kind: 'followQueued', key: next.key };
  if (now - i.startedAt < 2500) return { kind: 'none' }; // just started: Spotify may not report it yet
  const onCur = pb.trackUri === cur.track.uri;
  if (
    startedOver(pb, prev, now, cur.track.durationMs) ||
    (!onCur && prev.uri === cur.track.uri && expectedProgress(prev, now) > cur.track.durationMs - 5000)
  )
    return { kind: 'replace', key: next?.key ?? null };
  if (onCur && pb.isPlaying && next && !i.queued && i.prefetchNext) return { kind: 'queue', item: next };
  if (onCur && !pb.isPlaying && pb.progressMs > cur.track.durationMs - 3000 && next)
    return { kind: 'playNext', key: next.key };
  return { kind: 'none' };
}
