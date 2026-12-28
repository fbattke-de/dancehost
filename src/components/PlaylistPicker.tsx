import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../state/auth';
import { useData } from '../state/data';
import { KeyboardSpace } from './Keyboard';
import { Badge, Button, Chip, colors, Field, styles } from './ui';
import { usePlaylistLink } from './usePlaylistLink';
import type { PlaylistInfo } from '../lib/spotify';

type Mode = 'library' | 'public';

/** Full-screen list to pick a playlist: the user's playlists, or a search of all public ones on Spotify. */
export function PlaylistPicker({
  visible,
  title,
  exclude = [],
  only,
  links = false,
  onPick,
  onClose,
}: {
  visible: boolean;
  title: string;
  exclude?: string[];
  /** Only these of the user's playlists; no public ones. */
  only?: (p: PlaylistInfo) => boolean;
  /** A pasted playlist link finds that playlist. */
  links?: boolean;
  onPick: (p: PlaylistInfo) => void;
  onClose: () => void;
}) {
  const data = useData();
  const [mode, setMode] = useState<Mode>('library');
  const [query, setQuery] = useState('');
  const link = usePlaylistLink(query, visible && links);
  const found = usePublicPlaylists(query, visible && mode === 'public' && !link.isLink);
  const linked = link.isLink ? link.playlists : null;

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all =
      linked ??
      (mode === 'public' ? found.results : data.playlists.filter((p) => !q || p.name.toLowerCase().includes(q)));
    return all.filter((p) => !exclude.includes(p.id) && (!only || only(p)));
  }, [mode, found.results, data.playlists, exclude, only, query, linked]);

  const empty = link.isLink
    ? (link.error ?? (link.loading ? 'Looking up the playlist…' : 'This playlist is already chosen as the other one.'))
    : mode === 'library'
      ? 'No playlists match.'
      : !query.trim()
        ? 'Type a name, for example a dance style. Playlists made by Spotify itself are left out, because their songs cannot be read.'
        : found.loading || found.error
          ? ''
          : 'No public playlists found.';

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <KeyboardSpace style={{ backgroundColor: colors.bg }}>
        <SafeAreaView style={styles.screen}>
          <View style={[styles.content, { paddingBottom: 0 }]}>
            <View style={styles.row}>
              <Text style={[styles.title, { flex: 1 }]}>{title}</Text>
              <Button title="Close" kind="ghost" small onPress={onClose} />
            </View>
            <View style={[styles.wrap, only && { display: 'none' }]}>
              <Chip label="My playlists" selected={mode === 'library'} onPress={() => setMode('library')} />
              <Chip label="Search public playlists" selected={mode === 'public'} onPress={() => setMode('public')} />
            </View>
            <Field
              placeholder={mode === 'public' ? 'Search public playlists on Spotify' : 'Search my playlists'}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
            />
            {links ? <Text style={styles.muted}>Or paste a playlist link from Spotify.</Text> : null}
            {mode === 'public' && found.loading ? <ActivityIndicator color={colors.accent} /> : null}
            {mode === 'public' && found.error ? <Text style={{ color: colors.danger }}>{found.error}</Text> : null}
          </View>
          <FlatList
            data={list}
            keyExtractor={(p) => p.id}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={empty ? <Text style={styles.muted}>{empty}</Text> : undefined}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => onPick(item)}
                style={({ pressed }) => [styles.card, { opacity: pressed ? 0.7 : 1 }]}
              >
                <View style={styles.row}>
                  <Text style={[styles.text, { flex: 1, fontWeight: '600' }]}>{item.name}</Text>
                  <Text style={styles.muted}>{item.trackCount} songs</Text>
                </View>
                {data.isMine(item) ? null : <Text style={styles.muted}>by {item.ownerName}</Text>}
                {data.canReadSongs(item.id) === false ? (
                  <View style={styles.wrap}>
                    <Badge label="SONGS NOT READABLE" color={colors.warn} />
                  </View>
                ) : null}
              </Pressable>
            )}
          />
        </SafeAreaView>
      </KeyboardSpace>
    </Modal>
  );
}

/** Searches Spotify's public playlists shortly after the user stops typing. */
function usePublicPlaylists(query: string, enabled: boolean) {
  const { client } = useAuth();
  const [results, setResults] = useState<PlaylistInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Number of the latest search: answers to earlier ones are ignored. */
  const seq = useRef(0);
  const q = query.trim();

  useEffect(() => {
    const id = ++seq.current;
    setError(null);
    if (!enabled || !q) {
      setResults([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        // Spotify returns at most 10 results per request: fetch three pages.
        const pages = await Promise.all([0, 10, 20].map((o) => client.searchPlaylists(q, o)));
        if (id !== seq.current) return;
        const seen = new Set<string>();
        setResults(pages.flat().filter((p) => !seen.has(p.id) && !!seen.add(p.id)));
      } catch (e) {
        if (id === seq.current) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (id === seq.current) setLoading(false);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [q, enabled, client]);

  return { results, loading, error };
}
