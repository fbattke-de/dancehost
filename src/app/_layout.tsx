import '../lib/auth';
import { DarkTheme, Stack, ThemeProvider, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardSpace } from '../components/Keyboard';
import { LoginScreen } from '../components/LoginScreen';
import { colors, Loading, notify } from '../components/ui';
import { onStorageError } from '../lib/storage';
import { AuthProvider, useAuth } from '../state/auth';
import { DataProvider } from '../state/data';
import { DuplicatesProvider } from '../state/duplicates';
import { NewSongsProvider } from '../state/newSongs';
import { PartyProvider } from '../state/party';

function Gate() {
  const { ready, loggedIn } = useAuth();
  const path = usePathname();
  const insets = useSafeAreaInsets();
  if (!ready) return <Loading />;
  if (!loggedIn && path !== '/callback') return <LoginScreen />;
  return (
    <DataProvider>
      <PartyProvider>
        <DuplicatesProvider>
          <NewSongsProvider>
            <Stack
              screenOptions={{
                headerStyle: { backgroundColor: colors.card },
                headerTintColor: colors.text,
                // Keep content clear of the Android gesture bar / iPhone home indicator.
                contentStyle: { backgroundColor: colors.bg, paddingBottom: insets.bottom },
              }}
            >
              <Stack.Screen
                name="(tabs)"
                options={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}
              />
              <Stack.Screen name="callback" options={{ headerShown: false }} />
              <Stack.Screen
                name="party"
                options={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}
              />
              <Stack.Screen name="overview" options={{ headerShown: false }} />
              <Stack.Screen name="search" options={{ title: 'Add to manual list' }} />
              <Stack.Screen name="choose-song" options={{ title: 'Choose a song' }} />
              <Stack.Screen name="choose-spot" options={{ title: 'Choose the spot' }} />
              <Stack.Screen name="save" options={{ title: 'Save party to Spotify' }} />
              <Stack.Screen name="ruleset/[id]" options={{ title: 'Mix' }} />
              <Stack.Screen name="structure/[id]" options={{ title: 'Structure' }} />
              <Stack.Screen name="blend/[id]" options={{ title: 'Blend' }} />
              <Stack.Screen name="bpm/[id]" options={{ title: 'Playlist' }} />
              <Stack.Screen name="duplicates" options={{ title: 'Duplicate songs' }} />
              <Stack.Screen name="new-songs/index" options={{ title: 'Find new songs' }} />
              <Stack.Screen name="new-songs/already" options={{ title: 'Already there' }} />
              <Stack.Screen name="new-songs/listen" options={{ headerShown: false }} />
              <Stack.Screen name="new-songs/added" options={{ title: 'Find new songs' }} />
              <Stack.Screen
                name="guide"
                options={{ title: 'User guide', contentStyle: { backgroundColor: colors.bg } }}
              />
            </Stack>
          </NewSongsProvider>
        </DuplicatesProvider>
      </PartyProvider>
    </DataProvider>
  );
}

// Dark navigation theme, so nothing falls back to the light default colors
// (white backgrounds behind white text), whatever the phone's own theme is.
const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.accent,
    background: colors.bg,
    card: colors.card,
    text: colors.text,
    border: colors.border,
    notification: colors.accent,
  },
};

// Tell the user once per start when something could not be read or saved on the device.
let storageWarned = false;
onStorageError((what, e) => {
  if (storageWarned) return;
  storageWarned = true;
  const detail = e instanceof Error ? e.message : String(e);
  if (what === 'read')
    notify(
      'Could not read from this device',
      `Some of your parties, mixes or settings are missing right now. They are not deleted. Close the app completely and open it again.\n\n${detail}`,
    );
  else
    notify(
      'Could not save on this device',
      `Changes may be lost when the app closes. Is the phone's storage full?\n\n${detail}`,
    );
});

export default function RootLayout() {
  return (
    <SafeAreaProvider style={{ backgroundColor: colors.bg }}>
      <ThemeProvider value={theme}>
        <StatusBar style="light" />
        <AuthProvider>
          <KeyboardSpace screens>
            <Gate />
          </KeyboardSpace>
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
