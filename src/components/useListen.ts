import { useEffect, useRef } from 'react';
import type { Track } from '../engine/types';
import { useParty } from '../state/party';
import { usePlayError } from './usePlayError';

/** So long after a song was started, the last check may not show it yet. */
const STARTING_MS = 6_000;
const LOOK_AGAIN_MS = 1_000;

/** ▶ starts a song from 25 %, ⏸ pauses it. Leaving the screen pauses what was started here. */
export function useListen() {
  const party = useParty();
  const { error, clear, tried } = usePlayError('tap ▶ again');
  const pb = party.playback;
  const started = useRef<{ uri: string; at: number; done: Promise<boolean> } | null>(null);
  const playing = pb?.isPlaying ? (pb.trackUri ?? null) : null;
  const now = useRef({ playing, party });
  useEffect(() => {
    now.current = { playing, party };
  });
  useEffect(
    () => () => {
      const s = started.current;
      if (!s) return;
      const pause = () => now.current.party.pause();
      if (Date.now() - s.at < STARTING_MS) void s.done.then(() => (now.current.party.error ? undefined : pause()));
      else if (s.uri === now.current.playing) void pause();
    },
    [],
  );
  return {
    playing,
    /** Why the song doesn't play. */
    error,
    clearError: clear,
    /** Pauses the song if it was started here at this time or later and still plays. */
    stopSince: async (time: number) => {
      const s = started.current;
      if (!s || s.at < time) return;
      started.current = null;
      let starting = true;
      void s.done.then(() => (starting = false));
      // Spotify may not play it yet when it was only just started. Another song started here ends this.
      while (!started.current && !(await now.current.party.pauseSong(s.uri))) {
        if (!starting && Date.now() - s.at >= STARTING_MS) return;
        await new Promise((r) => setTimeout(r, LOOK_AGAIN_MS));
      }
    },
    toggle: ({ track }: { track: Track }) => {
      if (playing === track.uri) {
        started.current = null;
        return void party.pause();
      }
      const done = party.playTrackAt(track.uri, Math.round(track.durationMs * 0.25));
      started.current = { uri: track.uri, at: Date.now(), done };
      tried(track.uri, done);
    },
  };
}
export type Listen = ReturnType<typeof useListen>;
