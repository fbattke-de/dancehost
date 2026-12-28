import { AuthRequest, ResponseType } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import {
  NATIVE_REDIRECT_URI,
  SPOTIFY_AUTHORIZE_URL,
  PRESET_CLIENT_ID,
  SPOTIFY_SCOPES,
  SPOTIFY_TOKEN_URL,
} from './config';
import { getJSON, getSecret, KEYS, setJSON, setSecret } from './storage';

/** Empty until one is entered on this device or built in. */
let currentClientId = PRESET_CLIENT_ID ?? '';
let storedClientId = false;

/** True once there is a Client ID to log in with: entered on this device, or built into this package. */
export function hasOwnClientId(): boolean {
  return storedClientId;
}

/** The Spotify app Client ID in use: the one set on this device, or the built-in one; empty if there is none. */
export function clientId(): string {
  return currentClientId;
}

export function isCustomClientId(): boolean {
  return currentClientId !== '' && currentClientId !== PRESET_CLIENT_ID;
}

/** Spotify Client IDs are 32 hexadecimal characters. */
export function isValidClientId(id: string): boolean {
  return /^[0-9a-f]{32}$/i.test(id.trim());
}

/** Uses the Client ID stored on this device, else the one built into this package, else none. */
function applyClientId(stored: string | null): string {
  const own =
    stored && isValidClientId(stored)
      ? stored.trim()
      : PRESET_CLIENT_ID && isValidClientId(PRESET_CLIENT_ID)
        ? PRESET_CLIENT_ID
        : null;
  storedClientId = !!own;
  currentClientId = own ?? '';
  return currentClientId;
}

export async function loadClientId(): Promise<string> {
  return applyClientId(await getJSON<string | null>(KEYS.clientId, null));
}

/** Stores a Client ID on this device; null goes back to the built-in one. */
export async function saveClientId(id: string | null): Promise<void> {
  const v = id?.trim() || null;
  await setJSON(KEYS.clientId, v);
  applyClientId(v);
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms when the access token expires. */
  expiresAt: number;
}

const WEB_VERIFIER_KEY = 'spotifyparty.pkceVerifier';
const discovery = { authorizationEndpoint: SPOTIFY_AUTHORIZE_URL, tokenEndpoint: SPOTIFY_TOKEN_URL };

export function redirectUri(): string {
  if (Platform.OS === 'web') return `${window.location.origin}/callback`;
  return NATIVE_REDIRECT_URI;
}

export async function loadToken(): Promise<TokenSet | null> {
  // Not readable, for example after the app's data was restored on another phone: log in again.
  const raw = await getSecret(KEYS.token).catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as TokenSet;
  } catch {
    return null;
  }
}

export async function saveToken(token: TokenSet | null): Promise<void> {
  await setSecret(KEYS.token, token ? JSON.stringify(token) : null);
}

/**
 * Spotify turned the login down (for example the refresh token was revoked): only then is the
 * user really logged out. Any other failure (no internet, Spotify down) is temporary.
 */
export class LoginRejected extends Error {}

/** Every request to Spotify waits for a token renewal, so one without an answer must not hang. */
const TOKEN_TIMEOUT_MS = 20_000;

async function tokenRequest(params: Record<string, string>): Promise<TokenSet> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TOKEN_TIMEOUT_MS);
  let res: Response;
  let json: any;
  try {
    res = await fetch(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: currentClientId, ...params }).toString(),
      signal: abort.signal,
    });
    json = await res.json().catch(() => ({}));
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const msg = json.error_description || json.error || `Token request failed (${res.status})`;
    // 400/401 with an OAuth error: the token or client is no longer accepted.
    if ((res.status === 400 || res.status === 401) && json.error) throw new LoginRejected(msg);
    throw new Error(msg);
  }
  if (!json.access_token) throw new Error('Spotify sent an incomplete answer to the login.');
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? params.refresh_token,
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
}

/** Gets a new access token. The caller stores it (only if the user is still logged in by then). */
export function refreshToken(token: TokenSet): Promise<TokenSet> {
  return tokenRequest({ grant_type: 'refresh_token', refresh_token: token.refreshToken });
}

async function exchangeCode(code: string, verifier: string): Promise<TokenSet> {
  const token = await tokenRequest({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(),
    code_verifier: verifier,
  });
  await saveToken(token);
  return token;
}

// ---- Web: full-page redirect (popups are unreliable on iPhone Safari) ----

function base64Url(bytes: Uint8Array): string {
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function startWebLogin(): Promise<void> {
  const random = new Uint8Array(48);
  crypto.getRandomValues(random);
  const verifier = base64Url(random);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64Url(new Uint8Array(digest));
  localStorage.setItem(WEB_VERIFIER_KEY, verifier);
  const params = new URLSearchParams({
    client_id: currentClientId,
    response_type: 'code',
    redirect_uri: redirectUri(),
    scope: SPOTIFY_SCOPES.join(' '),
    code_challenge_method: 'S256',
    code_challenge: challenge,
  });
  window.location.assign(`${SPOTIFY_AUTHORIZE_URL}?${params}`);
}

/** Finishes a web login on the /callback page. */
export async function completeWebLogin(search: string): Promise<TokenSet> {
  const params = new URLSearchParams(search);
  const error = params.get('error');
  if (error) throw new Error(error === 'access_denied' ? 'Login was cancelled.' : error);
  const code = params.get('code');
  const verifier = localStorage.getItem(WEB_VERIFIER_KEY);
  if (!code || !verifier) throw new Error('The login link is incomplete. Please try again.');
  localStorage.removeItem(WEB_VERIFIER_KEY);
  return exchangeCode(code, verifier);
}

// ---- Android / iOS: in-app browser with the spotifyparty:// redirect ----

async function nativeLogin(): Promise<TokenSet | null> {
  const request = new AuthRequest({
    clientId: currentClientId,
    scopes: SPOTIFY_SCOPES,
    redirectUri: redirectUri(),
    responseType: ResponseType.Code,
    usePKCE: true,
  });
  const result = await request.promptAsync(discovery);
  if (result.type !== 'success') {
    if (result.type === 'error') throw new Error(result.error?.message ?? 'Login failed.');
    return null;
  }
  return exchangeCode(result.params.code, request.codeVerifier!);
}

/** Starts the Spotify login. On the web the page navigates away and the result arrives on /callback. */
export async function login(): Promise<TokenSet | null> {
  if (Platform.OS === 'web') {
    await startWebLogin();
    return null;
  }
  return nativeLogin();
}

WebBrowser.maybeCompleteAuthSession();
