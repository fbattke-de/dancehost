import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  clientId as currentClientId,
  hasOwnClientId,
  LoginRejected,
  loadClientId,
  loadToken,
  login as startLogin,
  refreshToken,
  saveClientId,
  saveToken,
  type TokenSet,
} from '../lib/auth';
import { SpotifyClient, SpotifyError } from '../lib/spotify';

interface AuthValue {
  ready: boolean;
  loggedIn: boolean;
  user: { id: string; name: string } | null;
  client: SpotifyClient;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  /** Spotify app Client ID in use. */
  clientId: string;
  /** A Client ID was entered on this device; logging in needs one. */
  ownClientId: boolean;
  /** Sets the Client ID stored on this device (null: built-in one) and logs out. */
  setClientId: (id: string | null) => Promise<void>;
  /** Called by the web /callback page after it stored a new token. */
  setToken: (t: TokenSet) => void;
}

export const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setTokenState] = useState<TokenSet | null>(null);
  const [user, setUser] = useState<{ id: string; name: string } | null>(null);
  const [clientIdState, setClientIdState] = useState<string>(currentClientId());
  const [ownClientId, setOwnClientId] = useState(hasOwnClientId());
  const tokenRef = useRef<TokenSet | null>(null);
  const refreshing = useRef<Promise<TokenSet | null> | null>(null);

  const setToken = useCallback((t: TokenSet | null) => {
    tokenRef.current = t;
    setTokenState(t);
  }, []);

  /**
   * Gets a fresh access token. Logs out only when Spotify rejects the refresh token; when the
   * renewal fails for another reason (no internet), it throws, keeps the login and tries again
   * on the next request.
   */
  const doRefresh = useCallback(async (): Promise<TokenSet | null> => {
    const current = tokenRef.current;
    if (!current) return null;
    if (!refreshing.current) {
      refreshing.current = refreshToken(current)
        .then(async (t) => {
          // Logged out (or logged in again) while Spotify answered: that wins.
          if (tokenRef.current !== current) return tokenRef.current;
          setToken(t);
          await saveToken(t).catch((e) => console.warn('Could not store the login', e));
          return t;
        })
        .catch(async (e: unknown) => {
          if (!(e instanceof LoginRejected)) {
            throw new SpotifyError('No connection to Spotify. Check the internet connection.', 0, 'NETWORK');
          }
          if (tokenRef.current !== current) return tokenRef.current;
          setToken(null);
          await saveToken(null);
          return null;
        })
        .finally(() => {
          refreshing.current = null;
        });
    }
    return refreshing.current;
  }, [setToken]);

  const client = useMemo(
    () =>
      new SpotifyClient(
        async () => {
          let t = tokenRef.current;
          if (!t) throw new Error('Not logged in');
          if (t.expiresAt - Date.now() < 60_000) t = await doRefresh();
          if (!t) throw new Error('Not logged in');
          return t.accessToken;
        },
        async () => (await doRefresh())?.accessToken ?? null,
      ),
    [doRefresh],
  );

  useEffect(() => {
    Promise.all([loadClientId(), loadToken()]).then(([id, t]) => {
      setClientIdState(id);
      setOwnClientId(hasOwnClientId());
      setToken(t);
      setReady(true);
    });
  }, [setToken]);

  useEffect(() => {
    if (!token) {
      setUser(null);
      return;
    }
    let cancelled = false;
    const load = (attempt: number) =>
      client.me().then(
        (u) => !cancelled && setUser(u),
        () => {
          if (!cancelled && attempt < 4) setTimeout(() => load(attempt + 1), 3000 * (attempt + 1));
        },
      );
    load(0);
    return () => {
      cancelled = true;
    };
    // Only reload the user when logging in, not on every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!token, client]);

  const value: AuthValue = {
    ready,
    loggedIn: !!token,
    user,
    client,
    login: async () => {
      const t = await startLogin();
      if (t) setToken(t);
    },
    logout: async () => {
      setToken(null);
      await saveToken(null);
    },
    setToken,
    clientId: clientIdState,
    ownClientId,
    setClientId: async (id) => {
      await saveClientId(id);
      setClientIdState(currentClientId());
      setOwnClientId(hasOwnClientId());
      setToken(null);
      await saveToken(null);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
