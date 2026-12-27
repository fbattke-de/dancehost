import React, { useEffect, useRef, useState } from 'react';
import { FlatList, Image, Pressable, ScrollView, Text, View } from 'react-native';
import { Sheet } from '../components/Sheet';
import { Banner, Button, Chip, colors, confirm, Loading, notify, styles } from '../components/ui';
import { copiesIn, type Recording, type UnsurePair, type Version } from '../engine/duplicates';
import { formatMs } from '../lib/format';
import { useData } from '../state/data';
import { useDuplicates } from '../state/duplicates';
import { UndoBar } from '../components/UndoBar';
import { useParty } from '../state/party';

type Tab = 'inside' | 'across' | 'unsure';
type Row =
  | { kind: 'title'; key: string; text: string }
  | { kind: 'recording'; key: string; recording: Recording; playlistId?: string }
  | { kind: 'unsure'; key: string; pair: UnsurePair };
/** The song being cleaned up; playlistId: inside this playlist, otherwise across playlists. */
type Open = { recording: Recording; playlistId?: string };

const HINT: Record<Tab, string> = {
  inside: 'The same recording more than once inside one playlist. Tap a song to clean it up.',
  across: 'Recordings that are in several playlists. That is often intended.',
  unsure: 'These could be the same recording, or another take. Listen to compare, then answer.',
};
const NONE: Record<Tab, string> = {
  inside: 'No playlist has the same recording twice.',
  across: 'No recording is in more than one playlist.',
  unsure: 'Nothing to decide.',
};
const WHY: Record<Recording['by'], string> = {
  code: 'Same recording',
  title: 'Same title and length',
  answer: 'Same, you said',
};

/** ▶ starts a song from 25 %, ⏸ pauses it. Leaving the screen pauses what was started here. */
function useListen() {
  const party = useParty();
  const pb = party.playback;
  const started = useRef<string | null>(null);
  const playing = pb?.isPlaying ? (pb.trackUri ?? null) : null;
  const leave = useRef({ playing, pause: party.pause });
  useEffect(() => {
    leave.current = { playing, pause: party.pause };
  });
  useEffect(
    () => () => {
      if (started.current && started.current === leave.current.playing) void leave.current.pause();
    },
    [],
  );
  return {
    playing,
    toggle: ({ track }: Version) => {
      if (playing === track.uri) return void party.pause();
      started.current = track.uri;
      void party.playTrackAt(track.uri, Math.round(track.durationMs * 0.25));
    },
  };
}
type Listen = ReturnType<typeof useListen>;

