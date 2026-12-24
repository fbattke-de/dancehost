import React from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '../state/auth';
import { Button, colors, styles } from './ui';

/** Explains a 403 from Spotify: the account may not use the Spotify app (Client ID) the app is set to. */
export function AccessHelp({ detail }: { detail?: string | null }) {
  const auth = useAuth();
  return (
    <View style={[styles.card, { borderWidth: 1, borderColor: colors.danger, gap: 8 }]}>
      <Text style={[styles.text, { fontWeight: '700', color: colors.danger }]}>Spotify refused access (403)</Text>
      <Text style={styles.text}>
        Login worked, but this Spotify account may not use the Spotify app with Client ID{' '}
        <Text selectable style={{ fontWeight: '700' }}>
          {auth.clientId}
        </Text>
        . Usually one of these is the reason:
      </Text>
      <Text style={styles.text}>
        • The account isn't listed under User Management of that app in the Spotify developer dashboard. The app's owner
        has to add its name and Spotify email (at most 5 users).
      </Text>
      <Text style={styles.text}>• The owner of that app, or this account, doesn't have Spotify Premium.</Text>
      <Text style={styles.text}>• The Client ID was mistyped, or belongs to a different app.</Text>
      {detail ? <Text style={styles.muted}>{detail}</Text> : null}
      <Button
        small
        kind="secondary"
        title="Log out to change the Spotify app setup"
        onPress={() => void auth.logout()}
      />
    </View>
  );
}
