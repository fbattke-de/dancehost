import * as Clipboard from 'expo-clipboard';
import React, { useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { AppRemote } from '../../modules/spotify-app-remote';
import { isValidClientId, redirectUri } from '../lib/auth';
import { ANDROID_PACKAGE, ANDROID_SHA1, IOS_BUNDLE_ID, NATIVE_REDIRECT_URI } from '../lib/config';
import { useAuth } from '../state/auth';
import { Button, colors, confirm, Field, styles } from './ui';

const DASHBOARD_URL = 'https://developer.spotify.com/dashboard';

const HOSTED_REDIRECT_URI = 'https://fbspotifyparty.pages.dev/callback';
const LOCAL_REDIRECT_URI = 'http://127.0.0.1:8080/callback';

/** Redirect URIs to register: the one this device uses first, then the other versions of the app. */
function redirectUris(): { uri: string; label: string }[] {
  const here = redirectUri();
  const all = [
    { uri: NATIVE_REDIRECT_URI, label: 'Android / iPhone app' },
    { uri: HOSTED_REDIRECT_URI, label: 'iPhone (web app)' },
    { uri: LOCAL_REDIRECT_URI, label: 'Browser on a computer' },
  ];
  const rest = all.filter((u) => u.uri !== here);
  return [{ uri: here, label: 'This device' }, ...rest];
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 12,
          backgroundColor: colors.accent,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ color: colors.accentText, fontWeight: '700' }}>{n}</Text>
      </View>
      <View style={{ flex: 1, gap: 6 }}>{children}</View>
    </View>
  );
}

function CopyRow({ uri, label }: { uri: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <View style={[styles.row, { backgroundColor: colors.subtle, borderRadius: 8, padding: 8 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text selectable style={{ color: colors.text, fontFamily: Platform.OS === 'web' ? 'monospace' : undefined }}>
          {uri}
        </Text>
        <Text style={styles.muted}>{label}</Text>
      </View>
      <Button
        small
        kind="ghost"
        title={copied ? 'Copied' : 'Copy'}
        onPress={async () => {
          await Clipboard.setStringAsync(uri);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      />
    </View>
  );
}

/**
 * Guided setup for using your own Spotify developer app: create it with the redirect URIs, optionally register the
 * Android package for the direct connection, paste the Client ID. The Client ID is stored on this device.
 */
export function ClientIdEditor({ loggedIn }: { loggedIn: boolean }) {
  const auth = useAuth();
  const custom = auth.ownClientId;
  const [value, setValue] = useState(auth.ownClientId ? auth.clientId : '');
  const trimmed = value.trim();
  const valid = isValidClientId(trimmed);
  const changed = !custom || trimmed.toLowerCase() !== auth.clientId.toLowerCase();
  const android = Platform.OS === 'android';
  const ios = Platform.OS === 'ios';
  let n = 0;

  const apply = async (id: string | null) => {
    if (loggedIn && !(await confirm('Change Client ID', 'This logs you out. Log in again afterwards.', 'Change')))
      return;
    await auth.setClientId(id);
    setValue(id ?? '');
  };

  return (
    <View style={{ gap: 14, alignSelf: 'stretch' }}>
      <Text style={styles.muted}>
        Spotify only lets an app log in after its owner registers it, so you set up your own free Spotify app once. It
        takes about two minutes and needs Spotify Premium. The Client ID stays on this device.
      </Text>
      <Step n={++n}>
        <Text style={styles.text}>
          Open the Spotify developer dashboard and log in with your normal Spotify account.
        </Text>
        <Button
          small
          kind="secondary"
          title="Open Spotify dashboard ↗"
          onPress={() => void Linking.openURL(DASHBOARD_URL)}
        />
      </Step>
      <Step n={++n}>
        <Text style={styles.text}>
          Click Create app. Enter any name and description, tick Web API
          {android ? ' and Android' : ios ? ' and iOS' : ''}, and add the Redirect URI for this device. The others are
          only needed if you also use the app elsewhere:
        </Text>
        {redirectUris().map((u) => (
          <CopyRow key={u.uri} uri={u.uri} label={u.label} />
        ))}
        <Text style={styles.muted}>Then tick the terms box and click Save.</Text>
      </Step>
      {android ? (
        <Step n={++n}>
          <Text style={styles.text}>
            Recommended: connect directly to the Spotify app on this phone. Playback then reacts instantly and keeps
            working with a weak connection. In the app's Settings click Edit, and under Android packages add the package
            name and SHA-1 fingerprint below. Click Add, then Save at the bottom.
          </Text>
          <CopyRow uri={ANDROID_PACKAGE} label="Package name" />
          {ANDROID_SHA1 ? <CopyRow uri={ANDROID_SHA1} label="SHA-1 fingerprint" /> : null}
          <Text style={styles.muted}>
            You can skip this. DanceHost then controls playback online, and shows a yellow note while it does.
          </Text>
        </Step>
      ) : null}
      {ios ? (
        <Step n={++n}>
          <Text style={styles.text}>
            Recommended: connect directly to the Spotify app on this phone. Playback then reacts instantly and keeps
            working with a weak connection. In the app's Settings click Edit, and under iOS app bundles add the bundle
            ID below. Click Add, then Save at the bottom.
          </Text>
          <CopyRow uri={AppRemote?.getBundleId?.() || IOS_BUNDLE_ID} label="Bundle ID" />
          <Text style={styles.muted}>
            You can skip this. DanceHost then controls playback online, and shows a yellow note while it does.
          </Text>
        </Step>
      ) : null}
      <Step n={++n}>
        <Text style={styles.text}>Open the app's Settings, copy the Client ID and paste it here:</Text>
        <Field
          value={value}
          onChangeText={setValue}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Client ID (32 characters)"
        />
        {trimmed && !valid ? (
          <Text style={[styles.muted, { color: colors.warn }]}>A Client ID has 32 characters, 0-9 and a-f.</Text>
        ) : null}
        <View style={styles.row}>
          <Button small title="Use this Client ID" disabled={!valid || !changed} onPress={() => apply(trimmed)} />
          {custom ? <Button small kind="ghost" title="Remove" onPress={() => apply(null)} /> : null}
        </View>
      </Step>
      <Text style={styles.muted}>
        As the app's owner you can always log in. To let friends use your Spotify app, add their name and Spotify email
        under User Management (up to 5) and give them your Client ID.
      </Text>
    </View>
  );
}
