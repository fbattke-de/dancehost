import { AppState, Platform, type NativeEventSubscription } from 'react-native';
import { AppRemote } from '../../modules/spotify-app-remote';
import { NATIVE_REDIRECT_URI } from './config';
import { SpotifyClient, type PlaybackState } from './spotify';
import { withSpotifyDevice } from './wakeSpotify';

/**
 * How the app controls playback.
 * - Android app: directly through the Spotify app on the phone (Spotify's App Remote SDK). This
 *   needs no internet for play/queue/skip and reacts instantly. If that connection can't be made,
 *   it falls back to the online connection (Spotify Web API) and tells the app via onModeChange.
 * - iOS app: the same through Spotify's iOS SDK. iOS only keeps that connection while this app is
 *   in front, so it reconnects whenever the app comes back. It connects with the login's access
 *   token; only the "Connect to Spotify app" button may open Spotify to ask it for a token.
 * - Web (also the iPhone web app): always the online connection.
 */
export type PlayerMode = 'direct' | 'online';

const RETRY_DIRECT_MS = 30_000;
/** After the link hung and the app went online: try to get the link back this often. */
const RETRY_AFTER_HANG_MS = 10_000;
/** The Spotify app must answer a command or a state request this fast, or the link counts as broken. */
const DIRECT_ANSWER_MS = 5_000;
/** Connecting may show Spotify's consent screen the first time, so it gets longer. */
const DIRECT_CONNECT_MS = 20_000;
/** Connecting again after the link hung (no consent screen then): quicker, the party is waiting. */
const RECONNECT_MS = 8_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The Spotify app didn't answer in time: the direct link hangs. */
export class DirectTimeout extends Error {}

/**
 * A direct call that never answers would block the app for good (no position, no next song,
 * nothing in the background), so every call gets a time limit.
 */
