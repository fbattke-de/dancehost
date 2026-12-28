import { router } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { Badge, Button, Chip, colors, Field, IconButton, styles } from '../components/ui';
import { allItems } from '../engine/party';
import { isUsed, addKeys } from '../engine/songKey';
import type { Track } from '../engine/types';
import type { PlaylistInfo } from '../lib/spotify';
import { useAuth } from '../state/auth';
import { useData } from '../state/data';
import { UndoBar } from '../components/UndoBar';
import { useParty } from '../state/party';
import { formatMs } from '../lib/format';
import { BpmPrefix } from '../components/Bpm';

type Mode = 'spotify' | 'playlists';

export default function AddSongsScreen() {
  const [mode, setMode] = useState<Mode>('spotify');
  // Songs added on this screen: counted from the party, so an undo takes them off again.
  const { party } = useParty();
  const [startLen] = useState(party.manual.length);
  const added = Math.max(0, party.manual.length - startLen);
  const [playlist, setPlaylist] = useState<PlaylistInfo | null>(null);

  return (
    <View style={styles.screen}>
      {playlist ? (
        <PlaylistSongs playlist={playlist} onBack={() => setPlaylist(null)} onAdded={() => undefined} />
      ) : (
        <>
          <View style={[styles.row, { paddingHorizontal: 16, paddingTop: 12 }]}>
            <Chip label="All of Spotify" selected={mode === 'spotify'} onPress={() => setMode('spotify')} />
            <Chip label="My playlists" selected={mode === 'playlists'} onPress={() => setMode('playlists')} />
          </View>
          {mode === 'spotify' ? <SpotifySearch onAdded={() => undefined} /> : <PlaylistList onPick={setPlaylist} />}
        </>
      )}
      <View
        style={[
          styles.row,
          { padding: 16, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.divider },
        ]}
      >
        <Text style={[styles.muted, { flex: 1 }]}>
          {added === 0 ? 'Songs go to the end of the manual list.' : `${added} added to the end of the manual list`}
        </Text>
        <Button title="Done" onPress={() => router.back()} />
      </View>
      <UndoBar bottom={76} />
    </View>
  );
}

function useInParty() {
  const { party } = useParty();
  return useMemo(() => {
    const used = new Set<string>();
    for (const i of allItems(party)) addKeys(i.track, used);
    return (t: Track) => isUsed(t, used);
  }, [party]);
}

function SpotifySearch({ onAdded }: { onAdded: () => void }) {
  const { client } = useAuth();
  const { addSong } = useParty();
  const inParty = useInParty();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Track[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const seq = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      return;
    }
    const id = ++seq.current;
    const t = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        // Spotify returns at most 10 results per request: fetch three pages.
        const pages = await Promise.all([0, 10, 20].map((o) => client.searchTracks(q, o)));
        if (id === seq.current) {
          const seen = new Set<string>();
          setResults(pages.flat().filter((t) => !seen.has(t.uri) && !!seen.add(t.uri)));
        }
      } catch (e) {
        if (id === seq.current) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (id === seq.current) setLoading(false);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [query, client]);

  return (
    <FlatList
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      data={results}
      keyExtractor={(t, i) => t.uri + i}
      ListHeaderComponent={
        <View style={{ gap: 8 }}>
          <Field
            placeholder="Search songs or artists"
            value={query}
            onChangeText={setQuery}
            autoFocus
            autoCorrect={false}
          />
          {loading ? <ActivityIndicator color={colors.accent} /> : null}
          {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
        </View>
      }
      renderItem={({ item }) => (
        <SongRow
          track={item}
          inParty={inParty(item)}
          right={
            done.has(item.uri) && inParty(item) ? (
              <Text style={{ color: colors.accent, fontWeight: '600' }}>✓ Added</Text>
            ) : (
              <IconButton
                label="+"
                onPress={() => {
                  addSong(item);
                  setDone((d) => new Set(d).add(item.uri));
                  onAdded();
                }}
              />
            )
          }
        />
      )}
    />
  );
}

function PlaylistList({ onPick }: { onPick: (p: PlaylistInfo) => void }) {
  const data = useData();
  const [query, setQuery] = useState('');
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.playlists.filter((p) => !q || p.name.toLowerCase().includes(q));
  }, [data.playlists, query]);

  return (
    <FlatList
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      data={list}
      keyExtractor={(p) => p.id}
      ListHeaderComponent={
        <View style={{ gap: 8 }}>
          <Field placeholder="Search playlists" value={query} onChangeText={setQuery} />
        </View>
      }
      renderItem={({ item }) => (
        <Pressable onPress={() => onPick(item)} style={({ pressed }) => [styles.card, { opacity: pressed ? 0.7 : 1 }]}>
          <View style={styles.row}>
            <Text style={[styles.text, { flex: 1, fontWeight: '600' }]}>{item.name}</Text>
            <Text style={styles.muted}>{item.trackCount} ›</Text>
          </View>
        </Pressable>
      )}
    />
  );
}