function Copy({
  version,
  title,
  detail,
  listen,
  children,
}: {
  version: Version;
  title?: string;
  detail: string;
  listen?: Listen;
  children?: React.ReactNode;
}) {
  const { track } = version;
  const on = listen?.playing === track.uri;
  return (
    <View style={[styles.row, { gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.divider }]}>
      <Image
        source={track.imageUrl ? { uri: track.imageUrl } : undefined}
        style={{ width: 40, height: 40, borderRadius: 5, backgroundColor: colors.cardAlt }}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={2} style={styles.text}>
          {title ?? track.album ?? track.name}
        </Text>
        <Text style={styles.muted}>{[formatMs(track.durationMs), detail].filter(Boolean).join(' · ')}</Text>
      </View>
      {listen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={on ? 'Pause' : 'Listen'}
          hitSlop={4}
          onPress={() => listen.toggle(version)}
          style={({ pressed }) => ({
            width: 38,
            height: 38,
            borderRadius: 19,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: on ? colors.accent : colors.cardAlt,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text style={{ color: on ? colors.accentText : colors.text, fontSize: 14 }}>{on ? '❚❚' : '▶'}</Text>
        </Pressable>
      ) : null}
      {children}
    </View>
  );
}

function SongHead({ recording, note, color }: { recording: Recording; note: string; color: string }) {
  const { track } = recording.versions[0];
  return (
    <View style={[styles.row, { marginBottom: 4 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{track.name}</Text>
        <Text numberOfLines={1} style={styles.muted}>
          {track.artists.join(', ')}
        </Text>
      </View>
      <Text style={[styles.muted, { color, fontWeight: '600' }]}>{note}</Text>
    </View>
  );
}

export default function DuplicatesScreen() {
  const data = useData();
  const dup = useDuplicates();
  const listen = useListen();
  const [tab, setTab] = useState<Tab>('inside');
  const [open, setOpen] = useState<Open | null>(null);
  const [choosing, setChoosing] = useState(false);
  const { found, progress } = dup;

  // The first time since the app started: check right away, once the playlists are known.
  const ready = !found && !progress && !dup.error && dup.candidates.length > 0;
  useEffect(() => {
    if (ready) void dup.check(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const names = (v: Version) => [...new Set(v.playlistIds)].map(data.playlistName).join(', ');
  const times = (n: number) => (n === 2 ? 'twice' : `${n} times`);

  const rows: Row[] = [];
  if (found && tab === 'inside') {
    const ids = [...new Set(found.inside.map((i) => i.playlistId))];
    for (const id of ids) {
      const list = found.inside.filter((i) => i.playlistId === id);
      rows.push({ kind: 'title', key: id, text: `${data.playlistName(id)} · ${list.length}` });
      for (const { recording } of list)
        rows.push({ kind: 'recording', key: `${id}:${recording.key}`, recording, playlistId: id });
    }
  } else if (found && tab === 'across')
    for (const recording of found.across) rows.push({ kind: 'recording', key: recording.key, recording });
  else if (found) for (const pair of found.unsure) rows.push({ kind: 'unsure', key: pair.key, pair });

  const renderRow = ({ item }: { item: Row }) => {
    if (item.kind === 'title') return <Text style={styles.sectionTitle}>{item.text}</Text>;
    if (item.kind === 'unsure') {
      const { a, b, why, diffMs } = item.pair;
      const artists = (r: Recording) => r.versions[0].track.artists.join(', ');
      return (
        <View style={styles.card}>
          <SongHead
            recording={a}
            note={why === 'artist' ? 'Artist differs' : `${Math.round(diffMs / 1000)} s apart`}
            color={colors.warn}
          />
          {[a, b].map((r) => (
            <Copy
              key={r.key}
              version={r.versions[0]}
              title={why === 'artist' ? artists(r) : undefined}
              detail={[
                ...(why === 'artist' && r.versions[0].track.album ? [r.versions[0].track.album] : []),
                [...new Set(r.versions.map(names))].join(', '),
              ].join(' · ')}
              listen={listen}
            />
          ))}
          <View style={styles.row}>
            <Button
              small
              kind="secondary"
              title="Same song"
              style={{ flex: 1 }}
              onPress={() => dup.answer(a.versions, b.versions, 'same')}
            />
            <Button
              small
              kind="secondary"
              title="Different"
              style={{ flex: 1 }}
              onPress={() => dup.answer(a.versions, b.versions, 'different')}
            />
          </View>
        </View>
      );
    }
    const { recording, playlistId } = item;
    const shown = playlistId
      ? recording.versions.filter((v) => v.playlistIds.includes(playlistId))
      : recording.versions;
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => setOpen({ recording, playlistId })}
        style={({ pressed }) => [styles.card, { gap: 0, opacity: pressed ? 0.7 : 1 }]}
      >
        <SongHead
          recording={recording}
          note={WHY[recording.by]}
          color={recording.by === 'title' ? colors.warn : colors.ok}
        />
        {shown.map((v) => {
          const here = v.playlistIds.filter((id) => id === playlistId).length;
          return (
            <Copy
              key={v.track.id}
              version={v}
              detail={playlistId ? (here > 1 ? `${times(here)} here` : '') : names(v)}
            />
          );
        })}
      </Pressable>
    );
  };

  if (!found && !dup.error)
    return (
      <Loading
        text={
          progress
            ? `Reading your playlists: ${progress.done} of ${progress.total}…`
            : data.playlistsLoading
              ? 'Loading playlists…'
              : 'You have no playlists to check.'
        }
      />
    );
  return (
    <View style={styles.screen}>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.key}
        contentContainerStyle={styles.content}
        renderItem={renderRow}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            {dup.error ? <Banner text={dup.error} color={colors.danger} /> : null}
            <View style={styles.row}>
              <Text style={[styles.muted, { flex: 1 }]}>
                {progress
                  ? `Reading your playlists: ${progress.done} of ${progress.total}…`
                  : found
                    ? `${found.songs} songs in ${found.playlists} playlist${found.playlists === 1 ? '' : 's'} · checked ${new Date(
                        found.at,
                      ).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
                    : ''}
              </Text>
              <Button small kind="ghost" title="Playlists…" disabled={!!progress} onPress={() => setChoosing(true)} />
              <Button
                small
                kind="ghost"
                title="Check again"
                disabled={!!progress}
                onPress={() => void dup.check(true)}
              />
            </View>
            {found ? (
              <>
                <View style={styles.wrap}>
                  {(
                    [
                      ['inside', 'Same playlist'],
                      ['across', 'Across playlists'],
                      ['unsure', 'Not sure'],
                    ] as const
                  ).map(([k, label]) => (
                    <Chip
                      key={k}
                      label={`${label} ${found[k].length}`}
                      selected={tab === k}
                      onPress={() => setTab(k)}
                    />
                  ))}
                </View>
                <Text style={styles.muted}>{rows.length ? HINT[tab] : NONE[tab]}</Text>
              </>
            ) : null}
          </View>
        }
      />

      <UndoBar />

      <Sheet visible={!!open} onClose={() => setOpen(null)}>
        {open?.playlistId ? (
          <CleanUp
            key={`${open.playlistId}:${open.recording.key}`}
            recording={open.recording}
            playlistId={open.playlistId}
            listen={listen}
            onClose={() => setOpen(null)}
          />
        ) : open ? (
          <AcrossPlaylists recording={open.recording} listen={listen} onClose={() => setOpen(null)} />
        ) : null}
      </Sheet>

      <Sheet
        visible={choosing}
        onClose={() => {
          setChoosing(false);
          // Playlists switched on here may not have been read yet (those already read are not read again).
          void dup.check(false);
        }}
      >
        <Text style={[styles.title, { fontSize: 18 }]}>Playlists to check</Text>
        <Text style={[styles.muted, { marginBottom: 8 }]}>
          Leave out playlists that repeat others, such as saved parties. Close this to check.
        </Text>
        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 6 }}>
          {dup.candidates.map((p) => {
            const on = !dup.skipped.includes(p.id);
            return (
              <Pressable
                key={p.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                onPress={() => dup.setSkipped(p.id, on)}
                style={[styles.row, { paddingVertical: 8, gap: 12 }]}
              >
                <Text style={{ width: 20, color: on ? colors.accent : colors.muted, fontSize: 18 }}>
                  {on ? '☑' : '☐'}
                </Text>
                <Text numberOfLines={1} style={[styles.text, { flex: 1, color: on ? colors.text : colors.muted }]}>
                  {p.name}
                </Text>
                <Text style={styles.muted}>{p.trackCount} songs</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </Sheet>
    </View>
  );
}

/** Runs a removal; a failure is shown and leaves the sheet open. */
function useRemoval(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  return {
    busy,
    run: async (job: () => Promise<void>) => {
      setBusy(true);
      try {
        await job();
        onClose();
      } catch (e) {
        notify('Could not clean up', e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
  };
}

function SheetHead({ recording, text }: { recording: Recording; text: string }) {
  const { track } = recording.versions[0];
  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={styles.title}>{track.name}</Text>
      <Text style={styles.muted}>
        {track.artists.join(', ')} · {text}
      </Text>
    </View>
  );
}

/** Twice or more in one playlist: pick the copy to keep. */
function CleanUp({
  recording,
  playlistId,
  listen,
  onClose,
}: {
  recording: Recording;
  playlistId: string;
  listen: Listen;
  onClose: () => void;
}) {
  const data = useData();
  const dup = useDuplicates();
  const { busy, run } = useRemoval(onClose);
  const here = recording.versions.filter((v) => v.playlistIds.includes(playlistId));
  const playlists = (v: Version) => new Set(v.playlistIds).size;
  // Suggested: the copy that is in the most playlists.
  const [keepId, setKeepId] = useState(() => here.reduce((a, b) => (playlists(b) > playlists(a) ? b : a)).track.id);
  const keep = here.find((v) => v.track.id === keepId)!;
  const others = here.filter((v) => v !== keep);
  const name = data.playlistName(playlistId);
  const copies = copiesIn(recording, playlistId);
  return (
    <>
      <SheetHead recording={recording} text={`${copies === 2 ? 'twice' : `${copies} times`} in ${name}`} />
      <ScrollView style={{ flexShrink: 1 }}>
        <Text style={[styles.muted, { fontSize: 11, fontWeight: '700', letterSpacing: 1.2, marginBottom: 6 }]}>
          KEEP
        </Text>
        {here.map((v) => {
          const n = v.playlistIds.filter((id) => id === playlistId).length;
          const on = v === keep;
          return (
            <Pressable
              key={v.track.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => setKeepId(v.track.id)}
            >
              <Copy
                version={v}
                detail={[
                  playlists(v) > 1 ? `in ${playlists(v)} playlists` : 'only here',
                  ...(n > 1 ? [`${n} times here`] : []),
                ].join(' · ')}
                listen={listen}
              >
                <View
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    borderWidth: on ? 7 : 2,
                    borderColor: on ? colors.accent : colors.muted,
                  }}
                />
              </Copy>
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={{ gap: 10, marginTop: 10 }}>
        {others.length ? <Text style={styles.muted}>Your tags and tempo stay with the copy you keep.</Text> : null}
        <Button
          title={busy ? 'Removing…' : `Remove the other${copies > 2 ? ` ${copies - 1}` : ''} from ${name}`}
          disabled={busy}
          onPress={() => run(() => dup.remove(playlistId, others, keep))}
        />
        {others.length ? (
          <Button
            kind="ghost"
            title={here.length > 2 ? 'The selected one is a different song' : 'Not the same song'}
            disabled={busy}
            onPress={() => {
              dup.answer([keep], others, 'different');
              onClose();
            }}
          />
        ) : null}
        <Text style={[styles.muted, { textAlign: 'center' }]}>Removing changes your playlist in Spotify.</Text>
      </View>
    </>
  );
}

/** In several playlists: listen, and take it out of single playlists. */
function AcrossPlaylists({
  recording,
  listen,
  onClose,
}: {
  recording: Recording;
  listen: Listen;
  onClose: () => void;
}) {
  const data = useData();
  const dup = useDuplicates();
  const { busy, run } = useRemoval(onClose);
  const rows = recording.versions.flatMap((v) => [...new Set(v.playlistIds)].map((id) => ({ v, id })));
  const count = new Set(rows.map((r) => r.id)).size;
  return (
    <>
      <SheetHead recording={recording} text={`in ${count} playlists`} />
      <ScrollView style={{ flexShrink: 1 }}>
        {rows.map(({ v, id }) => (
          <Copy
            key={`${id}:${v.track.id}`}
            version={v}
            title={data.playlistName(id)}
            detail={v.track.album ?? ''}
            listen={listen}
          >
            <Button
              small
              kind="ghost"
              title="Remove"
              disabled={busy}
              onPress={async () => {
                const ok = await confirm(
                  'Remove song',
                  `Remove “${v.track.name}” from “${data.playlistName(id)}”? This changes your playlist in Spotify.`,
                  'Remove',
                );
                if (ok) await run(() => dup.remove(id, [v]));
              }}
            />
          </Copy>
        ))}
      </ScrollView>
    </>
  );
}
