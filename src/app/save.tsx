import { router } from 'expo-router';
import React, { useState } from 'react';
import { Linking, Switch, Text, View } from 'react-native';
import { FormScroll } from '../components/Keyboard';
import { Banner, Button, colors, Field, styles } from '../components/ui';
import * as P from '../engine/party';
import { applyNameTemplate, formatLong, formatMs } from '../lib/format';
import { useData } from '../state/data';
import { useParty } from '../state/party';

export default function SaveScreen() {
  const party = useParty();
  const s = party.party;
  const data = useData();
  const [name, setName] = useState(() => applyNameTemplate(data.settings.nameTemplate, s.name));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ count: number; url?: string } | null>(null);

  const [isPublic, setIsPublic] = useState(false);
  const plan = P.isPlan(s);
  const all = P.allItems(s);
  const cur = P.currentIndex(s);
  const started = s.manual.slice(0, cur + 1);
  const saved = started.filter(P.wasPlayed);
  const short = started.length - saved.length;
  const never = s.manual.length - started.length + s.auto.length;

  return (
    <FormScroll style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.muted}>New playlist name</Text>
      <Field value={name} onChangeText={setName} />
      {plan ? (
        <>
          <Text style={styles.muted}>
            Saves{' '}
            <Text style={{ color: colors.text, fontWeight: '700' }}>
              all {all.length} songs ({formatLong(P.totalMs(s))})
            </Text>{' '}
            in this order as a new playlist in your Spotify account. The plan stays in the app, so you can change it and
            save again.
          </Text>
          <View style={styles.row}>
            <Text style={[styles.text, { flex: 1 }]}>Private playlist</Text>
            <Switch value={!isPublic} onValueChange={(v) => setIsPublic(!v)} />
          </View>
          {all.map((i, n) => (
            <View
              key={i.key}
              style={[styles.row, { minHeight: 40, borderBottomWidth: 1, borderBottomColor: colors.divider }]}
            >
              <Text style={[styles.muted, { width: 26 }]}>{n + 1}</Text>
              <Text numberOfLines={1} style={[styles.text, { flex: 1 }]}>
                {i.track.name}
              </Text>
              <Text style={styles.muted}>{formatMs(i.track.durationMs)}</Text>
            </View>
          ))}
        </>
      ) : null}
      {plan ? null : (
        <>
          <View style={styles.row}>
            {[
              [saved.length, 'saved', colors.ok],
              [short, 'under 20 s', colors.text],
              [never, 'never played', colors.text],
            ].map(([n, label, c]) => (
              <View key={label as string} style={[styles.card, { flex: 1, gap: 0 }]}>
                <Text style={{ color: c as string, fontSize: 22, fontWeight: '700' }}>{n}</Text>
                <Text style={styles.muted}>{label}</Text>
              </View>
            ))}
          </View>
          <Text style={styles.muted}>
            Songs played for at least 20 seconds, in the order they played, up to the last one played. Nothing after
            that is added.
          </Text>

          {started.map((i) => {
            const ok = P.wasPlayed(i);
            return (
              <View
                key={i.key}
                style={[
                  styles.row,
                  { minHeight: 44, borderBottomWidth: 1, borderBottomColor: colors.divider, opacity: ok ? 1 : 0.55 },
                ]}
              >
                <Text style={{ width: 22, color: ok ? colors.ok : colors.muted, fontWeight: '800' }}>
                  {ok ? '✓' : '–'}
                </Text>
                <Text numberOfLines={1} style={[styles.text, { flex: 1 }]}>
                  {i.track.name}
                </Text>
                <Text style={styles.muted}>
                  {i.key === s.currentKey
                    ? `now · ${formatMs(i.playedMs)}`
                    : ok
                      ? 'played'
                      : `skipped at ${formatMs(i.playedMs)}`}
                </Text>
              </View>
            );
          })}
        </>
      )}

      {error ? <Banner text={error} color={colors.danger} /> : null}
      {result ? (
        <View style={{ gap: 8 }}>
          <Banner color={colors.ok} text={`Created "${name}" with ${result.count} songs in your Spotify account.`} />
          {result.url ? (
            <Button kind="secondary" title="Open in Spotify" onPress={() => Linking.openURL(result.url!)} />
          ) : null}
          <Button kind="ghost" title="Back to party" onPress={() => router.back()} />
        </View>
      ) : (
        <Button
          title={
            busy
              ? 'Saving…'
              : `${plan ? 'Save' : 'Create playlist with'} ${plan ? all.length : saved.length} song${(plan ? all.length : saved.length) === 1 ? '' : 's'}`
          }
          disabled={busy || (plan ? all.length : saved.length) === 0 || !name.trim()}
          style={{ backgroundColor: colors.ok }}
          onPress={async () => {
            setBusy(true);
            setError(null);
            try {
              setResult(await party.saveToSpotify(name.trim(), isPublic));
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </FormScroll>
  );
}
