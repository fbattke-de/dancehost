import { requireOptionalNativeModule } from 'expo';

export interface RemotePlayerState {
  trackUri: string | null;
  trackName: string | null;
  artist: string | null;
  durationMs: number | null;
  positionMs: number;
  isPaused: boolean;
}

interface Native {
  isSpotifyInstalled(): boolean;
  isConnected(): boolean;
  connect(clientId: string, redirectUri: string, showAuthView: boolean): Promise<void>;
  disconnect(): void;
  play(uri: string): Promise<void>;
  queue(uri: string): Promise<void>;
  skipNext(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seekTo(ms: number): Promise<void>;
  getPlayerState(): Promise<RemotePlayerState>;
  /**
   * Android only: turns the phone's media sound off for at most 4 seconds (longer when called
   * again). False when it stays on. iOS doesn't let apps change the volume.
   */
  mute?(): boolean;
  /** Android only: brings the sound back as it was. */
  unmute?(): void;
  /** iOS only: the bundle ID this app is installed with (sideloading tools change it when signing). */
  getBundleId?(): string;
  /** iOS only: the access token (with app-remote-control) to connect with. */
  setAccessToken?(token: string): void;
  /** iOS only: takes the spotifyparty://callback link Spotify opens after it handed out a token. */
  handleAuthUrl?(url: string): Promise<boolean>;
  /** iOS only: keeps the app running in the background during a party (plays silence, mixed with Spotify). */
  startBackgroundAudio?(): Promise<void>;
  stopBackgroundAudio?(): void;
}

/** Spotify App Remote (Android and iOS apps); null on the web or when the module isn't built in. */
export const AppRemote: Native | null = requireOptionalNativeModule<Native>('SpotifyAppRemote');
