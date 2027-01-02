import React, { useEffect, useRef, useState } from 'react';
import { FlatList, Image, Pressable, ScrollView, Text, View } from 'react-native';
import { Sheet } from '../components/Sheet';
import { Banner, Button, Chip, colors, confirm, Loading, notify, styles } from '../components/ui';
import { copiesIn, type Recording, type UnsurePair, type Version, type VersionGroup } from '../engine/duplicates';
import { useBpm } from '../lib/bpm';
import { formatMs } from '../lib/format';
import { useData } from '../state/data';
import { useDuplicates } from '../state/duplicates';
import { UndoBar } from '../components/UndoBar';
import { useListen, type Listen } from '../components/useListen';

type Tab = 'inside' | 'across' | 'unsure';
type Row =
  | { kind: 'title'; key: string; text: string }
  | { kind: 'recording'; key: string; recording: Recording; playlistId?: string }
  | { kind: 'versions'; key: string; group: VersionGroup; playlistId?: string }
  | { kind: 'unsure'; key: string; pair: UnsurePair };
/** The song being cleaned up; playlistId: inside this playlist, otherwise across playlists. */
type Open = { playlistId?: string } & ({ recording: Recording } | { group: VersionGroup });

const HINT: Record<Tab, string> = {
  inside: 'The same song more than once inside one playlist. Tap it to clean it up.',
  across: 'Songs that are in several playlists. That is often intended.',
  unsure: 'These could be the same recording, or another take. Listen to compare, then answer.',
};
const NONE: Record<Tab, string> = {
  inside: 'No playlist has the same song twice.',
  across: 'No song is in more than one playlist.',
  unsure: 'Nothing to decide.',
};
const WHY: Record<Recording['by'], string> = {
  code: 'Same recording',
  title: 'Same title and length',
  answer: 'Same, you said',
};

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

