import { router, Stack } from 'expo-router';
import React, { useEffect } from 'react';
import { FlatList, Image, Pressable, Text, View } from 'react-native';
import { Banner, Button, colors, Loading, styles } from '../../components/ui';
import { UndoBar } from '../../components/UndoBar';
import { useListen, type Listen } from '../../components/useListen';
import type { Match } from '../../engine/newSongs';
import { formatMs } from '../../lib/format';
import type { Track } from '../../engine/types';
import { useNewSongs } from '../../state/newSongs';

const TITLE: Record<Match['kind'], string> = {
  length: 'Different length',
  title: 'Same title and length',
  same: 'Same recording',
};
type Row = { title: string } | { match: Match };

function Play({ track, listen, size, label }: { track: Track; listen: Listen; size: number; label: string }) {
  const on = listen.playing === track.uri;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={on ? 'Pause' : label}
      hitSlop={6}
      onPress={() => listen.toggle({ track })}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: on ? colors.accent : colors.cardAlt,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text style={{ color: on ? colors.accentText : colors.text, fontSize: size * 0.36 }}>{on ? '❚❚' : '▶'}</Text>
    </Pressable>
  );
}

/** The songs left out because the target has them: listen to both, and put one back if it isn't the same. */
export default function AlreadyThereScreen() {
  const ns = useNewSongs();
  const listen = useListen();
  const { found, target } = ns;
  // Opened by its address, or after a reload: the start screen reads the playlists.
  const missing = !found;
  useEffect(() => {
    if (missing) router.dismissTo('/new-songs');
  }, [missing]);
  if (!found || !target) return <Loading />;

  const { comparison, view } = found;
  const shown = [
    ...view.left,
    ...[...view.putBack].map((id) => comparison.matches.get(id)).filter((m) => m !== undefined),
  ];
  const ids = new Set(shown.map((m) => m.track.id));
  const inOrder = comparison.songs.filter((t) => ids.has(t.id)).map((t) => comparison.matches.get(t.id)!);
  const rows: Row[] = (['length', 'title', 'same'] as const).flatMap((kind) => {
    const list = inOrder.filter((m) => m.kind === kind);
    return list.length ? [{ title: `${TITLE[kind]} · ${list.length}` }, ...list.map((match) => ({ match }))] : [];
  });
  const n = view.left.length;

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: `Already in ${target.name}` }} />
      {listen.error ? (
        <View style={{ padding: 10, paddingBottom: 0 }}>
          <Banner text={listen.error} color={colors.danger} onClose={listen.clearError} />
        </View>
      ) : null}
      <FlatList
        data={rows}
        keyExtractor={(r) => ('title' in r ? r.title.replace(/ ·.*/, '') : r.match.track.id)}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <Text style={styles.muted}>
            {n === 1 ? 'This song is' : `These ${n} songs are`} left out. Listen to compare, and put a song back if it
            isn’t the one you have.
          </Text>
        }
        renderItem={({ item }) => {
          if ('title' in item) return <Text style={styles.sectionTitle}>{item.title}</Text>;
          const { track, yours, kind, longerBy } = item.match;
          const back = view.putBack.has(track.id);
          return (
            <View style={[styles.card, { borderWidth: 1.5, borderColor: back ? colors.ok : colors.card }]}>
              <View style={[styles.row, { gap: 12 }]}>
                <Image
                  source={track.imageUrl ? { uri: track.imageUrl } : undefined}
                  style={{ width: 44, height: 44, borderRadius: 6, backgroundColor: colors.cardAlt }}
                />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={2} style={[styles.text, { fontWeight: '600' }]}>
                    {track.name}
                  </Text>
                  <Text numberOfLines={1} style={styles.muted}>
                    {track.artists.join(', ')} · {formatMs(track.durationMs)}
                  </Text>
                </View>
                <Play track={track} listen={listen} size={38} label="Play theirs" />
              </View>
              <View
                style={[styles.row, { gap: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.divider }]}
              >
                {yours.playable ? <Play track={yours.track} listen={listen} size={32} label="Play yours" /> : null}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.muted}>
                    Yours: {formatMs(yours.track.durationMs)}
                    {yours.playable ? '' : ' · can’t be played'}
                  </Text>
                  <Text style={[styles.muted, { fontWeight: '600', color: kind === 'same' ? colors.ok : colors.warn }]}>
                    {kind === 'length'
                      ? `${formatMs(Math.abs(longerBy) * 1000)} ${longerBy > 0 ? 'longer' : 'shorter'}`
                      : TITLE[kind]}
                  </Text>
                </View>
                {back ? (
                  <>
                    <Text style={{ color: colors.ok, fontSize: 13, fontWeight: '600' }}>✓ Will be checked</Text>
                    <Pressable
                      accessibilityRole="button"
                      hitSlop={10}
                      onPress={() => ns.putBack(track.id, false)}
                      style={({ pressed }) => ({ paddingVertical: 6, paddingLeft: 6, opacity: pressed ? 0.6 : 1 })}
                    >
                      <Text style={{ color: colors.auto, fontSize: 13, fontWeight: '600' }}>Undo</Text>
                    </Pressable>
                  </>
                ) : (
                  <Button
                    small
                    kind="secondary"
                    title="Check anyway"
                    style={{ paddingVertical: 8 }}
                    onPress={() => ns.putBack(track.id, true)}
                  />
                )}
              </View>
            </View>
          );
        }}
      />
      <UndoBar />
    </View>
  );
}
