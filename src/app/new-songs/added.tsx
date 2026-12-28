import { router } from 'expo-router';
import React, { useEffect } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import { Button, colors, Loading, SectionTitle, styles } from '../../components/ui';
import { UndoBar } from '../../components/UndoBar';
import { useNewSongs } from '../../state/newSongs';

/** After "End & add": what was added, and the way on. */
export default function AddedScreen() {
  const ns = useNewSongs();
  const { result: r } = ns;
  // Undone, or reloaded: the start screen shows where things are.
  const missing = !r && !ns.round;
  useEffect(() => {
    if (missing) router.dismissTo('/new-songs');
  }, [missing]);
  if (!r) return <Loading />;
  const n = r.added.length;
  const facts = [
    ...(r.skipped ? [`${r.skipped} skipped`] : []),
    ...(r.left ? [`${r.left} not listened to yet`] : []),
  ].join(' · ');
  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 90 }]}>
        <View style={[styles.card, { padding: 16, gap: 4 }]}>
          <Text style={[styles.title, { fontSize: 18 }]}>
            {n ? `${n} song${n === 1 ? '' : 's'}` : 'No songs'} added to {r.target.name}
          </Text>
          {facts ? <Text style={styles.muted}>{facts}</Text> : null}
          {r.already ? (
            <Text style={styles.muted}>
              {r.already} {r.already === 1 ? 'was' : 'were'} added to it by now and not added again
            </Text>
          ) : null}
          {r.skipped ? <Text style={styles.muted}>Skipped songs won’t come up again for {r.target.name}.</Text> : null}
        </View>
        {n ? (
          <>
            <SectionTitle>Added</SectionTitle>
            <View style={[styles.card, { gap: 14, paddingVertical: 16 }]}>
              {r.added.map((t) => (
                <View key={t.id} style={[styles.row, { gap: 12 }]}>
                  <Image
                    source={t.imageUrl ? { uri: t.imageUrl } : undefined}
                    style={{ width: 40, height: 40, borderRadius: 5, backgroundColor: colors.cardAlt }}
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={styles.text}>
                      {t.name}
                    </Text>
                    <Text numberOfLines={1} style={styles.muted}>
                      {t.artists.join(', ')}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </>
        ) : null}
        {r.left ? (
          <Button
            kind="secondary"
            title={r.left === 1 ? 'Continue with the last one' : `Continue with the other ${r.left}`}
            onPress={() => {
              ns.start(r.options);
              router.replace('/new-songs/listen');
            }}
          />
        ) : null}
        <Button kind="ghost" title="Done" onPress={() => router.dismissTo('/new-songs')} />
      </ScrollView>
      <UndoBar />
    </View>
  );
}