function SongHead({ name, text, note, color }: { name: string; text: string; note: string; color: string }) {
  return (
    <View style={[styles.row, { marginBottom: 4 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{name}</Text>
        <Text numberOfLines={1} style={styles.muted}>
          {text}
        </Text>
      </View>
      <Text style={[styles.muted, { color, fontWeight: '600' }]}>{note}</Text>
    </View>
  );
}

/** One version of a song: who plays it, its length and tempo. */
function VersionRow({
  version,
  detail,
  listen,
  children,
}: {
  version: Version;
  detail?: string;
  listen?: Listen;
  children?: React.ReactNode;
}) {
  const { settings } = useData();
  const bpm = useBpm(version.track, settings.showBpm !== false);
  return (
    <Copy
      version={version}
      title={version.track.artists.join(', ')}
      detail={[...(bpm ? [`${bpm} bpm`] : []), ...(detail ? [detail] : [])].join(' · ')}
      listen={listen}
    >
      {children}
    </Copy>
  );
}

/** The track of a recording that is in this playlist. */
const copyIn = (r: Recording, playlistId?: string) =>
  r.versions.find((v) => playlistId && v.playlistIds.includes(playlistId)) ?? r.versions[0];

const artistsOf = (r: Recording) => r.versions[0].track.artists.join(', ');
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export default function DuplicatesScreen() {
  const data = useData();
  const dup = useDuplicates();
  const listen = useListen();
  const [tab, setTab] = useState<Tab>('inside');
  const [open, setShown] = useState<Open | null>(null);
  /** Opens or closes the sheet of a song. A message about another song goes. */
  const openedAt = useRef(0);
  const setOpen = (o: Open | null) => {
    listen.clearError();
    openedAt.current = Date.now();
    setShown(o);
  };
  /** The user decided in the sheet: a song started there to compare stops. */
  const decided = () => {
    void listen.stopSince(openedAt.current);
    setOpen(null);
  };
  const [choosing, setChoosing] = useState(false);
  const [showSame, setShowSame] = useState(true);
  const [showVersions, setShowVersions] = useState(true);
  const [showHidden, setShowHidden] = useState(false);
  const { found, progress } = dup;

  // The first time since the app started: check right away, once the playlists are known.
  const ready = !found && !progress && !dup.error && dup.candidates.length > 0;
  useEffect(() => {
    if (ready) void dup.check(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const names = (v: Version) => [...new Set(v.playlistIds)].map(data.playlistName).join(', ');
  const times = (n: number) => (n === 2 ? 'twice' : `${n} times`);

  // Both kinds of findings of this tab: the same recording, and versions by different artists.
  const same: { recording: Recording; playlistId?: string }[] =
    !found || tab === 'unsure'
      ? []
      : tab === 'inside'
        ? found.inside
        : found.across.map((recording) => ({ recording }));
  const allVersions: { group: VersionGroup; playlistId?: string }[] =
    !found || tab === 'unsure'
      ? []
      : tab === 'inside'
        ? found.insideVersions
        : found.acrossVersions.map((group) => ({ group }));
  const versions = allVersions.filter((v) => !v.group.kept);
  const hidden = allVersions.filter((v) => v.group.kept);
  const hiddenSongs = new Set(hidden.map((v) => v.group.key)).size;
  const counts = {
    inside: found ? found.inside.length + found.insideVersions.filter((v) => !v.group.kept).length : 0,
    across: found ? found.across.length + found.acrossVersions.filter((g) => !g.kept).length : 0,
    unsure: found ? found.unsure.length : 0,
  };

  const rows: Row[] = [];
  const sameRow = ({ recording, playlistId }: (typeof same)[number]): Row => ({
    kind: 'recording',
    key: `${playlistId ?? ''}:${recording.key}`,
    recording,
    playlistId,
  });
  const versionsRow = ({ group, playlistId }: (typeof allVersions)[number]): Row => ({
    kind: 'versions',
    key: `${playlistId ?? ''}:${group.key}`,
    group,
    playlistId,
  });
  if (showVersions && showHidden && hidden.length) {
    rows.push({ kind: 'title', key: 'hidden', text: `Hidden · ${hidden.length}` });
    rows.push(...hidden.map(versionsRow));
  }
  const findings = [
    ...(showSame
      ? same.map((x) => ({ playlistId: x.playlistId, name: x.recording.versions[0].track.name, row: sameRow(x) }))
      : []),
    ...(showVersions
      ? versions.map((x) => ({ playlistId: x.playlistId, name: x.group.name, row: versionsRow(x) }))
      : []),
  ];
  if (found && tab === 'inside') {
    // In the order of the check, whichever kind a playlist has.
    const place = (id: string) => dup.candidates.findIndex((p) => p.id === id);
    const ids = [...new Set(findings.map((f) => f.playlistId!))].sort((x, y) => place(x) - place(y));
    for (const id of ids) {
      const list = findings.filter((f) => f.playlistId === id);
      rows.push({ kind: 'title', key: id, text: `${data.playlistName(id)} · ${list.length}` });
      rows.push(...list.map((f) => f.row));
    }
  } else if (found && tab === 'across') {
    findings.sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base' }));
    if (rows.length && findings.length)
      rows.push({ kind: 'title', key: 'shown', text: `Not hidden · ${findings.length}` });
    rows.push(...findings.map((f) => f.row));
  } else if (found) for (const pair of found.unsure) rows.push({ kind: 'unsure', key: pair.key, pair });

  /** Why nothing is listed although the tab has findings. */
  const empty =
    findings.length || tab === 'unsure' || !counts[tab]
      ? null
      : !showSame && !showVersions
        ? 'Nothing is shown. Turn on “Same recording” or “Multiple versions”.'
        : showSame
          ? 'No song with the same recording here. Turn on “Multiple versions” to see the rest.'
          : 'No song with multiple versions here. Turn on “Same recording” to see the rest.';

  const renderRow = ({ item }: { item: Row }) => {
    if (item.kind === 'title') return <Text style={styles.sectionTitle}>{item.text}</Text>;
    if (item.kind === 'unsure') {
      const { a, b, why, diffMs } = item.pair;
      const { track } = a.versions[0];
      return (
        <View style={styles.card}>
          <SongHead
            name={track.name}
            text={artistsOf(a)}
            note={
              why === 'artist'
                ? 'Artist differs'
                : why === 'title'
                  ? 'Title differs'
                  : `${Math.round(diffMs / 1000)} s apart`
            }
            color={colors.warn}
          />
          {[a, b].map((r) => (
            <Copy
              key={r.key}
              version={r.versions[0]}
              title={why === 'artist' ? artistsOf(r) : why === 'title' ? r.versions[0].track.name : undefined}
              detail={[
                ...(why !== 'length' && r.versions[0].track.album ? [r.versions[0].track.album] : []),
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
    if (item.kind === 'versions') {
      const { group, playlistId } = item;
      return (
        <Pressable
          accessibilityRole="button"
          onPress={() => setOpen({ group, playlistId })}
          style={({ pressed }) => [styles.card, { gap: 0, opacity: pressed ? 0.7 : 1 }]}
        >
          <SongHead
            name={group.name}
            text={[
              `${group.artists} artists`,
              ...(group.kept && playlistId ? [`in ${data.playlistName(playlistId)}`] : []),
            ].join(' · ')}
            note={group.kept ? 'All kept' : 'Multiple versions'}
            color={group.kept ? colors.muted : colors.auto}
          />
          {group.recordings.map((r) => (
            <VersionRow
              key={r.key}
              version={copyIn(r, playlistId)}
              detail={
                playlistId
                  ? undefined
                  : [...new Set(r.versions.flatMap((v) => v.playlistIds))].map(data.playlistName).join(', ')
              }
            />
          ))}
        </Pressable>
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
          name={recording.versions[0].track.name}
          text={artistsOf(recording)}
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
      {listen.error && !open ? (
        <View style={{ padding: 10, paddingBottom: 0 }}>
          <Banner text={listen.error} color={colors.danger} onClose={listen.clearError} />
        </View>
      ) : null}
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
                    <Chip key={k} label={`${label} ${counts[k]}`} selected={tab === k} onPress={() => setTab(k)} />
                  ))}
                </View>
                <Text style={styles.muted}>
                  {counts[tab] ? HINT[tab] : hiddenSongs ? 'Nothing left to decide.' : NONE[tab]}
                </Text>
                {tab !== 'unsure' && (counts[tab] || hiddenSongs) ? (
                  <View style={styles.wrap}>
                    <Text style={[styles.muted, { alignSelf: 'center' }]}>Show:</Text>
                    <Chip
                      label={`${showSame ? '✓ ' : ''}Same recording ${same.length}`}
                      selected={showSame}
                      color={colors.ok}
                      onPress={() => setShowSame((v) => !v)}
                    />
                    <Chip
                      label={`${showVersions ? '✓ ' : ''}Multiple versions ${versions.length}`}
                      selected={showVersions}
                      color={colors.auto}
                      onPress={() => setShowVersions((v) => !v)}
                    />
                  </View>
                ) : null}
                {hiddenSongs && showVersions ? (
                  <View style={[styles.row, { flexWrap: 'wrap' }]}>
                    <Text style={styles.muted}>{count(hiddenSongs, 'song')} hidden because you kept all versions</Text>
                    <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setShowHidden((v) => !v)}>
                      <Text style={[styles.muted, { color: colors.accent, fontWeight: '600' }]}>
                        {showHidden ? 'Hide again' : 'Show hidden'}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
                {empty ? <Text style={styles.muted}>{empty}</Text> : null}
              </>
            ) : null}
          </View>
        }
      />

      <UndoBar />

      <Sheet scroll={false} visible={!!open} onClose={() => setOpen(null)}>
        {!open ? null : 'group' in open ? (
          <Versions
            key={`${open.playlistId ?? ''}:${open.group.key}`}
            group={open.group}
            playlistId={open.playlistId}
            listen={listen}
            onDecided={decided}
          />
        ) : open.playlistId ? (
          <CleanUp
            key={`${open.playlistId}:${open.recording.key}`}
            recording={open.recording}
            playlistId={open.playlistId}
            listen={listen}
            onDecided={decided}
          />
        ) : (
          <AcrossPlaylists recording={open.recording} listen={listen} onDecided={decided} />
        )}
      </Sheet>

      <Sheet
        scroll={false}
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
function useRemoval(onDecided: () => void) {
  const [busy, setBusy] = useState(false);
  return {
    busy,
    run: async (job: () => Promise<void>) => {
      setBusy(true);
      try {
        await job();
        onDecided();
      } catch (e) {
        notify('Could not clean up', e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
  };
}

function SheetHead({ name, text }: { name: string; text: string }) {
  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={styles.title}>{name}</Text>
      <Text style={styles.muted}>{text}</Text>
    </View>
  );
}

const Keep = () => (
  <Text style={[styles.muted, { fontSize: 11, fontWeight: '700', letterSpacing: 1.2, marginBottom: 6 }]}>KEEP</Text>
);

/** Twice or more in one playlist: pick the copy to keep. */
function CleanUp({
  recording,
  playlistId,
  listen,
  onDecided,
}: {
  recording: Recording;
  playlistId: string;
  listen: Listen;
  onDecided: () => void;
}) {
  const data = useData();
  const dup = useDuplicates();
  const { busy, run } = useRemoval(onDecided);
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
      <SheetHead
        name={recording.versions[0].track.name}
        text={`${artistsOf(recording)} · ${copies === 2 ? 'twice' : `${copies} times`} in ${name}`}
      />
      {listen.error ? (
        <View style={{ marginBottom: 10 }}>
          <Banner text={listen.error} color={colors.danger} onClose={listen.clearError} />
        </View>
      ) : null}
      <ScrollView style={{ flexShrink: 1 }}>
        <Keep />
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
              onDecided();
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
  onDecided,
}: {
  recording: Recording;
  listen: Listen;
  onDecided: () => void;
}) {
  const data = useData();
  const dup = useDuplicates();
  const { busy, run } = useRemoval(onDecided);
  const rows = recording.versions.flatMap((v) => [...new Set(v.playlistIds)].map((id) => ({ v, id })));
  return (
    <>
      <SheetHead
        name={recording.versions[0].track.name}
        text={`${artistsOf(recording)} · in ${new Set(rows.map((r) => r.id)).size} playlists`}
      />
      {listen.error ? (
        <View style={{ marginBottom: 10 }}>
          <Banner text={listen.error} color={colors.danger} onClose={listen.clearError} />
        </View>
      ) : null}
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

/** One song by different artists: keep all versions, take some out, or say that one is another song. */
function Versions({
  group,
  playlistId,
  listen,
  onDecided,
}: {
  group: VersionGroup;
  /** Inside this playlist; otherwise there is a row for each version and playlist. */
  playlistId?: string;
  listen: Listen;
  onDecided: () => void;
}) {
  const data = useData();
  const dup = useDuplicates();
  const { busy, run } = useRemoval(onDecided);
  const { recordings } = group;
  const rows = recordings.flatMap((recording) =>
    (playlistId ? [playlistId] : [...new Set(recording.versions.flatMap((v) => v.playlistIds))]).map((id) => ({
      key: `${id}:${recording.key}`,
      id,
      recording,
    })),
  );
  const [unticked, setUnticked] = useState<string[]>([]);
  const out = rows.filter((r) => unticked.includes(r.key));
  const removals = [...new Set(out.map((r) => r.id))].map((id) => ({
    playlistId: id,
    versions: out.flatMap((r) => (r.id === id ? r.recording.versions.filter((v) => v.playlistIds.includes(id)) : [])),
  }));
  const kept = recordings.filter((r) => rows.some((x) => x.recording === r && !out.includes(x)));
  const different = recordings.filter((r) => out.some((x) => x.recording === r));
  const all = recordings.length;
  const where = (ids: number) =>
    ids === 1 ? `from ${data.playlistName(removals[0].playlistId)}` : `from ${ids} playlists`;
  const removeTitle = `Remove ${kept.length ? '' : 'all '}${count(out.length, 'song')} ${where(removals.length)}`;

  const remove = async () => {
    if (!kept.length) {
      const ok = await confirm(
        'Remove all versions',
        `No version of “${group.name}” is ticked. ${removeTitle}? This changes your playlist${removals.length === 1 ? '' : 's'} in Spotify.`,
        'Remove all',
      );
      if (!ok) return;
    }
    await run(async () => {
      const problem = await dup.removeVersions(group, removals, kept);
      if (problem) void notify('Not everything was removed', problem);
    });
  };
  return (
    <>
      <SheetHead
        name={group.name}
        text={`${all} versions in ${playlistId ? data.playlistName(playlistId) : `${new Set(rows.map((r) => r.id)).size} playlists`}`}
      />
      {listen.error ? (
        <View style={{ marginBottom: 10 }}>
          <Banner text={listen.error} color={colors.danger} onClose={listen.clearError} />
        </View>
      ) : null}
      <ScrollView style={{ flexShrink: 1 }}>
        <Keep />
        {rows.map(({ key, id, recording }) => {
          const on = !unticked.includes(key);
          return (
            <Pressable
              key={key}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled: busy }}
              accessibilityLabel={`Keep ${artistsOf(recording)}${playlistId ? '' : ` in ${data.playlistName(id)}`}`}
              disabled={busy}
              onPress={() => setUnticked((prev) => (on ? [...prev, key] : prev.filter((k) => k !== key)))}
            >
              <VersionRow
                version={copyIn(recording, id)}
                detail={playlistId ? undefined : data.playlistName(id)}
                listen={listen}
              >
                <Text
                  style={{ width: 24, textAlign: 'center', color: on ? colors.accent : colors.muted, fontSize: 20 }}
                >
                  {on ? '☑' : '☐'}
                </Text>
              </VersionRow>
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={{ gap: 10, marginTop: 10 }}>
        {out.length ? (
          <>
            <Button title={busy ? 'Removing…' : removeTitle} disabled={busy} onPress={() => void remove()} />
            {kept.length && different.length < all ? (
              <Button
                kind="ghost"
                title={
                  different.length === 1
                    ? 'The unticked one is a different song'
                    : 'The unticked ones are different songs'
                }
                disabled={busy}
                onPress={() => {
                  dup.notThisSong(group, different);
                  onDecided();
                }}
              />
            ) : null}
            <Text style={[styles.muted, { textAlign: 'center' }]}>
              Removing changes your playlist{removals.length === 1 ? '' : 's'} in Spotify.
            </Text>
          </>
        ) : (
          <>
            <Button
              title={group.kept ? 'Show this song again' : `Keep all ${all} and don’t show again`}
              onPress={() => {
                dup.keepVersions(group, !group.kept);
                onDecided();
              }}
            />
            <Text style={[styles.muted, { textAlign: 'center' }]}>
              {group.kept ? 'You kept all versions, so this song is hidden. ' : ''}Untick a version to remove it, or if
              it’s a different song.
            </Text>
          </>
        )}
      </View>
    </>
  );
}
