import { router } from 'expo-router';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { Badge, Banner, Button, Chip, colors, Field, IconButton, SectionTitle, styles } from '../components/ui';
import { allItems } from '../engine/party';
import { isUsed, addKeys } from '../engine/songKey';
import {
  highlight,
  indexSongs,
  nameFits,
  searchSongs,
  searchWords,
  type FoundSong,
  type SongIndex,
} from '../engine/songSearch';
import type { Track } from '../engine/types';
import { SpotifyError, type PlaylistInfo } from '../lib/spotify';
import { useAuth } from '../state/auth';
import { useData, useLibraryStatus } from '../state/data';
import { UndoBar } from '../components/UndoBar';
import { useParty } from '../state/party';
import { formatMs, formatWhen } from '../lib/format';
import { BpmPrefix } from '../components/Bpm';

type Mode = 'spotify' | 'playlists';

export default function AddSongsScreen() {
  const [mode, setMode] = useState<Mode>('spotify');
  // Kept when switching between the two, and while a playlist is open.
  const [query, setQuery] = useState('');
  // Songs added on this screen: counted from the party, so an undo takes them off again.
  const { party } = useParty();
  const [startLen] = useState(party.manual.length);
  const added = Math.max(0, party.manual.length - startLen);
  const [playlist, setPlaylist] = useState<PlaylistInfo | null>(null);
  const { library } = useData();
  const songs = useMySongs();
  // Here rather than in the rows, which come and go while scrolling.
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const search = { query, setQuery, songs, done, onAdd: (uri: string) => setDone((d) => new Set(d).add(uri)) };

  useEffect(() => void library.check(OPEN_GAP_MS), [library]);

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
          {mode === 'spotify' ? <SpotifySearch {...search} /> : <MyPlaylists {...search} onPick={setPlaylist} />}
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

/** Opening this screen looks for changed playlists, unless that was done just now. */
const OPEN_GAP_MS = 10_000;
/** While playlists are being read, the search takes in their songs this often. */
const COLLECT_MS = 500;

interface MySongs {
  index: SongIndex;
  /** How many playlists the songs come from. */
  playlists: number;
}

/** The songs at hand of all the user's playlists, for searching. Null until they are collected. */
function useMySongs(): MySongs | null {
  const { library, playlists } = useData();
  const { version } = useLibraryStatus();
  const [songs, setSongs] = useState<MySongs | null>(null);
  const latest = useRef(playlists);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const collected = useRef(false);
  const gone = useRef(false);
  useEffect(() => {
    latest.current = playlists;
    // One that waits already takes this change in as well.
    timer.current ??= setTimeout(
      async () => {
        timer.current = null;
        const lists = latest.current;
        const known = await library.allKnown(lists.map((p) => p.id));
        if (gone.current) return;
        collected.current ||= known.size > 0;
        const index = indexSongs(lists.flatMap((p) => (known.has(p.id) ? { id: p.id, tracks: known.get(p.id)! } : [])));
        setSongs({ index, playlists: known.size });
      },
      collected.current ? COLLECT_MS : 0,
    );
  }, [library, playlists, version]);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, []);
  return songs;
}

function useInParty() {
  const { party } = useParty();
  return useMemo(() => {
    const used = new Set<string>();
    for (const i of allItems(party)) addKeys(i.track, used);
    return (t: Track) => isUsed(t, used);
  }, [party]);
}

/** "+" adds the song to the end of the manual list, then it says "✓ Added" (until an undo). */
function AddButton({ track, inParty, done, onAdd }: { track: Track; inParty: boolean } & Adding) {
  const { addSong } = useParty();
  if (done.has(track.uri) && inParty) return <Text style={{ color: colors.accent, fontWeight: '600' }}>✓ Added</Text>;
  return (
    <IconButton
      label="+"
      onPress={() => {
        addSong(track);
        onAdd(track.uri);
      }}
    />
  );
}

interface Adding {
  /** Songs added on this screen (URIs). */
  done: ReadonlySet<string>;
  onAdd: (uri: string) => void;
}

interface SearchProps extends Adding {
  query: string;
  setQuery: (q: string) => void;
  songs: MySongs | null;
}