function PlaylistSongs({
  playlist,
  onBack,
  onAdded,
}: {
  playlist: PlaylistInfo;
  onBack: () => void;
  onAdded: (n: number) => void;
}) {
  const data = useData();
  const { addSong } = useParty();
  const inParty = useInParty();
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  /** Selected track URIs in the order they were tapped. */
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    data.getPool(playlist.id).then(setTracks, (e) => setError(e instanceof Error ? e.message : String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlist.id]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (tracks ?? []).filter(
      (t) => !q || t.name.toLowerCase().includes(q) || t.artists.some((a) => a.toLowerCase().includes(q)),
    );
  }, [tracks, query]);

  const toggle = (uri: string) => setSelected((s) => (s.includes(uri) ? s.filter((x) => x !== uri) : [...s, uri]));

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        data={shown}
        keyExtractor={(t, i) => t.uri + i}
        ListHeaderComponent={
          <View style={{ gap: 8 }}>
            <View style={styles.row}>
              <IconButton label="‹" onPress={onBack} />
              <Text style={[styles.title, { flex: 1 }]} numberOfLines={1}>
                {playlist.name}
              </Text>
            </View>
            <View style={styles.wrap}>
              <Text style={styles.muted}>{playlist.trackCount} songs</Text>
            </View>
            <Field placeholder="Search in this playlist" value={query} onChangeText={setQuery} />
            <View style={styles.row}>
              <Text style={[styles.muted, { flex: 1 }]}>{selected.length} selected</Text>
              <Button
                small
                kind="ghost"
                title={selected.length === shown.length && shown.length > 0 ? 'Select none' : 'Select all'}
                onPress={() => setSelected(selected.length === shown.length ? [] : shown.map((t) => t.uri))}
              />
            </View>
            {error ? (
              <Text style={{ color: colors.danger }}>
                {data.canReadSongs(playlist.id) === false
                  ? 'Spotify does not let the app read the songs of this playlist.'
                  : error}
              </Text>
            ) : null}
            {!tracks && !error ? <ActivityIndicator color={colors.accent} /> : null}
          </View>
        }
        renderItem={({ item }) => {
          const n = selected.indexOf(item.uri);
          return (
            <Pressable onPress={() => toggle(item.uri)}>
              <SongRow
                track={item}
                inParty={inParty(item)}
                left={
                  <View
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 6,
                      borderWidth: 2,
                      borderColor: n >= 0 ? colors.accent : colors.border,
                      backgroundColor: n >= 0 ? colors.accent : 'transparent',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {n >= 0 ? (
                      <Text style={{ color: colors.accentText, fontSize: 12, fontWeight: '800' }}>{n + 1}</Text>
                    ) : null}
                  </View>
                }
              />
            </Pressable>
          );
        }}
      />
      <View style={{ paddingHorizontal: 16, paddingTop: 8, gap: 4 }}>
        <Button
          title={`Add ${selected.length} song${selected.length === 1 ? '' : 's'} to manual list`}
          disabled={selected.length === 0}
          onPress={() => {
            const byUri = new Map((tracks ?? []).map((t) => [t.uri, t]));
            const group = String(Date.now());
            for (const uri of selected) {
              const t = byUri.get(uri);
              if (t) addSong(t, group);
            }
            onAdded(selected.length);
            setSelected([]);
            onBack();
          }}
        />
        <Text style={[styles.muted, { textAlign: 'center' }]}>Added in the order you selected them</Text>
      </View>
    </View>
  );
}

function SongRow({
  track,
  inParty,
  left,
  right,
}: {
  track: Track;
  inParty: boolean;
  left?: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <View style={[styles.row, { minHeight: 58, borderBottomWidth: 1, borderBottomColor: colors.divider, gap: 12 }]}>
      {left}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={[styles.text, { fontWeight: '500' }]}>
          {track.name}
        </Text>
        <Text numberOfLines={1} style={styles.muted}>
          <BpmPrefix track={track} />
          {track.artists.join(', ')}
          {track.album ? ` · ${track.album}` : ''}
        </Text>
      </View>
      {inParty ? <Badge label="IN PARTY" color={colors.auto} /> : null}
      <Text style={styles.muted}>{formatMs(track.durationMs)}</Text>
      {right}
    </View>
  );
}