function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new DirectTimeout(`The Spotify app didn't answer (${what}).`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export class Player {
  mode: PlayerMode;
  /** Why the direct connection isn't used (null while it works). */
  directError: string | null = null;
  private lastAttempt = 0;
  private connecting: Promise<boolean> | null = null;
  private appState: NativeEventSubscription | null = null;
  /** The link hung and the app went online for now: keep trying to get it back. */
  private hung = false;
  /** Counts the songs started, so that waiting to seek ends when another one is. */
  private starts = 0;

  constructor(
    private client: SpotifyClient,
    private clientId: string,
    private onModeChange: (mode: PlayerMode, error: string | null) => void,
  ) {
    this.mode = Player.directAvailable() ? 'direct' : 'online';
    if (Platform.OS === 'ios' && AppRemote) {
      // iOS drops the connection in the background: reconnect as soon as the app is back.
      this.appState = AppState.addEventListener('change', (s) => {
        if (s === 'active' && !AppRemote?.isConnected()) void this.ensureDirect(true, false);
      });
    }
  }

  static directAvailable(): boolean {
    return (Platform.OS === 'android' || Platform.OS === 'ios') && !!AppRemote && AppRemote.isSpotifyInstalled();
  }

  private setMode(mode: PlayerMode, error: string | null) {
    if (mode === this.mode && error === this.directError) return;
    this.mode = mode;
    this.directError = error;
    this.onModeChange(mode, error);
  }

  /**
   * Connects to the Spotify app if needed. Retries at most every 30 s unless forced (every 10 s
   * after the link hung). After a hang the new attempt runs in the background, so the app goes
   * on working online meanwhile instead of waiting for it.
   * iOS: `mayOpenSpotify` lets it open the Spotify app for a token if the login's token isn't
   * accepted (only for the user's own tap: switching apps on its own would be confusing).
   */
  async ensureDirect(force = false, mayOpenSpotify = force, limitMs = DIRECT_CONNECT_MS): Promise<boolean> {
    if (!AppRemote || !Player.directAvailable()) return false;
    if (AppRemote.isConnected()) {
      // Also when an attempt that had run out of time (or one in the background) made it after all.
      this.hung = false;
      this.setMode('direct', null);
      return true;
    }
    const wait = this.hung ? RETRY_AFTER_HANG_MS : RETRY_DIRECT_MS;
    if (!force && Date.now() - this.lastAttempt < wait) return false;
    const background = this.hung && !force;
    if (!this.connecting) {
      this.lastAttempt = Date.now();
      const remote = AppRemote;
      this.connecting = within(
        this.prepareIos().then(() =>
          remote.connect(this.clientId, NATIVE_REDIRECT_URI, Platform.OS === 'ios' ? mayOpenSpotify : true),
        ),
        // Opening the Spotify app for a token (iOS, user's tap) may take the user a while.
        Platform.OS === 'ios' && mayOpenSpotify ? 120_000 : limitMs,
        'connect',
      )
        .then(() => {
          this.hung = false;
          this.setMode('direct', null);
          return true;
        })
        .catch((e: unknown) => {
          if (e instanceof DirectTimeout) AppRemote?.disconnect();
          this.setMode('online', e instanceof Error ? e.message : String(e));
          return false;
        })
        .finally(() => {
          this.connecting = null;
        });
    }
    return background ? false : this.connecting;
  }

  /** iOS connects with the login's access token (it includes the app-remote-control scope). */
  private async prepareIos(): Promise<void> {
    if (Platform.OS !== 'ios' || !AppRemote?.setAccessToken) return;
    const token = await this.client.accessToken().catch(() => null);
    if (token) AppRemote.setAccessToken(token);
  }

  /**
   * The Spotify app didn't answer: drop the link and connect again at once. True when the link
   * is back (the caller may send its request again); false when that failed too: then the app
   * works online and keeps trying to get the link back every 10 s.
   */
  private async reconnect(e: unknown): Promise<boolean> {
    AppRemote?.disconnect();
    if (await this.ensureDirect(true, false, RECONNECT_MS)) return true;
    this.hung = true;
    this.lastAttempt = Date.now();
    this.setMode('online', e instanceof Error ? e.message : String(e));
    return false;
  }

  /** Runs a direct call; when it gets no answer, reconnects and (if allowed) tries it once more. */
  private async direct<T>(call: () => Promise<T>, what: string, again: boolean): Promise<T> {
    try {
      return await within(call(), DIRECT_ANSWER_MS, what);
    } catch (e) {
      if (!(e instanceof DirectTimeout)) throw e;
      const back = await this.reconnect(e);
      // Not sent again: a command that must not happen twice (it may have arrived after all).
      if (!back || !again) throw e;
      try {
        return await within(call(), DIRECT_ANSWER_MS, what);
      } catch (e2) {
        if (e2 instanceof DirectTimeout) {
          AppRemote?.disconnect();
          this.hung = true;
          this.lastAttempt = Date.now();
          this.setMode('online', e2.message);
        }
        throw e2;
      }
    }
  }

  /**
   * Runs a command directly when possible, otherwise (or when it fails) online. repeatOnline:
   * after a direct command that got no answer, send it online too; false for commands that must
   * not happen twice (queueing a song), since the unanswered one may still have arrived.
   */
  private async run(
    direct: () => Promise<unknown>,
    online: () => Promise<void>,
    what: string,
    repeatOnline = true,
  ): Promise<void> {
    if (await this.ensureDirect()) {
      try {
        await this.direct(direct, what, repeatOnline);
        return;
      } catch (e) {
        if (e instanceof DirectTimeout) {
          // Still no answer after connecting again: send it online, unless it must not happen twice.
          if (!repeatOnline) throw e;
        } else {
          if (AppRemote?.isConnected()) throw e; // Spotify refused it: same result online.
          this.setMode('online', e instanceof Error ? e.message : String(e));
        }
      }
    }
    await online();
  }

  async playback(): Promise<PlaybackState | null> {
    if (AppRemote && (await this.ensureDirect())) {
      try {
        const s = await this.direct(() => AppRemote!.getPlayerState(), 'player state', true);
        if (!s.trackUri) return null;
        return {
          isPlaying: !s.isPaused,
          progressMs: s.positionMs,
          trackUri: s.trackUri,
          durationMs: s.durationMs ?? 0,
          device: { id: 'this-phone', name: 'This phone', type: 'Smartphone', isActive: true },
        };
      } catch (e) {
        if (e instanceof DirectTimeout) {
          // Still no answer after connecting again: ask online this time.
        } else if (AppRemote.isConnected()) throw e;
        else this.setMode('online', e instanceof Error ? e.message : String(e));
      }
    }
    return this.client.playback();
  }

  /** Online commands need a device; direct ones don't. */
  private online(
    deviceId: string | null,
    fn: (d?: string) => Promise<void>,
    onDevice: (id: string) => void,
    recently: boolean,
  ) {
    return withSpotifyDevice(this.client, deviceId, fn, onDevice, recently);
  }

  /** True once Spotify reports the song at that position (only checked when one is given). */
  async play(
    uri: string,
    deviceId: string | null,
    onDevice: (id: string) => void,
    recently: boolean,
    positionMs?: number,
  ): Promise<boolean> {
    const start = ++this.starts;
    await this.run(
      () => AppRemote!.play(uri),
      () => this.online(deviceId, (d) => this.client.play(uri, d, positionMs), onDevice, recently),
      'play',
    );
    return positionMs === undefined || this.seekWhenLoaded(uri, positionMs, deviceId, start);
  }

  /** The song just started by a skip: go on at this position. */
  moveTo(uri: string, positionMs: number, deviceId: string | null): Promise<boolean> {
    return this.seekWhenLoaded(uri, positionMs, deviceId, ++this.starts);
  }

  /**
   * Starting a song somewhere in the middle: Spotify ignores a seek sent before the new song has
   * loaded, so wait until it reports the song, then seek if it isn't there yet. True once it is there.
   */
  private async seekWhenLoaded(
    uri: string,
    positionMs: number,
    deviceId: string | null,
    start: number,
  ): Promise<boolean> {
    const startedAt = Date.now();
    for (let i = 0; i < 12; i++) {
      await sleep(i === 0 ? 300 : 400);
      const pb = await this.playback().catch(() => null);
      // Started again meanwhile, maybe the same song from the beginning.
      if (start !== this.starts) return false;
      if (pb?.trackUri !== uri) continue;
      // Further on than it can be: the same song from before this start.
      if (pb.progressMs > positionMs + (Date.now() - startedAt) + 3000) continue;
      if (pb.progressMs >= positionMs - 3000) return true;
      await this.seek(positionMs, deviceId).catch(() => undefined);
      await sleep(500);
      const again = await this.playback().catch(() => null);
      if (start !== this.starts) return false;
      if (again?.trackUri === uri && again.progressMs >= positionMs - 3000) return true;
    }
    return false;
  }

  resume(deviceId: string | null, onDevice: (id: string) => void, recently: boolean) {
    return this.run(
      () => AppRemote!.resume(),
      () => this.online(deviceId, (d) => this.client.resume(d), onDevice, recently),
      'resume',
    );
  }

  /** Goes on to the first song in Spotify's queue, which takes it out of the queue. */
  next(deviceId: string | null) {
    return this.run(
      () => AppRemote!.skipNext(),
      () => this.client.next(deviceId ?? undefined),
      'skip',
      false,
    );
  }

  seek(positionMs: number, deviceId: string | null) {
    return this.run(
      () => AppRemote!.seekTo(positionMs),
      () => this.client.seek(positionMs, deviceId ?? undefined),
      'seek',
    );
  }

  /** A jump by the user: also ends waiting to seek after a start. */
  jump(positionMs: number, deviceId: string | null) {
    this.starts++;
    return this.seek(positionMs, deviceId);
  }

  pause() {
    return this.run(
      () => AppRemote!.pause(),
      () => this.client.pause(),
      'pause',
    );
  }

  queue(uri: string, deviceId: string | null) {
    return this.run(
      () => AppRemote!.queue(uri),
      () => this.client.queue(uri, deviceId ?? undefined),
      'queue',
      false,
    );
  }

  /** The latest call of quietly; only that one brings the sound back. */
  private quiet = 0;

  /**
   * Turns the phone's sound off for a moment, inside `quietly`. Only when the app controls Spotify on
   * this phone directly, and only on Android: iOS and browsers don't let an app do that. False when
   * the sound stays on. The phone brings it back by itself if this app doesn't.
   */
  mute(): boolean {
    if (this.mode !== 'direct') return false;
    try {
      return AppRemote?.mute?.() === true;
    } catch {
      return false;
    }
  }

  unmute() {
    try {
      AppRemote?.unmute?.();
    } catch {
      // It comes back by itself.
    }
  }

  /** Runs something that may mute, and brings the sound back whatever happens. */
  async quietly<T>(fn: () => Promise<T>): Promise<T> {
    const me = ++this.quiet;
    try {
      return await fn();
    } finally {
      if (me === this.quiet) this.unmute();
    }
  }

  disconnect() {
    this.unmute();
    this.appState?.remove();
    this.appState = null;
    AppRemote?.disconnect();
  }
}
