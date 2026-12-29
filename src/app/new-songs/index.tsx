import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { PlaylistPicker } from '../../components/PlaylistPicker';
import { Banner, Button, colors, notify, SectionTitle, styles } from '../../components/ui';
import { UndoBar } from '../../components/UndoBar';
import { songsToCheck } from '../../engine/newSongs';
import type { PlaylistInfo } from '../../lib/spotify';
import { useData } from '../../state/data';
import { useNewSongs } from '../../state/newSongs';

/** For the browser only, where the knob is green otherwise. */
const webSwitch = (Platform.OS === 'web' ? { activeThumbColor: '#fff' } : {}) as object;
const songs = (n: number) => `${n} song${n === 1 ? '' : 's'}`;

function Playlist({ playlist, onPress }: { playlist: PlaylistInfo | null; onPress: () => void }) {
  const data = useData();
  if (!playlist)
    return (
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [
          styles.card,
          styles.row,
          { minHeight: 72, borderWidth: 1, borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <Text style={[styles.text, { flex: 1, fontWeight: '600' }]}>Choose a playlist</Text>
        <Text style={styles.muted}>›</Text>
      </Pressable>
    );
  const own = playlist.ownerId ? playlist.ownerId === data.myUserId : data.isMine(playlist);
  return (
    <View style={[styles.card, styles.row, { gap: 12 }]}>
      <Image
        source={playlist.imageUrl ? { uri: playlist.imageUrl } : undefined}
        style={{ width: 48, height: 48, borderRadius: 6, backgroundColor: colors.cardAlt }}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={2} style={[styles.text, { fontWeight: '600' }]}>
          {playlist.name}
        </Text>
        <Text numberOfLines={1} style={styles.muted}>
          {own ? 'my playlist' : `by ${playlist.ownerName}`} · {songs(playlist.trackCount)}
        </Text>
      </View>
      <TextLink title="Change" onPress={onPress} />
    </View>
  );
}

function TextLink({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={10}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => ({ paddingVertical: 4, opacity: disabled ? 0.4 : pressed ? 0.6 : 1 })}
    >
      <Text style={{ color: colors.auto, fontSize: 14, fontWeight: '600' }}>{title}</Text>
    </Pressable>
  );
}

function Option({
  label,
  value,
  onChange,
  line,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  line?: boolean;
}) {
  return (
    <View
      style={[
        styles.row,
        { minHeight: 48, paddingVertical: 4 },
        line && { borderTopWidth: 1, borderTopColor: colors.divider },
      ]}
    >
      <Text style={[styles.text, { flex: 1 }]}>{label}</Text>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ true: colors.accent, false: colors.border }}
        {...webSwitch}
      />
    </View>
  );
}

