import { useEffect, useRef, useState } from 'react';
import { noDevice } from '../lib/errors';
import { useParty } from '../state/party';

/**
 * The message when a song started on this screen doesn't play. then: what to do on this screen
 * once Spotify is open, such as "tap ▶ again". Errors of the party from before are left alone.
 * Call `tried` with each song started here. The message goes when the song plays after all, and
 * when the screen closes.
 */
export function usePlayError(then: string) {
  const party = useParty();
  const [uri, setUri] = useState<string | null>(null);
  const last = useRef<Promise<unknown> | null>(null);
  const pb = party.playback;
  const now = useRef({ uri, party });
  useEffect(() => {
    now.current = { uri, party };
  });
  // Started again in Spotify itself. Only a new report counts: the last one may be from before the error.
  useEffect(() => {
    const { uri: mine, party: p } = now.current;
    if (mine && p.error && pb?.isPlaying && pb.trackUri === mine) p.clearError();
  }, [pb]);
  useEffect(
    () => () => {
      if (!last.current) return;
      const { clearError } = now.current.party;
      clearError();
      void last.current.then(clearError);
    },
    [],
  );
  return {
    /** The song started last. */
    uri,
    error: uri === null ? null : party.error === noDevice() ? noDevice(then) : party.error,
    clear: () => {
      if (uri !== null) party.clearError();
    },
    tried: (song: string, start: Promise<unknown>) => {
      last.current = start;
      setUri(song);
    },
  };
}
