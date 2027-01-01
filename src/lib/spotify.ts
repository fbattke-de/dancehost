import type { PlaylistRow } from '../engine/newSongs';
import type { Track } from '../engine/types';
import { SPOTIFY_API } from './config';

export interface PlaylistInfo {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string;
  imageUrl?: string;
  trackCount: number;
  collaborative?: boolean;
  /** Spotify's id for this state of the playlist: another one after every change. Only from myPlaylists. */
  snapshotId?: string;
}

/** What was chosen last in Find new songs. The source may be somebody else's, so all of it is kept. */
export interface LastChosen {
  source: PlaylistInfo | null;
  targetId: string | null;
  /** Songs start at the beginning instead of 25 % in. Missing: never changed. */
  fromStart?: boolean;
}

export interface Device {
  id: string;
  name: string;
  type: string;
  isActive: boolean;
}

export interface PlaybackState {
  isPlaying: boolean;
  progressMs: number;
  trackUri: string | null;
  durationMs: number;
  device: Device | null;
}

export class SpotifyError extends Error {
  constructor(
    message: string,
    public status: number,
    public reason?: string,
  ) {
    super(message);
  }
}

type Json = any;

export function mapTrack(t: Json): Track | null {
  if (!t || t.type !== 'track' || !t.uri || t.is_local) return null;
  return {
    uri: t.uri,
    // With market=from_token Spotify may swap in another version of the song that plays in the
    // user's country (relinking): play that one, but keep the playlist's id for stored tempos.
    id: t.linked_from?.id ?? t.id,
    name: t.name,
    artists: (t.artists ?? []).map((a: Json) => a.name),
    durationMs: t.duration_ms ?? 0,
    isrc: t.external_ids?.isrc,
    album: t.album?.name,
    imageUrl: t.album?.images?.at(-1)?.url ?? t.album?.images?.[0]?.url,
  };
}

/**
 * A song Spotify reports as not playable in the user's country (shown greyed out in the Spotify
 * app). Only known when the request asked with market=from_token.
 */
export function isUnplayable(t: Json): boolean {
  return t?.is_playable === false;
}

function mapPlaylist(p: Json): PlaylistInfo {
  return {
    id: p.id,
    name: p.name,
    ownerId: p.owner?.id ?? '',
    ownerName: p.owner?.display_name ?? p.owner?.id ?? '',
    imageUrl: p.images?.at(-1)?.url ?? p.images?.[0]?.url,
    trackCount: p.items?.total ?? p.tracks?.total ?? 0,
    collaborative: !!p.collaborative,
  };
}

/** A file from the user's own computer in a playlist: Spotify only knows its title and artist. */
function mapLocalFile(t: Json): Track | null {
  if (!t?.is_local || !t.uri || !t.name) return null;
  const artists = (t.artists ?? []).map((a: Json) => a?.name).filter(Boolean);
  return { uri: t.uri, id: t.uri, name: t.name, artists, durationMs: t.duration_ms ?? 0 };
}

/**
 * The id in a playlist link (open.spotify.com/playlist/…, also with a language in front and ?si=…
 * behind) or URI (spotify:playlist:…); null for any other text.
 */
