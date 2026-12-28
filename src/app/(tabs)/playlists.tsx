import { router } from 'expo-router';
import { AccessHelp } from '../../components/AccessHelp';
import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { useFieldInView } from '../../components/Keyboard';
import { ManageTags } from '../../components/ManageTags';
import { Banner, Chip, colors, Field, styles } from '../../components/ui';
import { UndoBar } from '../../components/UndoBar';
import { useData } from '../../state/data';
import { useDuplicates } from '../../state/duplicates';

export default function PlaylistsScreen() {
  const data = useData();
  const { summary } = useDuplicates();
  const inView = useFieldInView();
  const [query, setQuery] = useState('');
  const [onlyMine, setOnlyMine] = useState(true);
  const [sort, setSort] = useState<'size' | 'added' | 'title'>('size');

  const isMine = data.isMine;
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = data.playlists.filter((p) => (!onlyMine || isMine(p)) && (!q || p.name.toLowerCase().includes(q)));
    const byTitle = (a: (typeof out)[number], b: (typeof out)[number]) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    if (sort === 'title') out.sort(byTitle);
    else if (sort === 'size') out.sort((a, b) => b.trackCount - a.trackCount || byTitle(a, b));
    else out.sort((a, b) => (data.lastAdded[b.id] ?? -1) - (data.lastAdded[a.id] ?? -1) || byTitle(a, b));
    return out;
  }, [data.playlists, data.lastAdded, query, onlyMine, sort, isMine]);

  // "Last added" needs one look-up per playlist; only done when that order is chosen.
  useEffect(() => {
    if (sort === 'added')
      data.loadLastAdded(
        data.playlists
          .filter((p) => (!onlyMine || data.isMine(p)) && data.canReadSongs(p.id) !== false)
          .map((p) => p.id),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort, onlyMine, data.playlists]);
  const addedLoading =
    sort === 'added' && list.some((p) => data.canReadSongs(p.id) !== false && !(p.id in data.lastAdded));

  const header = (
    <View style={{ gap: 10 }}>
      {data.playlistsError ? (
        data.playlistsErrorStatus === 403 ? (
          <AccessHelp detail={data.playlistsError} />
        ) : (
          <Banner text={data.playlistsError} color={colors.danger} />
        )
      ) : null}
      <Field placeholder="Search playlists" value={query} onChangeText={setQuery} />
      <View style={styles.wrap}>
        <Chip label="Only my playlists" selected={onlyMine} onPress={() => setOnlyMine((v) => !v)} />
      </View>
      <View style={[styles.row, { flexWrap: 'wrap' }]}>
        <Text style={styles.muted}>Sort:</Text>
        {(
          [
            ['size', 'Size'],
            ['added', 'Last added'],
            ['title', 'Title'],
          ] as const
        ).map(([k, label]) => (
          <Chip key={k} label={label} selected={sort === k} onPress={() => setSort(k)} />
        ))}
      </View>
      {addedLoading ? <Text style={styles.muted}>Looking up when songs were last added…</Text> : null}
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/new-songs')}
        style={({ pressed }) => [
          styles.card,
          { borderWidth: 1, borderColor: colors.border, gap: 2, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <View style={styles.row}>
          <Text style={[styles.text, { flex: 1, fontWeight: '600' }]}>Find new songs</Text>
          <Text style={styles.muted}>›</Text>
        </View>
        <Text style={styles.muted}>Listen through another playlist and add what you don’t have yet.</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/duplicates')}
        style={({ pressed }) => [
          styles.card,
          { borderWidth: 1, borderColor: colors.border, gap: 2, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <View style={styles.row}>
          <Text style={[styles.text, { flex: 1, fontWeight: '600' }]}>Duplicate songs</Text>
          <Text style={styles.muted}>›</Text>
        </View>
        {!summary ? (
          <Text style={styles.muted}>Find the same recording more than once, also from different albums.</Text>
        ) : summary.inside + summary.across + summary.unsure === 0 ? (
          <Text style={styles.muted}>None found</Text>
        ) : (
          <Text style={styles.muted}>
            <Text style={summary.inside ? { color: colors.warn } : null}>{summary.inside} inside a playlist</Text> ·{' '}
            {summary.across} across playlists · {summary.unsure} not sure
          </Text>
        )}
      </Pressable>
      <Text style={styles.muted}>Tap a playlist to see its songs, tag them and set their tempos.</Text>
    </View>
  );

  return (
    <View style={styles.screen}>
      <FlatList
        {...inView}
        contentContainerStyle={styles.content}
        data={list}
        keyExtractor={(p) => p.id}
        ListHeaderComponent={header}
        refreshControl={
          <RefreshControl
            refreshing={data.playlistsLoading}
            onRefresh={data.refreshPlaylists}
            tintColor={colors.accent}
          />
        }
        ListEmptyComponent={
          <Text style={styles.muted}>
            {data.playlistsLoading ? 'Loading playlists…' : 'No playlists found. Pull down to reload.'}
          </Text>
        }
        ListFooterComponent={<ManageTags />}
        renderItem={({ item }) => {
          const readable = data.canReadSongs(item.id);
          return (
            <Pressable
              onPress={() => readable !== false && router.push(`/bpm/${item.id}`)}
              style={({ pressed }) => [styles.card, { opacity: pressed ? 0.7 : 1 }]}
            >
              <View style={styles.row}>
                <Text style={[styles.text, { flex: 1, fontWeight: '600' }]}>{item.name}</Text>
                <Text style={styles.muted}>
                  {sort === 'added' && data.lastAdded[item.id]
                    ? `${new Date(data.lastAdded[item.id]).toLocaleDateString()} · `
                    : ''}
                  {item.trackCount} songs {readable !== false ? '›' : ''}
                </Text>
              </View>
              {data.isMine(item) ? null : <Text style={styles.muted}>by {item.ownerName}</Text>}
              {summary?.perPlaylist[item.id] ? (
                <Text style={[styles.muted, { color: colors.warn }]}>
                  {summary.perPlaylist[item.id]} duplicate{summary.perPlaylist[item.id] === 1 ? '' : 's'}
                </Text>
              ) : null}
              {readable === false ? (
                <Text style={[styles.muted, { color: colors.warn }]}>
                  Spotify does not let the app read the songs of this playlist.
                </Text>
              ) : null}
            </Pressable>
          );
        }}
      />
      <UndoBar />
    </View>
  );
}
