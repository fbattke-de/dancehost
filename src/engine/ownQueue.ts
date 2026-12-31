/**
 * What this app put into Spotify's queue and hasn't seen leave it yet, in order. Spotify's own list
 * needs the internet and can be some seconds behind; this one always works. Spotify has no command
 * to remove a song from its queue: a song only leaves it by playing (or being skipped to).
 */
export interface OwnSong {
  uri: string;
  /** When it was queued. */
  at: number;
  /** Spotify didn't confirm it: it may or may not be there. */
  unsure?: boolean;
}

/** Songs queued longer ago than this are forgotten when the app starts again. */
const KEEP_MS = 12 * 3_600_000;
/** Spotify's list may lag: a song missing there counts as gone only this long after it was queued. */
const LIST_LAG_MS = 30_000;

export class OwnQueue {
  private songs: OwnSong[] = [];
  /** What Spotify was last seen playing. */
  private playing: string | null = null;

  constructor(private onChange: (songs: OwnSong[]) => void = () => undefined) {}

  private set(songs: OwnSong[]) {
    if (songs.length === this.songs.length && songs.every((s, i) => s === this.songs[i])) return;
    this.songs = songs;
    this.onChange(songs);
  }

  get uris(): string[] {
    return this.songs.map((s) => s.uri);
  }
  has(uri: string): boolean {
    return this.songs.some((s) => s.uri === uri);
  }
  isUnsure(uri: string): boolean {
    return this.songs.some((s) => s.uri === uri && s.unsure);
  }

  /** From before the app was closed. Nobody saw what played meanwhile, so nothing in it is certain. */
  restore(saved: OwnSong[], now: number) {
    const recent = saved.filter((s) => s && typeof s.uri === 'string' && now - s.at < KEEP_MS);
    this.set([...recent.map((s) => ({ ...s, unsure: true })), ...this.songs]);
  }

  /** Queued just now. */
  add(uri: string, now: number) {
    this.set([...this.songs, { uri, at: now }]);
  }
  /** Spotify didn't answer whether it queued the song. */
  notConfirmed(uri: string) {
    this.set(this.songs.map((s) => (s.uri === uri ? { ...s, unsure: true } : s)));
  }
  /** The song is there: Spotify lists it. */
  confirm(uri: string) {
    if (this.isUnsure(uri)) this.set(this.songs.map((s) => (s.uri === uri ? { ...s, unsure: false } : s)));
  }
  /** The song isn't there. */
  remove(uri: string) {
    this.set(this.songs.filter((s) => s.uri !== uri));
  }

  /** The app starts this song directly: Spotify's queue stays as it is. */
  startedDirectly(uri: string) {
    this.playing = uri;
  }
  /**
   * Spotify plays this song: it left the queue, and so did everything in front of it.
   * again: it started just now, even if the song before was the same one.
   */
  started(uri: string | null | undefined, again = false) {
    if (!uri || (uri === this.playing && !again)) return;
    this.playing = uri;
    const i = this.songs.findIndex((s) => s.uri === uri);
    if (i >= 0) this.set(this.songs.slice(i + 1));
  }

  /** Spotify's own list: songs that are long missing there have played without the app noticing. */
  compare(listed: string[], now: number) {
    this.set(this.songs.filter((s) => listed.includes(s.uri) || now - s.at < LIST_LAG_MS));
  }
}
