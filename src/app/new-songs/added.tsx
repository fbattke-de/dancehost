import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import { Button, colors, Loading, SectionTitle, styles } from '../../components/ui';
import { UndoBar } from '../../components/UndoBar';
import type { Track } from '../../engine/types';
import { bpmOf, ensureBpm, isManualBpm, useBpmValue } from '../../lib/bpm';
import { useNewSongs } from '../../state/newSongs';

/** A song's tempo: none, found online, or set or confirmed by the user. */
function Tempo({ id, looking }: { id: string; looking: boolean }) {
  const bpm = useBpmValue(id);
  const mine = isManualBpm(id);
  const color = bpm == null ? colors.muted : mine ? colors.ok : colors.warn;
  const text = bpm == null ? (looking ? 'looking up…' : 'no bpm') : `${Math.round(bpm)} bpm`;
  return <Text style={{ color, fontSize: 14 }}>{bpm == null ? text : mine ? `✓ ${text}` : `${text} · online`}</Text>;
}

/** Which of the added songs still need a tempo, and the way to set them one after another. */
function Tempos({ added, looking, playlistId }: { added: Track[]; looking: boolean; playlistId: string }) {
  const open = added.filter((t) => !isManualBpm(t.id));
  if (!open.length)
    return (
      <View style={[styles.card, { padding: 16 }]}>
        <Text style={[styles.text, { color: colors.ok, fontWeight: '700' }]}>
          {added.length === 1 ? '✓ The tempo is set' : `✓ All ${added.length} tempos are set`}
        </Text>
      </View>
    );
  const missing = open.filter((t) => bpmOf(t.id) == null).length;
  const parts = [
    ...(missing ? [`${missing} without a tempo`] : []),
    ...(open.length > missing ? [`${open.length - missing} to confirm`] : []),
  ];
  return (
    <View
      style={[
        styles.card,
        { padding: 16, gap: 10, borderWidth: 1, borderColor: colors.auto, backgroundColor: colors.previewRow },
      ]}
    >
      <View style={{ gap: 2 }}>
        <Text style={[styles.title, { fontSize: 17, color: colors.auto }]}>⚡ Set the tempos now</Text>
        <Text style={styles.muted}>{looking ? 'Looking up tempos…' : parts.join(', ')}</Text>
      </View>
      <Button
        title={open.length === 1 ? 'Tap through this song' : `Tap through these ${open.length} songs`}
        onPress={() => router.push(`/bpm/${encodeURIComponent(playlistId)}?added=1`)}
      />
    </View>
  );
}

/** After "End & add": what was added, and the way on. */
export default function AddedScreen() {
  const ns = useNewSongs();
  const { result: r } = ns;
  // Undone, or reloaded: the start screen shows where things are.
  const missing = !r && !ns.round;
  useEffect(() => {
    if (missing) router.dismissTo('/new-songs');
  }, [missing]);
  const added = r?.added;
  // Draws the whole screen again when a tempo changes.
  useBpmValue(undefined);
  const [looking, setLooking] = useState(true);
  useEffect(() => {
    if (!added) return;
    let gone = false;
    void ensureBpm(added).then(() => gone || setLooking(false));
    return () => {
      gone = true;
    };
  }, [added]);
  if (!r) return <Loading />;
  const n = r.added.length;
  const allSet = r.added.every((t) => isManualBpm(t.id));
  const facts = [...(r.skipped ? [`${r.skipped} skipped`] : []), ...(r.left ? [`${r.left} not decided yet`] : [])].join(
    ' · ',
  );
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
        {n ? <Tempos added={r.added} looking={looking} playlistId={r.target.id} /> : null}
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
                  <Tempo id={t.id} looking={looking} />
                </View>
              ))}
            </View>
          </>
        ) : null}
        {r.left ? (
          <Button
            kind={allSet ? 'primary' : 'secondary'}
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