function SpotifySearch({ query, setQuery, songs, ...adding }: SearchProps) {
  const { client } = useAuth();
  const { library } = useData();
  const inParty = useInParty();
  const [results, setResults] = useState<Track[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const q = query.trim();
    const id = ++seq.current;
    if (!q) {
      setResults([]);
      setLoading(false);
      setError(null);
      return;
    }
    const t = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        // Spotify returns at most 10 results per request: fetch three pages.
        const pages = await Promise.all([0, 10, 20].map((o) => client.searchTracks(q, o)));
        if (id === seq.current) {
          const seen = new Set<string>();
          setOffline(false);
          setResults(pages.flat().filter((t) => !seen.has(t.uri) && !!seen.add(t.uri)));
        }
      } catch (e) {
        if (id !== seq.current) return;
        const noConnection = e instanceof SpotifyError && e.status === 0;
        setOffline(noConnection);
        if (!noConnection) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (id === seq.current) setLoading(false);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [query, client]);

  const mine = useFound(offline ? songs : null, query);
  const saves = library.getStatus().saves;
  const header = (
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
      {offline && query.trim() ? (
        <>
          <Banner
            text={`No internet, so Spotify can't be searched. These are the songs ${saves ? 'saved on this phone' : 'loaded before'}.`}
          />
          <SectionTitle>{`From my playlists · ${mine.length}`}</SectionTitle>
        </>
      ) : null}
    </View>
  );
  if (offline)
    return (
      <FlatList
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        data={mine}
        keyExtractor={(s) => s.track.uri}
        ListHeaderComponent={header}
        renderItem={({ item }) => <MySongRow song={item} query={query} inParty={inParty(item.track)} {...adding} />}
      />
    );
  return (
    <FlatList
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      data={results}
      keyExtractor={(t) => t.uri}
      ListHeaderComponent={header}
      renderItem={({ item }) => (
        <SongRow
          track={item}
          inParty={inParty(item)}
          right={<AddButton track={item} inParty={inParty(item)} {...adding} />}
        />
      )}
    />
  );
}

/** The songs found; typing stays smooth, as the list may follow a moment later. */
function useFound(songs: MySongs | null, query: string): FoundSong[] {
  const q = useDeferredValue(query);
  return useMemo(() => (songs ? searchSongs(songs.index, q) : []), [songs, q]);
}

type Row = { kind: 'title'; text: string } | { kind: 'song'; song: FoundSong } | { kind: 'playlist'; p: PlaylistInfo };

function MyPlaylists({
  query,
  setQuery,
  songs,
  onPick,
  ...adding
}: SearchProps & { onPick: (p: PlaylistInfo) => void }) {
  const { playlists, library } = useData();
  const inParty = useInParty();
  // Where nothing is saved (web), the songs are loaded now.
  useEffect(() => library.loadAll(), [library]);

  const found = useFound(songs, query);
  const typed = searchWords(query).length > 0;
  const rows = useMemo<Row[]>(() => {
    const fitting = playlists.filter((p) => nameFits(p.name, query)).map((p) => ({ kind: 'playlist' as const, p }));
    if (!typed) return fitting;
    return [
      { kind: 'title', text: `Songs · ${found.length}` },
      ...found.map((song) => ({ kind: 'song' as const, song })),
      ...(fitting.length ? [{ kind: 'title' as const, text: `Playlists · ${fitting.length}` }, ...fitting] : []),
    ];
  }, [playlists, query, typed, found]);

  return (
    <FlatList
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      data={rows}
      keyExtractor={(r) => (r.kind === 'title' ? r.text : r.kind === 'song' ? r.song.track.uri : r.p.id)}
      ListHeaderComponent={
        <View style={{ gap: 8 }}>
          <Field
            placeholder="Search songs, artists or playlists"
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
          />
          <LibraryInfo songs={songs} />
        </View>
      }
      renderItem={({ item }) =>
        item.kind === 'title' ? (
          <SectionTitle>{item.text}</SectionTitle>
        ) : item.kind === 'song' ? (
          <MySongRow song={item.song} query={query} inParty={inParty(item.song.track)} {...adding} />
        ) : (
          <Pressable
            onPress={() => onPick(item.p)}
            style={({ pressed }) => [styles.card, { opacity: pressed ? 0.7 : 1 }]}
          >
            <View style={styles.row}>
              <Text style={[styles.text, { flex: 1, fontWeight: '600' }]}>{item.p.name}</Text>
              <Text style={styles.muted}>{item.p.trackCount} ›</Text>
            </View>
          </Pressable>
        )
      }
    />
  );
}

