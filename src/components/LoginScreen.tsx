import React, { useState } from 'react';
import { Modal, Platform, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { GuideView } from '../guide/GuideView';
import { useAuth } from '../state/auth';
import { APP_VERSION } from '../version';
import { FormScroll } from './Keyboard';
import { ClientIdEditor } from './ClientIdEditor';
import { Button, colors, styles } from './ui';

/**
 * First screen. Logging in needs a Client ID of the person's own Spotify app: until one is set,
 * only the setup is offered.
 */
export function LoginScreen() {
  const auth = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [guide, setGuide] = useState(false);
  const ownApp = auth.ownClientId;
  const showSetup = editing;

  const login = async () => {
    setBusy(true);
    setError(null);
    try {
      await auth.login();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScroll
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={[styles.center, { flexGrow: 1, flex: undefined }]}
    >
      <Text style={[styles.title, { fontSize: 28 }]}>DanceHost</Text>
      <Text style={[styles.muted, { textAlign: 'center' }]}>
        Plan and run dance parties with your Spotify playlists.
      </Text>
      <Text style={[styles.muted, { textAlign: 'center', fontSize: 12 }]}>Version {APP_VERSION}</Text>

      {ownApp ? (
        <>
          <Button title={busy ? 'Opening Spotify…' : 'Log in with Spotify'} disabled={busy} onPress={login} />
          <Text style={[styles.muted, { textAlign: 'center' }]}>
            Using your own Spotify app (Client ID …{auth.clientId.slice(-4)}).
          </Text>
          {!editing ? (
            <Button small kind="ghost" title="Change Spotify app setup" onPress={() => setEditing(true)} />
          ) : null}
        </>
      ) : !editing ? (
        <Button title="Setup with your Spotify account" onPress={() => setEditing(true)} />
      ) : null}
      {error ? <Text style={{ color: colors.danger, textAlign: 'center' }}>{error}</Text> : null}

      {showSetup ? (
        <View style={[styles.card, { alignSelf: 'center', maxWidth: 480, width: '100%', marginTop: 12 }]}>
          <Text style={[styles.title, { fontSize: 18 }]}>Set up your Spotify app</Text>
          <ClientIdEditor loggedIn={false} />
        </View>
      ) : null}

      <Button
        kind="ghost"
        title="Read the docs"
        style={{ marginTop: 24 }}
        onPress={() => (Platform.OS === 'web' ? window.open('/guide.html', '_blank', 'noopener') : setGuide(true))}
      />
      {Platform.OS !== 'web' ? (
        <Modal visible={guide} animationType="slide" onRequestClose={() => setGuide(false)}>
          <SafeAreaView style={styles.screen}>
            <View style={[styles.row, { padding: 12 }]}>
              <Text style={[styles.title, { flex: 1 }]}>User guide</Text>
              <Button small kind="ghost" title="Close" onPress={() => setGuide(false)} />
            </View>
            {guide ? <GuideView /> : null}
          </SafeAreaView>
        </Modal>
      ) : null}
    </FormScroll>
  );
}
