import { useEffect, useState } from 'react';
import { isSpotifyMade, isSpotifyMadeId, playlistIdIn, SpotifyError, type PlaylistInfo } from '../lib/spotify';
import { useAuth } from '../state/auth';

const SPOTIFY_MADE =
  "This playlist was made by Spotify itself. Spotify doesn't let apps read the songs of those, so it can't be used here.";
const NOT_FOUND =
  "Spotify doesn't show this playlist to the app. It may be private, deleted or made by Spotify itself.";
const SHORT_LINK =
  "Short links can't be used here. Open the link in Spotify, then copy the playlist's own link: Share › Copy link to playlist.";

/** Looks up the playlist when a playlist link from Spotify was typed or pasted. isLink: it was one. */
export function usePlaylistLink(text: string, enabled: boolean) {
  const { client } = useAuth();
  const id = enabled ? playlistIdIn(text) : null;
  const short = enabled && /^(https?:\/\/)?(spotify\.link|spotify\.app\.link|spoti\.fi)\/\S+$/i.test(text.trim());
  const [found, setFound] = useState<{ id: string; playlist?: PlaylistInfo; error?: string } | null>(null);
  useEffect(() => {
    if (!id) return;
    if (isSpotifyMadeId(id)) return setFound({ id, error: SPOTIFY_MADE });
    let cancelled = false;
    client.playlist(id).then(
      (playlist) => {
        if (!cancelled) setFound(isSpotifyMade(playlist) ? { id, error: SPOTIFY_MADE } : { id, playlist });
      },
      (e) => {
        const refused = e instanceof SpotifyError && [400, 403, 404].includes(e.status);
        if (!cancelled) setFound({ id, error: refused ? NOT_FOUND : e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, client]);
  const current = id && found?.id === id ? found : null;
  return {
    isLink: !!id || short,
    loading: !!id && !current,
    playlists: current?.playlist ? [current.playlist] : [],
    error: short ? SHORT_LINK : (current?.error ?? null),
  };
}