const count = (n: number, word: string) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;

/** How many songs can be searched and how up to date they are. */
function LibraryInfo({ songs }: { songs: MySongs | null }) {
  const { library } = useData();
  const { checking, progress, checkedAt, error, missing, saves } = useLibraryStatus();
  const busy = checking || !!progress;
  const n = missing;
  return (
    <View style={{ gap: 8 }}>
      <View>
        {songs ? (
          <Text style={styles.muted}>
            {count(songs.index.length, 'song')} in {count(songs.playlists, 'playlist')}
          </Text>
        ) : null}
        <Text style={styles.muted}>
          {progress
            ? `Loading playlists from Spotify: ${progress.done} of ${progress.total}…`
            : checking
              ? 'Checking with Spotify…'
              : checkedAt
                ? `Checked with Spotify ${formatWhen(checkedAt)}`
                : 'Not fully checked with Spotify yet'}
        </Text>
      </View>
      {n > 0 && !busy ? (
        <View style={[styles.banner, { borderColor: colors.warn, backgroundColor: colors.warn + '22' }]}>
          <Text style={[styles.bannerText, { color: colors.warn }]}>
            {`${n === 1 ? '1 playlist isn’t' : `${n} playlists aren’t`} ${saves ? 'saved on this phone' : 'loaded'} yet, so ${n === 1 ? 'its' : 'their'} songs can’t be found.`}
            {error ? ` ${error instanceof Error ? error.message : String(error)}` : ''}
          </Text>
          <Button small title="Load now" onPress={() => void library.check()} />
        </View>
      ) : null}
    </View>
  );
}

/** A song from the user's playlists: with its tags and the playlists it is in. */
function MySongRow({ song, query, inParty, ...adding }: { song: FoundSong; query: string; inParty: boolean } & Adding) {
  const data = useData();
  const { track, playlistIds } = song;
  return (
    <SongRow
      track={track}
      inParty={inParty}
      title={highlight(track.name, query).map((p, i) => (
        <Text key={i} style={p.hit ? { color: colors.accent, fontWeight: '700' } : null}>
          {p.text}
        </Text>
      ))}
      detail={[...data.tagsOf(track), track.artists.join(', ')].join(' · ')}
      below={`in ${playlistIds.map(data.playlistName).join(', ')}`}
      right={<AddButton track={track} inParty={inParty} {...adding} />}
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
  const { version } = useLibraryStatus();
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  /** Selected track URIs in the order they were tapped. */
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    data.getPool(playlist.id).then(
      (songs) => {
        setTracks(songs);
        setError(null);
      },
      (e) => setError(e instanceof Error ? e.message : String(e)),
    );
    // Also when a check brought changes; the songs selected stay selected.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlist.id, version]);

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
  title = track.name,
  detail = track.artists.join(', ') + (track.album ? ` · ${track.album}` : ''),
  below,
  left,
  right,
}: {
  track: Track;
  inParty: boolean;
  title?: React.ReactNode;
  detail?: string;
  below?: string;
  left?: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <View style={[styles.row, { minHeight: 58, borderBottomWidth: 1, borderBottomColor: colors.divider, gap: 12 }]}>
      {left}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={[styles.text, { fontWeight: '500' }]}>
          {title}
        </Text>
        <Text numberOfLines={1} style={styles.muted}>
          <BpmPrefix track={track} />
          {detail}
        </Text>
        {below ? (
          <Text numberOfLines={1} style={styles.muted}>
            {below}
          </Text>
        ) : null}
      </View>
      {inParty ? <Badge label="IN PARTY" color={colors.auto} /> : null}
      <Text style={styles.muted}>{formatMs(track.durationMs)}</Text>
      {right}
    </View>
  );
}
