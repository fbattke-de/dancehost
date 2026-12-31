import { router, Stack, useLocalSearchParams } from 'expo-router';
import React from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { BpmPrefix } from '../components/Bpm';
import { Button, colors, styles } from '../components/ui';
import { whenLoaded } from '../components/whenLoaded';
import * as P from '../engine/party';
import type { PartyItem } from '../engine/types';
import { formatHm } from '../lib/rules';
import { useParty } from '../state/party';

const GAP = 44;
const SONG = 56;

/** The user puts a manual song in a chosen place among the auto songs. */
function ChooseSpotScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const party = useParty();
  const s = party.party;
  const spread = s.auto.findIndex((i) => i.key === key && P.isSpread(i));
  const item = spread >= 0 ? s.auto[spread] : s.manual.find((i) => i.key === key && !P.isLocked(s, i.key));

  if (!item)
    return (
      <View style={[styles.screen, styles.content]}>
        <Stack.Screen options={{ title: 'Choose the spot' }} />
        <Text style={styles.text}>This song is no longer waiting in the manual list.</Text>
        <Button title="Back to the party" onPress={() => router.back()} />
      </View>
    );

  // The list without the song itself, and when each song starts then.
  const others = s.auto.filter((i) => i.key !== key);
  const starts = P.startTimes(
    s.manual.filter((i) => i.key !== key),
    others,
  );
  const rows = others.map((song, i) => ({ song, at: starts[i] }));

  const gap = (before: PartyItem | null, index: number) => {
    const here = index === spread;
    return (
      <Pressable
        accessibilityRole="button"
        disabled={here}
        onPress={() => {
          party.placeManual(item.key, before?.key ?? null);
          router.back();
        }}
        style={({ pressed }) => ({ height: GAP, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
      >
        <View
          style={{
            height: 34,
            borderRadius: 9,
            borderWidth: 1.5,
            borderStyle: here ? 'solid' : 'dashed',
            borderColor: colors.manual,
            backgroundColor: here ? colors.spreadRow : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: colors.manual, fontSize: 13, fontWeight: '600' }}>
            {here ? 'It is here now' : 'Put it here'}
          </Text>
        </View>
      </Pressable>
    );
  };

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: 'Where should it go?' }} />
      <View style={{ paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderColor: colors.divider }}>
        <Text numberOfLines={1} style={[styles.text, { fontWeight: '700' }]}>
          {item.track.name}
        </Text>
        <Text numberOfLines={1} style={styles.muted}>
          <BpmPrefix track={item.track} />
          {item.track.artists.join(', ')}
        </Text>
        <Text style={[styles.muted, { marginTop: 4 }]}>The times show when each song starts, in play time (h:mm).</Text>
      </View>
      <FlatList
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 16 }}
        data={rows}
        keyExtractor={(r) => r.song.key}
        // All rows are equally high, so the list can open where the song is now.
        getItemLayout={(_, index) => ({ length: GAP + SONG, offset: (GAP + SONG) * index, index })}
        initialScrollIndex={rows.length > 0 ? Math.min(Math.max(0, spread - 2), rows.length - 1) : undefined}
        renderItem={({ item: r, index }) => (
          <View style={{ height: GAP + SONG }}>
            {gap(r.song, index)}
            <View style={[styles.row, { height: SONG }]}>
              <Text style={[styles.muted, { width: 40 }]}>{formatHm(r.at)}</Text>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  numberOfLines={1}
                  style={[styles.text, { fontWeight: '500' }, P.isSpread(r.song) && { color: colors.manual }]}
                >
                  {r.song.track.name}
                </Text>
                <Text numberOfLines={1} style={styles.muted}>
                  <BpmPrefix track={r.song.track} />
                  {r.song.track.artists.join(', ')}
                </Text>
              </View>
            </View>
          </View>
        )}
        ListFooterComponent={gap(null, rows.length)}
      />
    </View>
  );
}

export default whenLoaded(ChooseSpotScreen);