export function playlistIdIn(text: string): string | null {
  const t = text.trim();
  const m =
    /^spotify:(?:user:[^:]+:)?playlist:([A-Za-z0-9]{10,40})$/.exec(t) ??
    /^(?:https?:\/\/)?(?:open|play)\.spotify\.com\/(?:[^?#]*\/)?playlist\/([A-Za-z0-9]{10,40})(?:[/?#]|$)/i.exec(t);
  return m ? m[1] : null;
}

/** Spotify gives the playlists it makes ids that start like this. */
export const isSpotifyMadeId = (id: string) => id.startsWith('37i9dQ');

/** Playlists made by Spotify itself: the Web API doesn't give out their songs (404). */
export function isSpotifyMade(p: Pick<PlaylistInfo, 'ownerId'>): boolean {
  return p.ownerId === 'spotify';
}

function mapDevice(d: Json): Device {
  return { id: d.id, name: d.name, type: d.type, isActive: !!d.is_active };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A request without an answer after this long counts as a network error. */
const REQUEST_TIMEOUT_MS = 15_000;
/** Spotify asks for a pause ("too many requests"): up to this long the request just waits. */
const SHORT_WAIT_S = 10;
/** The longest time nothing is sent after such an answer; then the app asks again. */
const LONGEST_WAIT_S = 600;

/** A new playlist exists, but not all songs were added. Saving again can go on with it. */
export class PlaylistIncomplete extends Error {
  constructor(
    message: string,
    public playlist: { id: string; url?: string },
  ) {
    super(message);
  }
}

/** Songs taken out of a playlist: its rows before (song ids), and which of them were removed. */
export interface RemovedCopies {
  playlistId: string;
  ids: (string | undefined)[];
  removed: number[];
}

const itemsPath = (playlistId: string) => `/playlists/${encodeURIComponent(playlistId)}/items`;
const uri = (id: string) => `spotify:track:${id}`;

/** The songs that are not in the playlist now more often than before. */
function notArrived(ids: string[], had: Record<string, number>, now: (string | undefined)[]): string[] {
  const count = new Map<string | undefined, number>();
  for (const id of now) count.set(id, (count.get(id) ?? 0) + 1);
  return ids.filter((id) => (count.get(id) ?? 0) <= (had[id] ?? 0));
}

/** The removed rows that are not in the playlist now, in order. */
function missingRows(before: (string | undefined)[], removed: number[], now: (string | undefined)[]): number[] {
  const count = (list: (string | undefined)[], id: string | undefined) => list.filter((x) => x === id).length;
  return removed.filter((i) => {
    // Of several rows with one song, the first ones are taken as already back.
    const later = removed.filter((j) => j >= i && before[j] === before[i]).length;
    return later <= count(before, before[i]) - count(now, before[i]);
  });
}

/** Where row i of the playlist before goes in it now. */
function placeOf(before: (string | undefined)[], i: number, now: (string | undefined)[]): number {
  // The usual case: up to here nothing changed.
  if (now.length >= i && before.slice(0, i).every((id, j) => id === now[j])) return i;
  for (let j = i - 1; j >= 0; j--) {
    const at = before[j] ? now.lastIndexOf(before[j]) : -1;
    if (at >= 0) return at + 1;
  }
  return 0;
}

export class SpotifyClient {
  /** Until when Spotify wants no requests (ms), for playback control and for everything else. */
  private waitUntil = { player: 0, other: 0 };

  constructor(
    private getAccessToken: () => Promise<string>,
    private onUnauthorized: () => Promise<string | null>,
  ) {}

  /** The current access token (the iOS direct connection to the Spotify app needs it). */
  accessToken(): Promise<string> {
    return this.getAccessToken();
  }

  async request(path: string, init: RequestInit = {}, attempt = 0): Promise<Json> {
    const group = path.startsWith('/me/player') ? 'player' : 'other';
    const waitMs = this.waitUntil[group] - Date.now();
    if (waitMs > 0) throw tooManyRequests(waitMs);
    const token = await this.getAccessToken();
    const url = path.startsWith('http') ? path : SPOTIFY_API + path;
    // POST requests (queue a song, skip, create a playlist, add songs) are not repeated after a
    // network error or a Spotify outage: the first attempt may have arrived, and repeating it
    // would queue, skip or add twice. GET and PUT give the same result when repeated.
    const repeatable = (init.method ?? 'GET') !== 'POST';
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
    let res: Response;
    let text = '';
    try {
      res = await fetch(url, {
        ...init,
        signal: abort.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers ?? {}),
        },
      });
      // Read here, so the time limit covers the whole answer.
      if (res.status !== 204) text = await res.text();
    } catch {
      // Network hiccup (no connection, no answer in time): try again twice, after 1 and 2 seconds.
      if (repeatable && attempt < 2) {
        await sleep(1000 * (attempt + 1));
        return this.request(path, init, attempt + 1);
      }
      throw new SpotifyError('No connection to Spotify. Check the internet connection.', 0, 'NETWORK');
    } finally {
      clearTimeout(timer);
    }
    if (res.status >= 500 && repeatable && attempt < 2) {
      await sleep(1000 * (attempt + 1));
      return this.request(path, init, attempt + 1);
    }
    if (res.status === 401 && attempt === 0) {
      const fresh = await this.onUnauthorized();
      if (fresh) return this.request(path, init, attempt + 1);
    }
    if (res.status === 429) {
      const wait = Math.max(1, Number(res.headers.get('Retry-After') ?? '1') || 1);
      if (wait <= SHORT_WAIT_S && attempt < 3) {
        await sleep(wait * 1000);
        return this.request(path, init, attempt + 1);
      }
      // A long pause: asking again before it is over would make it longer.
      const ms = Math.min(LONGEST_WAIT_S, wait) * 1000;
      this.waitUntil[group] = Date.now() + ms;
      throw tooManyRequests(ms);
    }
    if (res.status === 204) return null;
    const json = text ? safeParse(text) : null;
    if (!res.ok) {
      // Spotify sometimes answers with plain text, e.g. for users who aren't registered with the app.
      const plain = !json && text && text.length < 300 ? text.trim() : '';
      const msg =
        json?.error?.message ??
        (plain ? `Spotify: ${plain} (${res.status})` : `Spotify request failed (${res.status})`);
      throw new SpotifyError(msg, res.status, json?.error?.reason);
    }
    return json;
  }

  async me(): Promise<{ id: string; name: string }> {
    const j = await this.request('/me');
    return { id: j.id, name: j.display_name ?? j.id };
  }

  async myPlaylists(): Promise<PlaylistInfo[]> {
    const out: PlaylistInfo[] = [];
    let next: string | null = '/me/playlists?limit=50';
    while (next) {
      const page: Json = await this.request(next);
      for (const p of page.items ?? []) if (p) out.push({ ...mapPlaylist(p), snapshotId: p.snapshot_id });
      next = page.next;
    }
    return out;
  }

  /**
   * Songs of a playlist that play in the user's country. Greyed-out songs (not in Spotify's
   * catalogue there) are left out, so they are never picked or played. Works for the user's own
   * playlists and other people's that the user can open, but not for playlists made by Spotify.
   * beforePage: called before each request; the request waits for it.
   */
  async playlistTracks(playlistId: string, beforePage?: () => Promise<void>): Promise<Track[]> {
    return (await this.playlistRows(playlistId, beforePage)).flatMap((r) => (r.playable ? [r.track] : []));
  }

  /** All songs of a playlist, also greyed-out ones and local files (playable: false). */
  async playlistRows(playlistId: string, beforePage?: () => Promise<void>): Promise<PlaylistRow[]> {
    const out: PlaylistRow[] = [];
    let next: string | null = `/playlists/${encodeURIComponent(playlistId)}/items?limit=50&market=from_token`;
    while (next) {
      await beforePage?.();
      const page: Json = await this.request(next);
      for (const el of page.items ?? []) {
        const raw = el?.item ?? el?.track;
        const known = mapTrack(raw);
        const track = known ?? mapLocalFile(raw);
        if (track)
          out.push({
            track: el?.added_at ? { ...track, addedAt: el.added_at } : track,
            playable: !!known && !isUnplayable(raw),
          });
      }
      next = page.next;
    }
    return out;
  }

  /** Name, owner and size of a playlist, for example from a pasted link. */
  async playlist(playlistId: string): Promise<PlaylistInfo> {
    return mapPlaylist(await this.request(`/playlists/${encodeURIComponent(playlistId)}`));
  }

  /**
   * Adds songs to the end of a playlist. had: how often each was in it before the first attempt;
   * now: the ids in it now. Songs that arrived with an earlier attempt are not added again.
   */
  async addSongs(playlistId: string, ids: string[], had: Record<string, number>, now: string[]): Promise<void> {
    let todo = notArrived(ids, had, now);
    for (let attempt = 1; todo.length; attempt++) {
      try {
        for (let i = 0; i < todo.length; i += 100)
          await this.request(itemsPath(playlistId), {
            method: 'POST',
            body: JSON.stringify({ uris: todo.slice(i, i + 100).map(uri) }),
          });
        return;
      } catch (e) {
        // Refused: asking again gives the same answer.
        if (attempt >= 3 || (e instanceof SpotifyError && e.status >= 400 && e.status < 500)) throw e;
        // No answer: the songs may have arrived all the same. Look, then add only what is missing.
        await sleep(1500 * attempt);
        todo = notArrived(ids, had, await this.playlistIds(playlistId));
      }
    }
  }

  /** Takes songs that addSongs added out again; copies that were there before (had) stay. */
  async takeOut(playlistId: string, ids: string[], had: Record<string, number>): Promise<void> {
    const rest = await this.playlistIds(playlistId);
    const missing = new Set(notArrived(ids, had, rest));
    const arrived = ids.filter((id) => !missing.has(id));
    // Ours are the last ones.
    for (const id of arrived) rest.splice(rest.lastIndexOf(id), 1);
    // Spotify removes every copy of a link, so older ones are put back afterwards.
    const removed = rest.flatMap((id, i) => (id && arrived.includes(id) ? [i] : []));
    try {
      for (let i = 0; i < arrived.length; i += 100)
        await this.request(itemsPath(playlistId), {
          method: 'DELETE',
          body: JSON.stringify({ items: arrived.slice(i, i + 100).map((id) => ({ uri: uri(id) })) }),
        });
    } finally {
      if (removed.length) await this.restoreCopies({ playlistId, ids: rest, removed });
    }
  }

  /** When the newest song was added to a playlist (the last one in its list), as an ISO date. */
  async lastAdded(playlistId: string, total: number): Promise<string | null> {
    if (total <= 0) return null;
    const j: Json = await this.request(
      `/playlists/${encodeURIComponent(playlistId)}/items?limit=1&offset=${Math.max(0, total - 1)}`,
    );
    return j?.items?.[0]?.added_at ?? null;
  }

  /**
   * Takes songs out of a playlist. keepId: the copy that stays (once); without it in the playlist
   * nothing is removed. Songs are given by the id they have in the playlist. Returns what
   * restoreCopies needs to put them back.
   */
  async removeCopies(playlistId: string, removeIds: string[], keepId?: string): Promise<RemovedCopies> {
    const path = itemsPath(playlistId);
    // Read now: the playlist may have changed since the check. Every row counts for the position.
    const read = () => this.playlistIds(playlistId);
    const ids = await read();
    const removed = ids.flatMap((id, i) =>
      id && (id === keepId ? i !== ids.indexOf(keepId) : removeIds.includes(id)) ? [i] : [],
    );
    const undo = { playlistId, ids, removed };
    const first = keepId ? ids.indexOf(keepId) : -1;
    if (keepId && first < 0) throw new SpotifyError('This playlist has changed. Check again first.', 0, 'CHANGED');
    const others = removeIds.filter((id) => id !== keepId && ids.includes(id));
    // Spotify removes every copy of a link, so a doubled link is taken out and put back once.
    const doubled = !!keepId && ids.lastIndexOf(keepId) !== first;
    const remove = doubled ? [...others, keepId] : others;
    for (let i = 0; i < remove.length; i += 100)
      await this.request(path, {
        method: 'DELETE',
        body: JSON.stringify({ items: remove.slice(i, i + 100).map((id) => ({ uri: uri(id) })) }),
      });
    if (!doubled) return undo;
    const position = ids.slice(0, first).filter((id) => !id || !remove.includes(id)).length;
    for (let attempt = 1; ; attempt++) {
      try {
        await this.request(path, { method: 'POST', body: JSON.stringify({ uris: [uri(keepId)], position }) });
        return undo;
      } catch (e) {
        // It may have arrived without an answer: look before trying again.
        const there = await read().then(
          (now) => now.includes(keepId),
          () => false,
        );
        if (there) return undo;
        if (attempt >= 3)
          throw new SpotifyError(
            `Both copies were removed, but the song could not be put back. Add it to the playlist again in Spotify. (${e instanceof Error ? e.message : String(e)})`,
            0,
            'NOT_RESTORED',
          );
        await sleep(1000 * attempt);
      }
    }
  }

  /** The ids of all rows of a playlist, as they are in it (undefined: not a song Spotify knows). */
  private async playlistIds(playlistId: string): Promise<(string | undefined)[]> {
    const ids: (string | undefined)[] = [];
    let next: string | null = `${itemsPath(playlistId)}?limit=50`;
    while (next) {
      const page: Json = await this.request(next);
      for (const el of page.items ?? []) {
        const t = el?.item ?? el?.track;
        ids.push(t?.linked_from?.id ?? t?.id);
      }
      next = page.next;
    }
    return ids;
  }

  /**
   * Puts songs that removeCopies took out back in their places. If the playlist was changed since,
   * each goes behind the song it followed. Spotify counts them as added now.
   */
  async restoreCopies({ playlistId, ids, removed }: RemovedCopies): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        // Read each time: an attempt without an answer may have arrived.
        const now = await this.playlistIds(playlistId);
        for (const i of missingRows(ids, removed, now)) {
          const position = placeOf(ids, i, now);
          await this.request(itemsPath(playlistId), {
            method: 'POST',
            body: JSON.stringify({ uris: [uri(ids[i]!)], position }),
          });
          now.splice(position, 0, ids[i]);
        }
        return;
      } catch (e) {
        if (attempt >= 3)
          throw new SpotifyError(
            `Not every song could be put back. Look at the playlist in Spotify. (${e instanceof Error ? e.message : String(e)})`,
            0,
            'NOT_RESTORED',
          );
        await sleep(1000 * attempt);
      }
    }
  }

  async searchTracks(query: string, offset = 0): Promise<Track[]> {
    const q = new URLSearchParams({
      q: query,
      type: 'track',
      limit: '10',
      offset: String(offset),
      market: 'from_token',
    });
    const j = await this.request(`/search?${q}`);
    return ((j?.tracks?.items ?? []) as Json[])
      .filter((t) => !isUnplayable(t))
      .map(mapTrack)
      .filter(Boolean) as Track[];
  }

  /** Public playlists on Spotify, without those made by Spotify itself (their songs can't be read). */
  async searchPlaylists(query: string, offset = 0): Promise<PlaylistInfo[]> {
    const q = new URLSearchParams({ q: query, type: 'playlist', limit: '10', offset: String(offset) });
    const j = await this.request(`/search?${q}`);
    // Spotify leaves empty places in the list for playlists it doesn't show.
    return ((j?.playlists?.items ?? []) as Json[])
      .filter(Boolean)
      .map(mapPlaylist)
      .filter((p) => !isSpotifyMade(p));
  }

  async devices(): Promise<Device[]> {
    const j = await this.request('/me/player/devices');
    return (j?.devices ?? []).map(mapDevice);
  }

  async playback(): Promise<PlaybackState | null> {
    const j = await this.request('/me/player');
    if (!j) return null;
    return {
      isPlaying: !!j.is_playing,
      progressMs: j.progress_ms ?? 0,
      // A relinked track reports the playable copy; linked_from is the one the app asked for.
      trackUri: j.item?.linked_from?.uri ?? j.item?.uri ?? null,
      durationMs: j.item?.duration_ms ?? 0,
      device: j.device ? mapDevice(j.device) : null,
    };
  }

  async play(uri: string, deviceId?: string, positionMs?: number): Promise<void> {
    const q = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
    const body = positionMs ? { uris: [uri], position_ms: positionMs } : { uris: [uri] };
    await this.request(`/me/player/play${q}`, { method: 'PUT', body: JSON.stringify(body) });
  }

  async seek(positionMs: number, deviceId?: string): Promise<void> {
    const q = `?position_ms=${Math.round(positionMs)}${deviceId ? `&device_id=${encodeURIComponent(deviceId)}` : ''}`;
    await this.request(`/me/player/seek${q}`, { method: 'PUT' });
  }

  async resume(deviceId?: string): Promise<void> {
    const q = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
    await this.request(`/me/player/play${q}`, { method: 'PUT' });
  }

  /** Skips to the next song in Spotify's own queue, which takes that song out of it. */
  async next(deviceId?: string): Promise<void> {
    const q = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
    await this.request(`/me/player/next${q}`, { method: 'POST' });
  }

  async pause(): Promise<void> {
    await this.request('/me/player/pause', { method: 'PUT' });
  }

  /** Songs waiting in Spotify's queue (what plays after the current song), as URIs. */
  async upcoming(): Promise<string[]> {
    const j = await this.request('/me/player/queue');
    // As in playback(): a relinked track counts as the one the app asked for.
    return ((j?.queue ?? []) as { uri?: string; linked_from?: { uri?: string } }[])
      .map((t) => t?.linked_from?.uri ?? t?.uri ?? '')
      .filter(Boolean);
  }

  async queue(uri: string, deviceId?: string): Promise<void> {
    const d = deviceId ? `&device_id=${encodeURIComponent(deviceId)}` : '';
    await this.request(`/me/player/queue?uri=${encodeURIComponent(uri)}${d}`, { method: 'POST' });
  }

  async transfer(deviceId: string): Promise<void> {
    await this.request('/me/player', { method: 'PUT', body: JSON.stringify({ device_ids: [deviceId], play: false }) });
  }

  /**
   * Creates a playlist with these songs. unfinished: the playlist an earlier try made (see
   * PlaylistIncomplete); it is filled from the start instead of making another one.
   */
  async createPlaylistWithTracks(
    name: string,
    description: string,
    uris: string[],
    isPublic = false,
    unfinished?: { id: string; url?: string },
  ): Promise<{ id: string; url?: string }> {
    let playlist = unfinished;
    if (!playlist) {
      const p = await this.request('/me/playlists', {
        method: 'POST',
        body: JSON.stringify({ name, description, public: isPublic }),
      });
      playlist = { id: p.id, url: p.external_urls?.spotify };
    }
    try {
      for (let i = 0; i < uris.length; i += 100) {
        await this.request(`/playlists/${playlist.id}/items`, {
          // PUT replaces what an earlier try added.
          method: unfinished && i === 0 ? 'PUT' : 'POST',
          body: JSON.stringify({ uris: uris.slice(i, i + 100) }),
        });
      }
    } catch (e) {
      throw new PlaylistIncomplete(
        `${e instanceof Error ? e.message : String(e)} The playlist was created, but not all songs are in it yet. Save again to complete it.`,
        playlist,
      );
    }
    return playlist;
  }
}

function tooManyRequests(ms: number): SpotifyError {
  const s = Math.ceil(ms / 1000);
  return new SpotifyError(
    `Spotify asks the app to wait ${s > 90 ? `${Math.ceil(s / 60)} minutes` : `${s} seconds`} before the next request.`,
    429,
    'RATE_LIMIT',
  );
}

function safeParse(text: string): Json {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
