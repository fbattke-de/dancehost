import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { BpmPrefix } from '../components/Bpm';
import { Button, Chip, colors, Field, styles } from '../components/ui';
import { whenLoaded } from '../components/whenLoaded';
import { hasFilter, mixSongs, type GeneratorContext } from '../engine/generator';
import * as P from '../engine/party';
import { addKeys, isUsed, songKeys } from '../engine/songKey';
import type { Track } from '../engine/types';
import { formatMs } from '../lib/format';
import { buildContext } from '../state/context';
import { useData } from '../state/data';
import { useParty } from '../state/party';

type Choice = { track: Track; playlistId: string; entryIndex: number };

/** Each song once, A to Z. */
function songsOnce(list: Choice[]): Choice[] {
  const seen = new Set<string>();
  const out = list.filter(({ track }) => {
    if (isUsed(track, seen)) return false;
    addKeys(track, seen);
    return true;
  });
  return out.sort((a, b) => a.track.name.localeCompare(b.track.name, undefined, { sensitivity: 'base' }));
}

/** The user picks the song for one auto slot, from the mix that slot uses. */
function ChooseSongScreen() {
  const { key, tag: startTag } = useLocalSearchParams<{ key: string; tag?: string }>();
  const data = useData();
  const party = useParty();
  const s = party.party;
  const [ctx, setCtx] = useState<GeneratorContext | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [whole, setWhole] = useState(false);
  const [playlistId, setPlaylistId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState<string | null>(startTag || null);

  const item = s.auto.find((i) => i.key === key && !P.isSpread(i));
  const mixId = item?.rulesetId;
  const mix = data.rulesets.find((r) => r.id === mixId);
  useEffect(() => {
    if (!mixId) return;
    let gone = false;
    const nothing = () => undefined;
    void buildContext(data, { kind: 'ruleset', id: mixId }, nothing, nothing).then((r) => {
      if (gone) return;
      setCtx(r.ctx);
      setWarnings(r.warnings);
    });
    return () => {
      gone = true;
    };
    // Once per slot: the mix can't change while this screen is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mixId]);

  const lists = useMemo(() => {
    if (!ctx) return null;
    const of = (all: boolean) => mixSongs(ctx, mixId, all).filter((c) => !playlistId || c.playlistId === playlistId);
    return { fits: songsOnce(of(false)), whole: songsOnce(of(true)) };
  }, [ctx, mixId, playlistId]);
  /** Songs of the party: where they are in it. */
  const places = useMemo(() => {
    const m = new Map<string, string>();
    const mark = (list: typeof s.manual, text: (i: number) => string) =>
      list.forEach((x, i) => songKeys(x.track).forEach((k) => m.has(k) || m.set(k, text(i))));
    mark(P.upcomingItems(s), (i) => `spot ${i + 1}`);
    mark(s.manual.slice(0, P.currentIndex(s) + 1), () => 'played');
    return m;
  }, [s]);

  if (!item)
    return (
      <View style={[styles.screen, styles.content]}>
        <Stack.Screen options={{ title: 'Choose a song' }} />
        <Text style={styles.text}>This song is no longer among the auto songs.</Text>
        <Button title="Back to the party" onPress={() => router.back()} />
      </View>
    );

  const spot = P.upcomingItems(s).findIndex((i) => i.key === key) + 1;
  const playlists = [...new Set(mix?.entries.map((e) => e.playlistId))];
  const filtered = !!mix?.entries.some(hasFilter);
  const q = query.trim().toLowerCase();
  const songs = whole ? lists?.whole : lists?.fits;
  // The tags these songs have, in the order of the tag list, and the one chosen.
  const onSongs = new Set(songs?.flatMap((c) => data.tagsOf(c.track)));
  if (tag) onSongs.add(tag);
  const tags = [...data.tagCatalog.filter((t) => onSongs.delete(t)), ...onSongs];
  const shown = (tag ? songs?.filter((c) => data.tagsOf(c.track).includes(tag)) : songs)?.filter(
    ({ track: t }) => !q || t.name.toLowerCase().includes(q) || t.artists.some((a) => a.toLowerCase().includes(q)),
  );
  const count = (n?: number) => (n === undefined ? '' : ` · ${n}`);

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: `Choose for spot ${spot}` }} />
      <FlatList
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        data={shown ?? []}
        keyExtractor={(c) => c.track.uri}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <Text style={styles.muted}>
              Mix “{mix?.name ?? 'Deleted mix'}” · instead of {item.track.name}
            </Text>
            <Field placeholder="Search title or artist" value={query} onChangeText={setQuery} autoCorrect={false} />
            {filtered ? (
              <View style={styles.wrap}>
                <Chip
                  label={`Fits the mix${count(lists?.fits.length)}`}
                  selected={!whole}
                  onPress={() => setWhole(false)}
                />
                <Chip
                  label={`Whole playlists${count(lists?.whole.length)}`}
                  selected={whole}
                  onPress={() => setWhole(true)}
                />
              </View>
            ) : null}
            {playlists.length > 1 ? (
              <View style={styles.wrap}>
                <Chip label="All playlists" selected={!playlistId} onPress={() => setPlaylistId(null)} />
                {playlists.map((id) => (
                  <Chip
                    key={id}
                    label={data.playlistName(id)}
                    selected={playlistId === id}
                    onPress={() => setPlaylistId(id)}
                  />
                ))}
              </View>
            ) : null}
            {tags.length > 0 ? (
              <View style={styles.wrap}>
                <Chip label="All tags" selected={!tag} color={colors.auto} onPress={() => setTag(null)} />
                {tags.map((t) => (
                  <Chip
                    key={t}
                    label={t}
                    selected={tag === t}
                    color={colors.auto}
                    onPress={() => setTag(tag === t ? null : t)}
                  />
                ))}
              </View>
            ) : null}
            {warnings.map((w) => (
              <Text key={w} style={{ color: colors.warn, fontSize: 13 }}>
                {w}
              </Text>
            ))}
            {!mix ? (
              <Text style={styles.muted}>The mix of this spot was deleted, so there is nothing to choose from.</Text>
            ) : !shown ? (
              <ActivityIndicator color={colors.accent} />
            ) : shown.length === 0 ? (
              <Text style={styles.muted}>
                {q
                  ? `Nothing matches “${query.trim()}”.`
                  : tag
                    ? `No songs with the tag “${tag}” here.`
                    : 'No songs here.'}
              </Text>
            ) : null}
          </View>
        }
        renderItem={({ item: c }) => {
          const place = songKeys(c.track)
            .map((k) => places.get(k))
            .find(Boolean);
          return (
            <Pressable
              accessibilityRole="button"
              disabled={!!place}
              onPress={() => {
                void party.chooseAuto(item.key, c);
                router.back();
              }}
              style={({ pressed }) => [
                styles.row,
                {
                  minHeight: 54,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.divider,
                  opacity: place ? 0.45 : pressed ? 0.7 : 1,
                },
              ]}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[styles.text, { fontWeight: '500' }]}>
                  {c.track.name}
                </Text>
                <Text numberOfLines={1} style={styles.muted}>
                  <BpmPrefix track={c.track} />
                  {c.track.artists.join(', ')}
                  {playlists.length > 1 ? ` · ${data.playlistName(c.playlistId)}` : ''}
                </Text>
              </View>
              <Text style={styles.muted}>{place ?? formatMs(c.track.durationMs)}</Text>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

export default whenLoaded(ChooseSongScreen);