/** Find new songs: which playlist to listen to, which one to add to, and how many songs are new. */
export default function NewSongsScreen() {
  const ns = useNewSongs();
  const { source, target, found, waiting } = ns;
  const [picking, setPicking] = useState<'source' | 'target' | null>(null);
  const [goOn, setGoOn] = useState(true);
  const [skipped, setSkipped] = useState(false);

  // Playlists chosen later are read by themselves.
  useEffect(() => {
    ns.read();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const view = found?.view;
  const canGoOn = !!view?.done;
  const options = { goOn: goOn && canGoOn, skipped };
  const count = found ? songsToCheck(found.comparison, found.view, options).length : 0;
  const total = found
    ? found.view.done + songsToCheck(found.comparison, found.view, { goOn: true, skipped }).length
    : 0;
  const before = !view ? 0 : options.skipped && options.goOn ? view.skippedAfter.length : view.skipped.length;
  const unplayable = found?.comparison.unplayable ?? 0;

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 90 }]}>
        <SectionTitle>Listen to</SectionTitle>
        <Playlist playlist={source} onPress={() => setPicking('source')} />
        <SectionTitle>Add to</SectionTitle>
        <Playlist playlist={target} onPress={() => setPicking('target')} />

        {ns.error ? (
          <>
            <Banner text={ns.error} color={colors.danger} />
            <Button kind="secondary" title="Try again" onPress={() => ns.read(true)} />
          </>
        ) : ns.reading && !found ? (
          <View style={[styles.card, styles.row, { padding: 16, marginTop: 6 }]}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.muted}>Comparing the songs…</Text>
          </View>
        ) : view && target ? (
          <>
            <View style={[styles.card, { padding: 16, marginTop: 6 }]}>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Text
                  style={{ color: count ? colors.ok : colors.muted, fontSize: 36, lineHeight: 42, fontWeight: '700' }}
                >
                  {count}
                </Text>
                <View style={{ flex: 1, paddingTop: 15 }}>
                  <Text style={[styles.text, { fontSize: 17, lineHeight: 22, fontWeight: '600' }]}>
                    {count === 1 ? 'new song to check' : 'new songs to check'}
                  </Text>
                  {before ? (
                    <Text style={[styles.muted, { fontSize: 14 }]}>
                      {skipped ? `(${before} of them skipped previously)` : `(${before} already skipped previously)`}
                    </Text>
                  ) : null}
                  {view.putBack.size ? (
                    <Text style={[styles.muted, { fontSize: 14, color: colors.ok }]}>
                      Includes {view.putBack.size} you put back
                    </Text>
                  ) : null}
                </View>
              </View>
              {view.left.length || view.putBack.size ? (
                <View style={styles.row}>
                  <Text style={[styles.muted, { flex: 1 }]}>
                    {view.left.length} {view.left.length === 1 ? 'is' : 'are'} already in {target.name} and{' '}
                    {view.left.length === 1 ? 'is' : 'are'} left out
                  </Text>
                  <TextLink title="Show" onPress={() => router.push('/new-songs/already')} />
                </View>
              ) : null}
              {unplayable ? (
                <Text style={styles.muted}>
                  {unplayable} can’t be played in your country and {unplayable === 1 ? 'is' : 'are'} left out
                </Text>
              ) : null}
              {waiting ? (
                <View style={styles.row}>
                  <Text style={[styles.muted, { flex: 1, color: colors.warn }]}>
                    {songs(waiting)} chosen, but not added yet
                  </Text>
                  <TextLink
                    title={ns.ending ? 'Adding…' : 'Add now'}
                    disabled={ns.ending}
                    onPress={() =>
                      void ns.end().then(
                        () => router.push('/new-songs/added'),
                        (e) =>
                          notify(
                            'Could not add the songs',
                            `${e instanceof Error ? e.message : String(e)}\n\nYour choices are kept. Try again.`,
                          ),
                      )
                    }
                  />
                </View>
              ) : null}
            </View>

            {canGoOn || view.skipped.length ? (
              <>
                <SectionTitle>Options</SectionTitle>
                <View style={[styles.card, { paddingHorizontal: 16, paddingVertical: 4, gap: 0 }]}>
                  {canGoOn ? (
                    <Option
                      label={`Continue from where I left off (${view.done}/${total})`}
                      value={goOn}
                      onChange={setGoOn}
                    />
                  ) : null}
                  {view.skipped.length ? (
                    <Option label="Include previously skipped" value={skipped} onChange={setSkipped} line={canGoOn} />
                  ) : null}
                </View>
              </>
            ) : null}

            <Button
              title={options.goOn ? 'Continue listening' : 'Start listening'}
              style={{ marginTop: 4, paddingVertical: 16 }}
              disabled={!count || ns.ending}
              onPress={() => {
                ns.start(options);
                router.push('/new-songs/listen');
              }}
            />
            <Text style={[styles.muted, { textAlign: 'center' }]}>
              Songs jump in at {ns.fromStart ? 'the start' : '25%'}. Nothing is added until you end.
            </Text>
          </>
        ) : (
          <Text style={styles.muted}>
            Choose a playlist to listen to and one of yours to add to. You then hear only the songs you don’t have yet.
          </Text>
        )}
      </ScrollView>
      <UndoBar />

      {picking ? (
        <PlaylistPicker
          key={picking}
          visible
          title={picking === 'source' ? 'Listen to' : 'Add to'}
          exclude={[picking === 'source' ? target?.id : source?.id].filter((x) => x !== undefined)}
          only={picking === 'target' ? ns.canAddTo : undefined}
          links={picking === 'source'}
          onPick={(p) => {
            (picking === 'source' ? ns.setSource : ns.setTarget)(p);
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      ) : null}
    </View>
  );
}
