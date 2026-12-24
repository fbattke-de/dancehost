import { router } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { Button, Loading, styles } from '../components/ui';
import { completeWebLogin } from '../lib/auth';
import { useAuth } from '../state/auth';

/** Spotify sends the browser back here after login (web only). */
export default function Callback() {
  const { setToken } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (Platform.OS !== 'web') {
      router.replace('/');
      return;
    }
    if (started.current) return;
    started.current = true;
    completeWebLogin(window.location.search)
      .then((t) => {
        setToken(t);
        router.replace('/');
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [setToken]);

  if (error)
    return (
      <View style={styles.center}>
        <Text style={styles.text}>Login failed: {error}</Text>
        <Button title="Back" onPress={() => router.replace('/')} />
      </View>
    );
  return <Loading text="Logging in…" />;
}
