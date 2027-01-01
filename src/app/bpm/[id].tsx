import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormScroll } from '../../components/Keyboard';
import { usePlayError } from '../../components/usePlayError';
import { TempoPanel } from '../../components/TempoPanel';
import { FlatList, Pressable, Text, View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { TagChips, TagLine } from '../../components/SongTags';
import { UndoBar } from '../../components/UndoBar';
import { Banner, Button, colors, Loading, styles } from '../../components/ui';
import { timeline } from '../../engine/overview';
import type { Track } from '../../engine/types';
import {
  bpmOf,
  ensureBpm,
  isManualBpm,
  manualBpmAt,
  isConfirmedBpm,
  confirmBpm,
  loadStoredBpm,
  useBpmValue,
} from '../../lib/bpm';
import { formatMs } from '../../lib/format';
import { useData } from '../../state/data';
import { useJustAdded } from '../../state/newSongs';
import { useParty } from '../../state/party';
import { offerUndo } from '../../state/undo';

/**
 * One song: its tags and tempo, Confirm for an online tempo, and "Tempo & tags…" to open the
 * panel. While selecting songs, tapping the row ticks it.
 */
const SongRow = React.memo(function SongRow({
  track,
  active,
  onSelect,
  status,
  current,
  picked,
  onPick,
}: {
  track: Track;
  active: boolean;
  onSelect: (id: string) => void;
  status?: 'done' | 'skip';
  current?: boolean;
  /** Selecting songs: true/false for ticked or not; undefined when not selecting. */
  picked?: boolean;
  onPick: (id: string) => void;
}) {
  const bpm = useBpmValue(track.id);
  const manual = isManualBpm(track.id);
  const confirmed = isConfirmedBpm(track.id);
  const shown = bpm != null ? Math.round(bpm) : null;
  const selecting = picked !== undefined;
  return (
    <Pressable
      disabled={!selecting}
      onPress={() => onPick(track.id)}
      style={[
        styles.card,
        picked && { backgroundColor: colors.cardAlt, borderWidth: 1, borderColor: colors.accent },
        active && { borderWidth: 1, borderColor: colors.accent },
        current && {
          borderLeftWidth: 3,
          borderLeftColor: colors.accent,
          backgroundColor: colors.cardAlt,
        },
      ]}
    >
      <View style={styles.row}>
        {selecting ? (
          <View
            style={{
              width: 22,
              height: 22,
              borderRadius: 6,
              borderWidth: 2,
              borderColor: picked ? colors.accent : colors.border,
              backgroundColor: picked ? colors.accent : 'transparent',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {picked ? <Text style={{ color: colors.accentText, fontWeight: '800', fontSize: 13 }}>✓</Text> : null}
          </View>
        ) : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={[styles.text, { fontWeight: '600' }]}>
            {current ? '▶ ' : ''}
            {track.name}
          </Text>
          <Text numberOfLines={1} style={styles.muted}>
            {track.artists.join(', ')} · {formatMs(track.durationMs)}
          </Text>
          <TagLine track={track} />
        </View>
        <Text
          style={[
            styles.text,
            {
              color: current ? colors.accent : shown != null ? (manual ? colors.ok : colors.text) : colors.muted,
            },
          ]}
        >
          {current
            ? 'tapping…'
            : status === 'skip'
              ? 'skipped'
              : shown != null
                ? `${status === 'done' || confirmed ? '✓ ' : ''}${shown} bpm${
                    confirmed ? ' · confirmed' : manual ? '' : ' · online'
                  }`
                : 'no bpm'}
        </Text>
      </View>
      {selecting ? null : (
        <View style={styles.row}>
          <View style={{ flex: 1 }} />
          {shown != null && !manual ? (
            <Button
              small
              kind="secondary"
              title="✓ Confirm"
              onPress={() => void confirmBpm(track.id).then((undo) => offerUndo(`${shown} bpm confirmed`, undo))}
            />
          ) : null}
          <Button
            small
            kind={active ? 'primary' : 'ghost'}
            title={active ? 'Editing…' : 'Tempo & tags…'}
            onPress={() => onSelect(track.id)}
          />
        </View>
      )}
    </Pressable>
  );
});

/** The panel below the list: as high as its content, less when the keyboard leaves no room. */
const panel = { flexGrow: 0, flexShrink: 1 };

type Order = 'list' | 'added' | 'updated' | 'asc' | 'desc';
/** The orders that make sense with each filter (no bpm sorting for songs without one, etc.). */
type Show = 'added' | 'all' | 'missing' | 'unconfirmed' | 'untagged';
const ORDERS: Record<Show, readonly Order[]> = {
  added: ['list', 'asc', 'desc'],
  missing: ['list', 'added'],
  untagged: ['list', 'added', 'asc', 'desc'],
  unconfirmed: ['list', 'asc', 'desc'],
  all: ['list', 'added', 'updated', 'asc', 'desc'],
};

/**
 * A playlist's songs with their tags and tempos. Tag songs one by one (in the tempo panel or tap
 * through) or several at once (Select songs), and fill in tempos by tapping or confirming.
 * Everything is stored on the device.
 */
export default function BpmScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const party = useParty();
  return id === OPEN_PLAN && !party.loaded ? <Loading /> : <PlaylistSongs />;
}

/**
 * In place of a playlist's id: the songs of the open plan or party. Tap through starts by itself with
 * those whose tempo is missing or not confirmed (from the overview's check).
 */
const OPEN_PLAN = 'plan';

function PlaylistSongs() {
  const { id, added: fromAdded } = useLocalSearchParams<{ id: string; added?: string }>();
  // Opened from the end of Find new songs: only the songs added there, tap through starts by itself.
  const result = useJustAdded(id);
  const data = useData();
  const party = useParty();
  const ofPlan = id === OPEN_PLAN;
  const [planSongs] = useState(() =>
    ofPlan ? [...new Map(timeline(party.party).map(({ item }) => [item.track.id, item.track])).values()] : null,
  );
  const [justAdded] = useState(fromAdded ? result : null);
  const [pool, setPool] = useState<Track[] | null>(null);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<Show>(justAdded ? 'added' : 'all');
  /** Selecting songs to tag several at once: the ticked song ids (null: not selecting). */
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [tagging, setTagging] = useState(false);
  const onPick = useCallback(
    (songId: string) =>
      setPicked((prev) => {
        if (!prev) return prev;
        const next = new Set(prev);
        if (next.has(songId)) next.delete(songId);
        else next.add(songId);
        return next;
      }),
    [],
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [order, setOrder] = useState<Order>('list');
  const [refilter, setRefilter] = useState(0);
  /** Tap through: the songs in the order shown, played one after another from 25 %. */
  const [run, setRun] = useState<{ ids: string[]; idx: number; thenBack?: boolean } | null>(null);
  const [results, setResults] = useState<Record<string, 'done' | 'skip'>>({});
  const [, refresh] = useState(0);
  /** 1: stored tempos loaded; 2: online lookups done too. */
  const [lookedUp, setLookedUp] = useState(0);
  // Stable, so the song rows don't all re-render when the panel changes.
  /** The song "▶ From 25%" started in the single-song panel, so Cancel can stop it again. */
  const startedHere = useRef<string | null>(null);
  const selectRow = useCallback((rowId: string) => {
    startedHere.current = null;
    setActiveId((cur) => (cur === rowId ? null : rowId));
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const songs = planSongs ?? (await data.getPool(id!));
        if (cancelled) return;
        // Spotify may not list songs yet that were added a moment ago.
        const have = new Set(songs.map((t) => t.id));
        const tracks = [...songs, ...(justAdded ?? []).filter((t) => !have.has(t.id))];
        setPool(tracks);
        await loadStoredBpm();
        if (cancelled) return;
        setLookedUp(1);
        await ensureBpm(tracks, (done, total) => !cancelled && setProgress(done < total ? { done, total } : null));
        if (!cancelled) {
          setProgress(null);
          setLookedUp(2);
          refresh((n) => n + 1);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // The filtered list is fixed when you pick a filter, so a song stays visible after you give it a
  // tempo. Built only once the stored tempos are loaded and looked up: before that, every song
  // looks unknown (which made all filters show every song).
  const [missingIds, setMissingIds] = useState<Set<string> | null>(null);
  const [unconfirmedIds, setUnconfirmedIds] = useState<Set<string> | null>(null);
  const [untaggedIds, setUntaggedIds] = useState<Set<string> | null>(null);
  const tagsOf = data.tagsOf;
  useEffect(() => {
    if (pool && lookedUp) {
      setMissingIds(new Set(pool.filter((t) => bpmOf(t.id) == null).map((t) => t.id)));
      setUnconfirmedIds(new Set(pool.filter((t) => bpmOf(t.id) != null && !isManualBpm(t.id)).map((t) => t.id)));
    }
  }, [pool, lookedUp, show, refilter]);
  useEffect(() => {
    if (pool) setUntaggedIds(new Set(pool.filter((t) => tagsOf(t).length === 0).map((t) => t.id)));
    // Fixed when the filter is picked (not on every tag), like the tempo filters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool, show, refilter]);
  const taggedCount = (pool ?? []).filter((t) => tagsOf(t).length > 0).length;
  // Sorted once when the order changes (not on every new tempo), so rows don't jump while you work.
  const list = useMemo(() => {
    const added = new Set(justAdded?.map((t) => t.id));
    const out = (pool ?? []).filter((t) =>
      show === 'all'
        ? true
        : show === 'added'
          ? added.has(t.id)
          : show === 'missing'
            ? missingIds?.has(t.id)
            : show === 'untagged'
              ? untaggedIds?.has(t.id)
              : unconfirmedIds?.has(t.id),
    );
    if (order === 'list') return out;
    if (order === 'added') {
      // Newest first; songs without a date by their place in the playlist (later = newer).
      const pos = new Map((pool ?? []).map((t, i) => [t.id, i]));
      const at = (t: Track) => (t.addedAt ? Date.parse(t.addedAt) : 0);
      return [...out].sort((a, b) => at(b) - at(a) || pos.get(b.id)! - pos.get(a.id)!);
    }
    if (order === 'updated') {
      // Your latest set / tapped / confirmed tempo first; songs you never touched keep playlist order, last.
      const at = (t: Track) => manualBpmAt(t.id) ?? 0;
      return [...out].sort((a, b) => at(b) - at(a));
    }
    const dir = order === 'asc' ? 1 : -1;
    // Songs without a tempo go last.
    return out
      .map((t) => ({ t, b: bpmOf(t.id) }))
      .sort(
        (x, y) => (x.b == null ? 1 : 0) - (y.b == null ? 1 : 0) || (x.b != null && y.b != null ? (x.b - y.b) * dir : 0),
      )
      .map((x) => x.t);
  }, [pool, show, missingIds, unconfirmedIds, untaggedIds, order, justAdded]);
  const active = pool?.find((t) => t.id === activeId) ?? null;
  const runTrack = run ? (pool?.find((t) => t.id === run.ids[run.idx]) ?? null) : null;
  const runNext = run ? (pool?.find((t) => t.id === run.ids[run.idx + 1]) ?? null) : null;
  const playError = usePlayError(run ? 'tap Try again' : 'tap ▶ From 25%');
  // Only for the song in the panel, not for one from before.
  const problem = playError.uri === (runTrack ?? active)?.uri ? playError.error : null;
  /** Ends tap through; thenBack: it was opened for that only. */
  const endRun = (thenBack = run?.thenBack) => {
    setRun(null);
    void party.pause();
    if (!thenBack) return;
    if (router.canGoBack()) router.back();
    else router.replace(ofPlan ? '/overview' : '/new-songs/added');
  };
  const goTo = (ids: string[], idx: number, thenBack = run?.thenBack) => {
    const t = pool?.find((x) => x.id === ids[idx]);
    if (!t) return endRun(thenBack);
    setRun({ ids, idx, thenBack });
    playError.tried(t.uri, party.playTrackAt(t.uri, Math.round(t.durationMs * 0.25)));
  };
  const startRun = () => {
    setActiveId(null);
    setResults({});
    goTo(
      list.map((t) => t.id),
      0,
    );
  };
  const runFirst = planSongs ?? justAdded;
  const autoRun = useRef(!!runFirst);
  useEffect(() => {
    if (!autoRun.current || !pool || !lookedUp) return;
    autoRun.current = false;
    const ids = runFirst!.filter((t) => !isManualBpm(t.id)).map((t) => t.id);
    if (ids.length) goTo(ids, 0, true);
    // Once, as soon as the songs and the stored tempos are there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool, lookedUp]);
  const finish = (id: string, r: 'done' | 'skip') => setResults((prev) => ({ ...prev, [id]: r }));
  const counts = Object.values(results);
  const pb = party.playback;
  // Leaving the screen (back) while a panel is open counts as Cancel / Stop: pause the music if
  // this screen started it (tap through, or From 25% in the one-song panel) and it still plays.
  const leaveRef = useRef({
    uri: null as string | null,
    playingUri: null as string | null,
  });
  leaveRef.current = {
    uri: run && runTrack ? runTrack.uri : active ? startedHere.current : null,
    playingUri: pb?.isPlaying ? (pb.trackUri ?? null) : null,
  };
  const pauseRef = useRef(party.pause);
  pauseRef.current = party.pause;
  useEffect(
    () => () => {
      const { uri, playingUri } = leaveRef.current;
      if (uri && uri === playingUri) void pauseRef.current();
    },
    [],
  );
  if (!pool && !error) return <Loading />;
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: ofPlan ? party.party.name : data.playlistName(id!) }} />
      <FlatList
        style={{ flex: 1 }} // The panel below gets its height first.
        data={list}
        keyExtractor={(t, i) => `${t.id}:${i}`} // A playlist may hold a song twice.
        contentContainerStyle={[styles.content, { paddingBottom: active || run ? 24 : 24 }]}
        ListHeaderComponent={
          <View style={{ gap: 8 }}>
            {error ? <Banner text={error} color={colors.danger} /> : null}
            {progress ? (
              <Text style={styles.muted}>
                Looking up tempos: {progress.done} of {progress.total}…
              </Text>
            ) : (
              <Text style={styles.muted}>
                {pool?.length ?? 0} songs · {taggedCount} tagged · {missingIds?.size ?? 0} without a known tempo. Tag
                songs and tap along to set tempos; everything is kept on this device. Tempos you set are never replaced
                by online lookups.
              </Text>
            )}
            <View style={[styles.row, { flexWrap: 'wrap' }]}>
              {(
                [
                  ...(justAdded ? ([['added', 'Just added']] as const) : []),
                  ['all', 'All songs'],
                  ['untagged', 'Without tags'],
                  ['missing', 'Without bpm'],
                  ['unconfirmed', 'Unconfirmed'],
                ] as const
              ).map(([k, label]) => (
                <Button
                  key={k}
                  small
                  kind={show === k ? 'primary' : 'secondary'}
                  title={label}
                  onPress={() => {
                    setShow(k);
                    // Tapping the selected filter again applies it afresh (drops songs you've
                    // since set or confirmed).
                    setRefilter((n) => n + 1);
                    if (!ORDERS[k].includes(order)) setOrder('list');
                  }}
                />
              ))}
            </View>
            <View style={[styles.row, { flexWrap: 'wrap' }]}>
              <Text style={styles.muted}>Order:</Text>
              {(
                [
                  ['list', 'Playlist'],
                  ['added', 'Last added'],
                  ['updated', 'Bpm update'],
                  ['asc', 'Bpm ↑'],
                  ['desc', 'Bpm ↓'],
                ] as const
              )
                .filter(([k]) => ORDERS[show].includes(k))
                .map(([k, label]) => (
                  <Button
                    key={k}
                    small
                    kind={order === k ? 'primary' : 'secondary'}
                    title={label}
                    onPress={() => setOrder(k)}
                  />
                ))}
            </View>
            <View style={styles.row}>
              <Text style={[styles.text, { fontWeight: '600', flex: 1 }]}>
                {show === 'all'
                  ? `Showing all ${pool?.length ?? 0} songs`
                  : `Showing ${list.length} of ${pool?.length ?? 0} songs`}
              </Text>
              {!run ? (
                <Button
                  small
                  kind={picked ? 'primary' : 'secondary'}
                  title={picked ? 'Done' : 'Select songs'}
                  onPress={() => {
                    setActiveId(null);
                    setPicked((p) => (p ? null : new Set()));
                  }}
                />
              ) : null}
            </View>
            {picked ? (
              <View style={styles.row}>
                <Text style={[styles.muted, { flex: 1 }]}>Tap songs to select them, then set their tags.</Text>
                <Button
                  small
                  kind="ghost"
                  title={picked.size === list.length && list.length > 0 ? 'Select none' : 'Select all'}
                  onPress={() => setPicked(picked.size === list.length ? new Set() : new Set(list.map((t) => t.id)))}
                />
              </View>
            ) : null}
            {run ? (
              <Text style={styles.muted}>
                Tap through · song {run.idx + 1} of {run.ids.length} · {counts.filter((c) => c === 'done').length} done,{' '}
                {counts.filter((c) => c === 'skip').length} skipped
              </Text>
            ) : list.length > 0 && !progress && !picked ? (
              <View style={[styles.card, { borderWidth: 1, borderColor: colors.accent, gap: 8 }]}>
                <Text style={[styles.text, { fontWeight: '700' }]}>⚡ Tap through</Text>
                <Text style={styles.muted}>
                  Plays each song from 25 % in this order. Set its tags and tap along, then go on to the next with one
                  press.
                </Text>
                <Button title="▶ Start with the first song" onPress={startRun} />
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          !progress ? (
            <Text style={styles.muted}>
              {show === 'unconfirmed'
                ? `No online tempos left to confirm in this ${ofPlan ? 'list' : 'playlist'}.`
                : show === 'untagged'
                  ? `Every song in this ${ofPlan ? 'list' : 'playlist'} has tags.`
                  : show === 'missing'
                    ? `Every song in this ${ofPlan ? 'list' : 'playlist'} has a tempo.`
                    : 'No songs here.'}
            </Text>
          ) : undefined
        }
        renderItem={({ item }) => (
          <SongRow
            track={item}
            status={results[item.id]}
            current={!!runTrack && runTrack.id === item.id}
            active={item.id === activeId}
            onSelect={selectRow}
            picked={picked ? picked.has(item.id) : undefined}
            onPick={onPick}
          />
        )}
      />

      <View style={{ height: 0, zIndex: 5 }}>
        <UndoBar />
      </View>
      {problem ? (
        // Outside the panel, which may be scrolled.
        <View style={{ paddingHorizontal: 14, paddingVertical: 8, gap: 8 }}>
          <Banner text={problem} color={colors.danger} onClose={playError.clear} />
          {run ? <Button small kind="secondary" title="Try again" onPress={() => goTo(run.ids, run.idx)} /> : null}
        </View>
      ) : null}
      {run && runTrack ? (
        <FormScroll style={panel} bounces={false}>
          <TempoPanel
            key={runTrack.id}
            track={runTrack}
            playing={!!pb?.isPlaying && pb.trackUri === runTrack.uri}
            next
            title={`▶ ${runTrack.name}`}
            subtitle={`${runTrack.artists.join(', ')} · ${
              pb?.trackUri === runTrack.uri ? formatMs(pb.progressMs) : '0:00'
            } / ${formatMs(runTrack.durationMs)}`}
            headerRight={
              <View style={{ width: 96 }}>
                <Text style={[styles.text, { textAlign: 'right', fontWeight: '700' }]}>
                  Song {run.idx + 1}/{run.ids.length}
                </Text>
                <View
                  style={{
                    height: 3,
                    backgroundColor: colors.cardAlt,
                    borderRadius: 2,
                    marginTop: 4,
                  }}
                >
                  <View
                    style={{
                      height: 3,
                      borderRadius: 2,
                      backgroundColor: colors.accent,
                      width: `${
                        pb?.trackUri === runTrack.uri ? Math.min(100, (pb.progressMs / runTrack.durationMs) * 100) : 0
                      }%`,
                    }}
                  />
                </View>
              </View>
            }
            onDone={() => {
              finish(runTrack.id, 'done');
              goTo(run.ids, run.idx + 1);
            }}
            onCancel={() => {
              if (!results[runTrack.id]) finish(runTrack.id, 'skip');
              goTo(run.ids, run.idx + 1);
            }}
            footer={
              <View style={styles.row}>
                <Button
                  kind="secondary"
                  title="⏮"
                  disabled={run.idx === 0}
                  onPress={() => goTo(run.ids, run.idx - 1)}
                />
                <Text numberOfLines={1} style={[styles.muted, { flex: 1, textAlign: 'center' }]}>
                  {runNext ? `Next: ${runNext.name}` : 'Last song'}
                </Text>
                <Button kind="secondary" title="Stop" onPress={() => endRun()} />
              </View>
            }
          />
        </FormScroll>
      ) : active ? (
        <FormScroll style={panel} bounces={false}>
          <TempoPanel
            key={active.id}
            track={active}
            playing={!!pb?.isPlaying && pb.trackUri === active.uri}
            onPlayFrom25={() => {
              startedHere.current = active.uri;
              playError.tried(active.uri, party.playTrackAt(active.uri, Math.round(active.durationMs * 0.25)));
            }}
            onDone={() => setActiveId(null)}
            onCancel={() => {
              // Stop the music only if this panel started it (and it's still that song).
              if (startedHere.current === active.uri && pb?.trackUri === active.uri) void party.pause();
              startedHere.current = null;
              setActiveId(null);
            }}
          />
        </FormScroll>
      ) : picked ? (
        <View
          style={[
            styles.row,
            { backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.divider, padding: 14 },
          ]}
        >
          <Text style={[styles.muted, { flex: 1 }]}>
            {picked.size} song{picked.size === 1 ? '' : 's'} selected
          </Text>
          <Button title="Tags…" disabled={picked.size === 0} onPress={() => setTagging(true)} />
        </View>
      ) : null}
      <Sheet visible={tagging && !!picked && picked.size > 0} onClose={() => setTagging(false)}>
        <Text style={[styles.title, { fontSize: 18 }]}>
          Tags for {picked?.size ?? 0} song{picked?.size === 1 ? '' : 's'}
        </Text>
        <Text style={styles.muted}>
          A tag with ✓ is on all selected songs: tap it to remove it from all. Tap any other tag to add it to all.
        </Text>
        <View style={{ height: 10 }} />
        <TagChips label={false} tracks={(pool ?? []).filter((t) => picked?.has(t.id))} />
        <View style={{ height: 12 }} />
        <Button title="Done" onPress={() => setTagging(false)} />
      </Sheet>
    </View>
  );
}
