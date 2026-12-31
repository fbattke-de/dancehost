import { noDevice } from '../lib/errors';
import { openSpotifyApp } from '../lib/wakeSpotify';
import { router, Stack } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RenameSheet } from '../components/RenameSheet';
import { Sheet, SheetAction } from '../components/Sheet';
import { TagChips } from '../components/SongTags';
import { Badge, Banner, Button, colors, confirm, IconButton, Loading, styles } from '../components/ui';
import { PlanTimeInput } from '../components/PlanTime';
import * as P from '../engine/party';
import type { PartyItem, RecentPreference } from '../engine/types';
import { blendAt, blendScale, filterText, hasFilter } from '../engine/generator';
import { BlendChart, mixColors, targetColors } from '../components/Blend';
import { RecentSongs } from '../components/RecentSongs';
import { SourceActions } from '../components/SourcePicker';
import { blendSummary, formatHm, sourceLabel as labelOf, targetName } from '../lib/rules';
import { useData } from '../state/data';
import { useParty } from '../state/party';
import { formatLong, formatMs } from '../lib/format';
import { BpmPrefix } from '../components/Bpm';
import { TempoPanel } from '../components/TempoPanel';
import { UndoBar } from '../components/UndoBar';

export default function PartyScreen() {
  const party = useParty();
  const data = useData();
  const s = party.party;
  const [showHistory, setShowHistory] = useState(false);
  const [sheetKey, setSheetKey] = useState<string | null>(null);
  const [showActions, setShowActions] = useState(false);
  useEffect(() => {
    if (!sheetKey) setShowActions(false);
  }, [sheetKey]);
  const [sourceOpen, setSourceOpen] = useState(false);
  /** The preference for recent songs in the source sheet, until it is applied. */
  const [recent, setRecent] = useState<RecentPreference | null>(null);
  const openSource = () => {
    setRecent(party.party.recent ?? null);
    setSourceOpen(true);
  };
  const recentChanged = recent?.days !== s.recent?.days || recent?.percent !== s.recent?.percent;
  const [renameOpen, setRenameOpen] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [endCount, setEndCount] = useState(3);
  const plan = P.isPlan(s);
  const [planOpen, setPlanOpen] = useState(false);

  const cur = P.currentIndex(s);
  const history = s.manual.slice(0, Math.max(0, cur));
  const current = cur >= 0 ? s.manual[cur] : null;
  const upcoming = s.manual.slice(cur + 1);
  const playedCount = history.filter(P.wasPlayed).length;
  const skippedCount = history.length - playedCount;

  const rulesetColor = useMemo(() => mixColors(data.rulesets), [data.rulesets]);
  const rulesetName = (id?: string) => data.rulesets.find((r) => r.id === id)?.name ?? 'Deleted mix';

  const sourceLabel = labelOf(data, s.source);
  const blend = s.source?.kind === 'blend' ? data.blends.find((b) => b.id === s.source!.id) : undefined;
  /** For a song of a blend: "Early › Medium" (keyframe structure › mix), or just the mix. */
  const mixLabel = (item: PartyItem) =>
    item.via?.kind === 'structure'
      ? `${targetName(data, item.via)} › ${rulesetName(item.rulesetId)}`
      : rulesetName(item.rulesetId);
  const backupLabel = data.settings.backupPlaylistId
    ? `Backup: ${data.playlistName(data.settings.backupPlaylistId)}`
    : 'No backup';

  const sheetItem = sheetKey ? ([...s.manual, ...s.auto].find((i) => i.key === sheetKey) ?? null) : null;
  const sheetInAuto = !!sheetItem && s.auto.some((i) => i.key === sheetItem.key);
  /** A manual song spread among the auto songs. */
  const sheetIsSpread = sheetInAuto && P.isSpread(sheetItem!);
  const sheetIsAuto = sheetInAuto && !sheetIsSpread;
  const spreadCount = s.auto.filter(P.isSpread).length;
  // The song playing now (or being listened to in a plan) opens straight into the tempo panel;
  // in a plan, "More actions…" (showActions) shows its song menu instead.
  const sheetIsCurrent =
    !!sheetItem &&
    !showActions &&
    (sheetItem.key === s.currentKey || (P.isPlan(s) && sheetItem.key === party.previewKey));
  const pb = party.playback;
  // Playing after all, started in Spotify itself: the message that no device plays is over.
  const { error, clearError } = party;
  const noDeviceNow = useRef({ on: false, clearError });
  useEffect(() => {
    noDeviceNow.current = { on: error === noDevice(), clearError };
  });
  useEffect(() => {
    if (pb?.isPlaying && noDeviceNow.current.on) noDeviceNow.current.clearError();
  }, [pb]);
  const endPlan = P.endPlan(s, pb && party.isLive && P.currentItem(s)?.track.uri === pb.trackUri ? pb.progressMs : 0);
  // Another party's song may be the same one: only the live party shows its progress.
  const onCurrent = !!pb && !!current && party.isLive && pb.trackUri === current.track.uri;
  const playingHere = !!pb?.isPlaying && party.isLive;
  const next = P.nextItem(s);

  if (!party.loaded || !data.loaded) return <Loading />;

  const autoBadge = (item: PartyItem) => {
    if (item.source === 'backup') return <Badge label="BACKUP" color={colors.backup} />;
    if (item.source === 'repeat') return <Badge label="REPEAT" color={colors.danger} />;
    return <Badge label={mixLabel(item)} color={rulesetColor[item.rulesetId ?? ''] ?? colors.auto} />;
  };

  const detailed = data.settings.songDetails === 'detailed';
  /** Extra line in "Detailed" mode: Mix › playlist · bpm filter · tag filter. */
  const detailLine = (item: PartyItem) => {
    const st = data.settings;
    const mixColor = rulesetColor[item.rulesetId ?? ''] ?? colors.auto;
    const head = item.source === 'backup' ? 'BACKUP' : item.source === 'repeat' ? 'REPEAT' : mixLabel(item);
    const headColor = item.source === 'backup' ? colors.backup : item.source === 'repeat' ? colors.danger : mixColor;
    const parts: string[] = [];
    if (st.detailPlaylist !== false && item.playlistId) parts.push(data.playlistName(item.playlistId));
    if (item.source === 'rules' || !item.source) {
      const entries = data.rulesets.find((r) => r.id === item.rulesetId)?.entries ?? [];
      const byIndex = item.entryIndex != null ? entries[item.entryIndex] : undefined;
      const entry =
        byIndex && byIndex.playlistId === item.playlistId
          ? byIndex
          : entries.find((e) => e.playlistId === item.playlistId);
      if (st.detailBpmFilter === true && entry && hasFilter(entry)) parts.push(filterText(entry, true));
    } else {
      parts.push(`for mix ${rulesetName(item.rulesetId)} (ran out)`);
    }
    return (
      <Text numberOfLines={1} style={[styles.muted, { fontSize: 12, marginTop: 1 }]}>
        <Text style={{ color: headColor, fontWeight: '600' }}>{head}</Text>
        {parts.length ? ` › ${parts[0]}` : ''}
        {parts
          .slice(1)
          .map((p) => ` · ${p}`)
          .join('')}
      </Text>
    );
  };

  /** Detailed mode: the song's tags, after the bpm. */
  const detailTags = (item: PartyItem) => {
    const tags = data.settings.detailTags !== false ? data.tagsOf(item.track) : [];
    return tags.length ? <Text style={{ fontStyle: 'italic' }}>{`${tags.join(' · ')} · `}</Text> : null;
  };

  const row = (item: PartyItem, opts: { kind: 'history' | 'current' | 'manual' | 'auto'; index?: number }) => (
    <Pressable
      key={item.key}
      onPress={() => setSheetKey(item.key)}
      style={({ pressed }) => [
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          minHeight: 58,
          paddingLeft: 12,
          paddingRight: 4,
          borderBottomWidth: 1,
          borderBottomColor: colors.divider,
          opacity: pressed ? 0.7 : opts.kind === 'history' ? 0.55 : 1,
        },
        opts.kind === 'current' && {
          backgroundColor: colors.currentRow,
          borderLeftWidth: 3,
          borderLeftColor: colors.manual,
        },
        opts.kind === 'auto' &&
          P.isSpread(item) && { backgroundColor: colors.spreadRow, borderLeftWidth: 3, borderLeftColor: colors.manual },
        plan &&
          party.previewKey === item.key && {
            backgroundColor: colors.previewRow,
            borderLeftWidth: 3,
            borderLeftColor: colors.auto,
          },
      ]}
    >
      <View style={{ flex: 1, minWidth: 0, paddingVertical: 6 }}>
        <View style={[styles.row, { gap: 6 }]}>
          <Text numberOfLines={1} style={[styles.text, { fontWeight: '500', flexShrink: 1 }]}>
            {opts.kind === 'current' || (plan && party.previewKey === item.key) ? '▶ ' : ''}
            {item.track.name}
          </Text>
          {item.isNew && opts.kind !== 'history' ? <Badge label="NEW" color={colors.ok} /> : null}
        </View>
        <View style={[styles.row, { gap: 6, marginTop: 2 }]}>
          {item.auto && !item.spread && opts.kind !== 'history' && !detailed ? autoBadge(item) : null}
          <Text numberOfLines={1} style={[styles.muted, { flexShrink: 1 }]}>
            <BpmPrefix track={item.track} />
            {detailed ? detailTags(item) : null}
            {item.track.artists.join(', ')}
            {opts.kind === 'history'
              ? P.wasPlayed(item)
                ? ' · played'
                : ` · skipped at ${formatMs(item.playedMs)}`
              : ''}
          </Text>
        </View>
        {item.auto && !item.spread && opts.kind !== 'history' && detailed ? detailLine(item) : null}
        {opts.kind === 'auto' && P.isSpread(item) ? (
          <Text style={{ color: colors.manual, fontWeight: '700', fontSize: 11, letterSpacing: 0.5, marginTop: 2 }}>
            MANUAL
          </Text>
        ) : null}
      </View>
      <Text style={styles.muted}>{formatMs(item.track.durationMs)}</Text>
      {opts.kind === 'manual' ? (
        <>
          <IconButton label="↑" disabled={opts.index === 0} onPress={() => party.moveManual(item.key, -1)} />
          <IconButton
            label="↓"
            disabled={opts.index === upcoming.length - 1}
            onPress={() => party.moveManual(item.key, 1)}
          />
          <IconButton
            label="⇅"
            color={colors.auto}
            disabled={s.auto.length === 0}
            onPress={() => party.spreadManual(item.key)}
          />
          <IconButton label="✕" color={colors.muted} onPress={() => party.removeManual(item.key)} />
        </>
      ) : null}
      {opts.kind === 'auto' ? (
        <>
          {P.isSpread(item) ? (
            <IconButton label="↕" onPress={() => router.push(`/choose-spot?key=${encodeURIComponent(item.key)}`)} />
          ) : null}
          <IconButton label="⤒" color={colors.manual} onPress={() => party.keepAuto(item.key)} />
          <IconButton label="✕" color={colors.muted} onPress={() => party.replaceAuto(item.key)} />
        </>
      ) : null}
    </Pressable>
  );

  /** "End party" mode: a bar after the last song that will play. */
  const endKey = P.lastSongKey(s);
  const endBar = (item: PartyItem) =>
    item.key === endKey ? (
      <View
        key="end-of-party"
        style={{ height: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.warn }}
      >
        <Text style={{ color: colors.accentText, fontSize: 14, fontWeight: '800', letterSpacing: 0.4 }}>
          End of Party
        </Text>
      </View>
    ) : null;

  const total = P.totalMs(s);
  const previewItem = party.previewKey ? (P.allItems(s).find((i) => i.key === party.previewKey) ?? null) : null;
  const previewOn = !!previewItem && pb?.trackUri === previewItem.track.uri;
  // Plain render functions, not components: a component defined here would be a new type on every
  // render, so React would rebuild it (and lose its state) on every playback check.
  const previewBar = () => (
    <View style={{ gap: 6, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: colors.divider }}>
      {previewItem ? (
        <>
          <View style={{ height: 3, borderRadius: 2, backgroundColor: colors.divider }}>
            <View
              style={{
                height: 3,
                borderRadius: 2,
                backgroundColor: colors.auto,
                width: `${previewOn ? Math.min(100, (pb!.progressMs / Math.max(1, previewItem.track.durationMs)) * 100) : 0}%`,
              }}
            />
          </View>
          <View style={styles.row}>
            <Text numberOfLines={1} style={[styles.text, { flex: 1, fontWeight: '600' }]}>
              {previewItem.track.name}
            </Text>
            <Text style={styles.muted}>
              {previewOn ? formatMs(pb!.progressMs) : '0:00'} / {formatMs(previewItem.track.durationMs)}
            </Text>
            {previewOn && pb?.isPlaying ? (
              <Button
                small
                kind="secondary"
                title="Tap bpm"
                onPress={() => {
                  setShowActions(false);
                  setSheetKey(previewItem.key);
                }}
              />
            ) : null}
          </View>
        </>
      ) : (
        <Text style={styles.muted}>Listen through the plan: songs play in order, nothing is used up or changed.</Text>
      )}
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <IconButton label="⏮" onPress={() => party.previewStep(-1)} disabled={!previewItem} />
        <Pressable
          onPress={party.previewToggle}
          style={{
            width: 46,
            height: 46,
            borderRadius: 23,
            backgroundColor: colors.text,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: colors.bg, fontSize: 18, fontWeight: '800' }}>
            {previewOn && pb?.isPlaying ? '❚❚' : '▶'}
          </Text>
        </Pressable>
        <IconButton label="⏭" onPress={() => party.previewStep(1)} disabled={!previewItem} />
        <Button
          small
          kind="secondary"
          title="⏭ 25%"
          onPress={() => party.previewStep(1, 0.25)}
          disabled={!previewItem}
        />
        {previewItem ? (
          <Button small kind="ghost" title="Stop" onPress={party.previewStop} />
        ) : (
          <View style={{ width: 40 }} />
        )}
      </View>
    </View>
  );
  const planTime = () => (
    <View style={[styles.card, { marginHorizontal: 12, marginBottom: 8, gap: 6 }]}>
      <View style={styles.row}>
        <Text style={[styles.text, { fontWeight: '600', flex: 1 }]}>Play time</Text>
        <Text style={{ color: colors.text, fontSize: 18, fontWeight: '700' }}>{formatLong(total)}</Text>
        <Text style={styles.muted}> of {formatHm(s.planMs ?? 0)}</Text>
      </View>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.divider }}>
        <View
          style={{
            height: 6,
            borderRadius: 3,
            width: `${Math.min(100, (total / Math.max(1, s.planMs ?? 1)) * 100)}%`,
            backgroundColor: total >= (s.planMs ?? 0) ? colors.ok : colors.warn,
          }}
        />
      </View>
      <View style={styles.row}>
        <Text style={[styles.muted, { flex: 1 }]}>
          {s.manual.length + s.auto.length} songs · {s.manual.length + spreadCount} manual,{' '}
          {s.auto.length - spreadCount} auto
        </Text>
        <Pressable onPress={() => setPlanOpen(true)}>
          <Text style={{ color: colors.auto, fontWeight: '600' }}>Change</Text>
        </Pressable>
      </View>
    </View>
  );

  /** Blend card: in a plan the chart and "Fit to play time"; live, the share now. */
  const blendCard = () => {
    if (!blend) return null;
    const scale = plan ? blendScale(blend, s.planMs, s.blendFit) : 1;
    const colorOf = targetColors(blend);
    if (plan) {
      const fit = s.blendFit !== false;
      return (
        <View style={[styles.card, { marginHorizontal: 12, marginBottom: 8, gap: 6 }]}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.text, { fontWeight: '600' }]}>Fit to play time</Text>
              <Text style={styles.muted}>
                {fit ? `Blend "${blend.name}" stretched to ${formatHm(s.planMs ?? 0)}` : `Keyframes at their own times`}
              </Text>
            </View>
            <Switch
              value={fit}
              onValueChange={(v) => void party.setBlendFit(v)}
              trackColor={{ true: colors.accent, false: colors.border }}
              thumbColor={colors.text}
            />
          </View>
          <BlendChart blend={blend} scale={scale} height={90} />
          <Text style={styles.muted}>
            {blendSummary(data, blend, scale)}
            {scale !== 1 ? ` (was ${blendSummary(data, blend)})` : ''}
          </Text>
          <Text style={[styles.muted, { fontSize: 12 }]}>
            Changing this or the play time only affects new songs. Use "Regenerate from here" on a song to re-pick the
            rest.
          </Text>
        </View>
      );
    }
    const elapsed = current
      ? s.manual.slice(0, cur).reduce((sum, i) => sum + i.track.durationMs, 0) +
        (pb && pb.trackUri === current.track.uri ? pb.progressMs : 0)
      : 0;
    const at = blendAt(blend, elapsed);
    if (!at) return null;
    const changing = at.toShare > 0;
    const pctTo = Math.round(at.toShare * 100);
    const next = [...blend.keys].sort((a, b) => a.atMs - b.atMs).find((k) => k.atMs > elapsed);
    return (
      <View style={[styles.card, { marginHorizontal: 12, marginBottom: 8, gap: 6 }]}>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.text, { fontWeight: '600' }]}>Now at {formatHm(elapsed)}</Text>
            <Text style={styles.muted}>
              {changing && next
                ? `changing to ${targetName(data, at.to)} until ${formatHm(next.atMs)}`
                : next
                  ? `${targetName(data, at.from)} until ${formatHm(next.atMs)}`
                  : `${targetName(data, at.from)} from here on`}
            </Text>
          </View>
          <Text style={[styles.text, { fontWeight: '700' }]}>
            {changing
              ? `${100 - pctTo}% ${targetName(data, at.from)} · ${pctTo}% ${targetName(data, at.to)}`
              : `100% ${targetName(data, at.from)}`}
          </Text>
        </View>
        <View style={{ height: 8, borderRadius: 4, overflow: 'hidden', flexDirection: 'row' }}>
          <View style={{ flex: 1 - at.toShare, backgroundColor: colorOf(at.from) }} />
          <View style={{ flex: at.toShare, backgroundColor: colorOf(at.to) }} />
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={[styles.row, { paddingHorizontal: 6, paddingTop: 18, paddingBottom: 10 }]}>
          <IconButton label="‹" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
          <Pressable style={{ flex: 1, minWidth: 0 }} onPress={openSource}>
            <View style={[styles.row, { gap: 8 }]}>
              <Text style={[styles.title, { fontSize: 24, flexShrink: 1 }]} numberOfLines={1}>
                {s.name}
              </Text>
              {plan ? <Badge label="PLAN" color={colors.auto} /> : null}
            </View>
            <Text style={styles.muted} numberOfLines={1}>
              {sourceLabel} · {backupLabel} ▾
            </Text>
          </Pressable>
          {plan ? null : (
            <Button small kind="secondary" title="End" onPress={() => setEndOpen(true)} style={{ marginRight: 8 }} />
          )}
          {plan ? null : (
            <Button
              small
              kind="secondary"
              title="Save"
              onPress={() => router.push('/save')}
              style={{ marginRight: 12 }}
            />
          )}
        </View>

        {plan ? planTime() : null}
        {blendCard()}

        <View style={{ paddingHorizontal: 12, gap: 8 }}>
          {party.otherPlaying ? (
            <View style={{ gap: 6 }}>
              <Banner
                text={`"${party.otherPlaying.name}" is playing and goes on.${plan ? '' : ' Press play here to switch to this party.'}`}
                color={colors.accent}
              />
              <Button
                small
                kind="secondary"
                title="Show the playing party"
                onPress={() => party.openParty(party.otherPlaying!.id)}
                style={{ alignSelf: 'flex-start' }}
              />
            </View>
          ) : null}
          {party.connectionLost && !plan ? (
            <View style={{ gap: 6 }}>
              <Banner
                text="Can't reach Spotify. Retrying every few seconds. Spotify keeps playing the song it has, plus the next one, which is already in its queue."
                color={colors.warn}
              />
              <Button
                small
                kind="secondary"
                title="Retry now"
                onPress={party.retryNow}
                style={{ alignSelf: 'flex-start' }}
              />
            </View>
          ) : null}
          {party.playerMode === 'online' && party.directError && !plan ? (
            <View style={{ gap: 6 }}>
              <Banner
                text="Not connected to the Spotify app on this phone, so playback goes through the internet. Without internet it stops working. Trying again every 30 seconds."
                color={colors.warn}
              />
              <Button
                small
                kind="secondary"
                title="Connect to Spotify app"
                onPress={party.retryDirect}
                style={{ alignSelf: 'flex-start' }}
              />
            </View>
          ) : null}
          {P.usesBackup(s) ? (
            <Banner
              color={colors.backup}
              text={
                s.auto.some((i) => i.source === 'repeat')
                  ? 'Mixes and backup playlist are used up: some songs repeat (marked REPEAT).'
                  : 'The mix playlists ran out: songs marked BACKUP come from the backup playlist.'
              }
            />
          ) : null}
          {party.bpmProgress ? (
            <Banner
              color={colors.auto}
              text={`Getting song tempos for the BPM filter: ${party.bpmProgress.done} of ${party.bpmProgress.total} songs. This is only needed once per song.`}
            />
          ) : null}
          {party.poolWarnings.map((w) => (
            <Banner key={w} text={w} color={colors.warn} />
          ))}
        </View>

        {history.length > 0 ? (
          <Pressable
            onPress={() => setShowHistory((v) => !v)}
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              paddingHorizontal: 18,
              paddingVertical: 9,
              backgroundColor: colors.subtle,
              marginTop: 8,
            }}
          >
            <Text style={styles.muted}>
              {playedCount} played{skippedCount ? ` · ${skippedCount} skipped under 20 s` : ''}
            </Text>
            <Text style={styles.muted}>{showHistory ? 'Hide' : 'Show'}</Text>
          </Pressable>
        ) : null}
        {showHistory ? history.map((i) => row(i, { kind: 'history' })) : null}

        <View style={[styles.row, { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 6 }]}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.manual }} />
          <Text style={[styles.sectionTitle, { marginTop: 0, color: colors.manual }]}>
            Manual · {upcoming.length + (current ? 1 : 0)}
          </Text>
          {spreadCount > 0 ? <Text style={[styles.muted, { flex: 1 }]}>· {spreadCount} more spread below</Text> : null}
          {spreadCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={party.bringBack}
              style={({ pressed }) => ({
                borderWidth: 1,
                borderColor: colors.manual,
                borderRadius: 10,
                paddingHorizontal: 10,
                paddingVertical: 5,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Text style={{ color: colors.manual, fontWeight: '700', fontSize: 12 }}>⤒ Bring back</Text>
            </Pressable>
          ) : null}
        </View>
        {current ? [row(current, { kind: 'current' }), endBar(current)] : null}
        {upcoming.map((i, index) => [row(i, { kind: 'manual', index }), endBar(i)])}
        <View style={[styles.row, { paddingRight: 14 }]}>
          <Pressable
            onPress={() => router.push('/search')}
            style={{ paddingHorizontal: 18, height: 46, justifyContent: 'center', flex: 1 }}
          >
            <Text style={{ color: colors.manual, fontWeight: '600', fontSize: 14 }}>+ Add songs</Text>
          </Pressable>
          {upcoming.length > 1 && s.auto.length > 0 ? (
            <Button small kind="secondary" title="⇅ Spread all manual songs" onPress={party.spreadAll} />
          ) : null}
        </View>

        <View
          style={{
            paddingHorizontal: 18,
            paddingTop: 12,
            paddingBottom: 6,
            borderTopWidth: 1,
            borderTopColor: colors.border,
            borderStyle: 'dashed',
          }}
        >
          <View style={styles.row}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.auto }} />
            <Text style={[styles.sectionTitle, { marginTop: 0, color: colors.auto, flex: 1 }]}>Auto-generated</Text>
            {party.busy ? <ActivityIndicator size="small" color={colors.auto} /> : null}
          </View>
          <Text style={styles.muted}>{sourceLabel}</Text>
        </View>
        {party.busy && s.source ? (
          <View
            style={{
              marginHorizontal: 12,
              marginVertical: 8,
              padding: 14,
              borderRadius: 14,
              backgroundColor: colors.auto + '1A',
              borderWidth: 1,
              borderColor: colors.auto + '55',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <ActivityIndicator color={colors.auto} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.text, { fontWeight: '600' }]}>
                {s.auto.length === 0 ? 'Picking songs…' : 'Updating auto songs…'}
              </Text>
              <Text style={styles.muted}>
                {party.loadProgress && party.loadProgress.done < party.loadProgress.total
                  ? `Loading playlists from Spotify: ${party.loadProgress.done} of ${party.loadProgress.total}. The first time can take a moment.`
                  : party.bpmProgress
                    ? `Getting song tempos: ${party.bpmProgress.done} of ${party.bpmProgress.total}.`
                    : 'Choosing songs with your mixes.'}
              </Text>
            </View>
          </View>
        ) : null}
        {s.auto.map((i) => [row(i, { kind: 'auto' }), endBar(i)])}
        {!s.source ? (
          <View style={{ padding: 18 }}>
            <Button kind="secondary" title="Choose a mix, structure or blend" onPress={openSource} />
          </View>
        ) : s.auto.length === 0 && !party.busy ? (
          <View style={{ padding: 18, gap: 8 }}>
            <Text style={styles.muted}>No auto songs yet.</Text>
            <Button kind="secondary" title="Generate songs" onPress={party.refill} disabled={party.busy} />
          </View>
        ) : null}
      </ScrollView>
      <View style={{ height: 0, zIndex: 5 }}>
        <UndoBar />
      </View>

      {/* Below the list, not in it, so it is seen however far that is scrolled. */}
      {party.error ? (
        <View style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 6 }}>
          <Banner text={party.error} color={colors.danger} onClose={party.clearError} />
          {party.error === noDevice() ? (
            <Button
              small
              kind="secondary"
              title="Open Spotify"
              onPress={() => void openSpotifyApp()}
              style={{ alignSelf: 'flex-start' }}
            />
          ) : null}
        </View>
      ) : null}

      {/* "End party" mode */}
      {endPlan ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingHorizontal: 18,
            paddingVertical: 10,
            backgroundColor: colors.warn + '22',
            borderTopWidth: 1,
            borderTopColor: colors.warn,
          }}
        >
          <Text style={{ flex: 1, color: colors.warn, fontWeight: '600' }}>
            {endPlan.songs <= 1 ? 'Last song of the party' : `Party ends after ${endPlan.songs} songs`} · about{' '}
            {Math.max(1, Math.ceil(endPlan.ms / 60000))} min left
          </Text>
          <Button small kind="ghost" title="Cancel" onPress={() => party.setEndAfter(null)} />
        </View>
      ) : party.ended ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingHorizontal: 18,
            paddingVertical: 10,
            backgroundColor: colors.ok + '22',
            borderTopWidth: 1,
            borderTopColor: colors.ok,
          }}
        >
          <Text style={{ flex: 1, color: colors.ok, fontWeight: '600' }}>
            The party has ended. Press play to go on.
          </Text>
          <IconButton label="✕" color={colors.ok} onPress={party.clearEnded} />
        </View>
      ) : null}

      {/* Plan-ahead: save / refill / start instead of a player */}
      {plan ? (
        <View
          style={{
            backgroundColor: colors.card,
            padding: 14,
            gap: 8,
            borderTopWidth: 1,
            borderTopColor: colors.divider,
          }}
        >
          {previewBar()}
          <Button
            title="⤓ Save whole list to Spotify"
            onPress={() => router.push('/save')}
            disabled={P.allItems(s).length === 0}
          />
          <View style={[styles.row, { gap: 8 }]}>
            <Button
              kind="secondary"
              small
              title={`↻ Refill to ${formatHm(s.planMs ?? 0)}`}
              style={{ flex: 1 }}
              onPress={party.refill}
              disabled={party.busy}
            />
            <Button
              kind="secondary"
              small
              title="▶ Start as live party"
              style={{ flex: 1 }}
              disabled={P.allItems(s).length === 0}
              onPress={async () => {
                if (
                  await confirm(
                    'Start as live party',
                    `Copies "${s.name}" into a new live party with the same songs. The plan stays as it is.`,
                    'Start',
                  )
                )
                  await party.startPlanAsLive();
              }}
            />
          </View>
        </View>
      ) : (
        <View
          style={{
            backgroundColor: colors.card,
            paddingHorizontal: 18,
            paddingTop: 10,
            paddingBottom: 12,
            borderTopWidth: 1,
            borderTopColor: colors.divider,
          }}
        >
          <View style={{ height: 4, borderRadius: 2, backgroundColor: colors.divider }}>
            <View
              style={{
                height: 4,
                borderRadius: 2,
                backgroundColor: colors.manual,
                width: `${onCurrent && pb!.durationMs ? Math.min(100, (pb!.progressMs / pb!.durationMs) * 100) : 0}%`,
              }}
            />
          </View>
          <View style={[styles.row, { justifyContent: 'space-between', marginTop: 4 }]}>
            <Text style={styles.muted}>{onCurrent ? formatMs(pb!.progressMs) : '0:00'}</Text>
            <Pressable
              onPress={() => {
                setDevicesOpen(true);
                void party.loadDevices();
              }}
            >
              <Text style={styles.muted}>
                <Text style={{ textDecorationLine: 'underline' }}>{pb?.device?.name ?? 'Device'}</Text>
                <Text style={{ color: party.playerMode === 'direct' ? colors.ok : colors.muted }}>
                  {party.playerMode === 'direct' ? ' · direct' : ' · web'}
                </Text>
              </Text>
            </Pressable>
            <Text style={styles.muted}>{current ? formatMs(current.track.durationMs) : '0:00'}</Text>
          </View>
          <View style={[styles.row, { marginTop: 6, gap: 12 }]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={[styles.text, { fontWeight: '600' }]}>
                {current?.track.name ?? 'Not started'}
              </Text>
              <Text numberOfLines={1} style={styles.muted}>
                {current ? <BpmPrefix track={current.track} /> : null}
                {next ? `Next: ${next.track.name}` : 'Nothing queued'}
              </Text>
            </View>
            {current && playingHere ? (
              <Pressable
                accessibilityLabel="Tap the tempo of this song"
                onPress={() => {
                  setShowActions(false);
                  setSheetKey(current.key);
                }}
                style={{
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 10,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                }}
              >
                <Text style={[styles.text, { fontSize: 12, fontWeight: '700' }]}>Tap bpm</Text>
              </Pressable>
            ) : null}
            <IconButton label="⏮" onPress={party.restart} disabled={!current} />
            <Pressable
              accessibilityLabel={playingHere ? 'Pause' : 'Play'}
              onPress={playingHere ? party.pause : party.play}
              style={{
                width: 52,
                height: 52,
                borderRadius: 26,
                backgroundColor: colors.text,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: colors.bg, fontSize: 20, fontWeight: '800' }}>{playingHere ? '❚❚' : '▶'}</Text>
            </Pressable>
            <IconButton label="⏭" onPress={party.skip} disabled={!next} />
          </View>
        </View>
      )}

      {/* Song actions */}
      <Sheet
        visible={!!sheetItem}
        onClose={() => {
          setSheetKey(null);
          setShowActions(false);
        }}
      >
        {sheetItem ? (
          <>
            {/* The song that's playing: its menu is the tempo panel. Any other song: no tempo
                part, because you can't tap or confirm a song you don't hear. */}
            {/* ▶ From 25% is in this sheet, which covers the message on the screen. */}
            {sheetIsCurrent && plan && party.error ? (
              <View style={{ marginBottom: 10 }}>
                <Banner
                  text={party.error === noDevice() ? noDevice('tap ▶ From 25%') : party.error}
                  color={colors.danger}
                  onClose={party.clearError}
                />
              </View>
            ) : null}
            {sheetIsCurrent ? (
              <TempoPanel
                key={sheetItem.key}
                plain
                track={sheetItem.track}
                playing={!!pb?.isPlaying && pb.trackUri === sheetItem.track.uri}
                onPlayFrom25={plan ? () => void party.previewPlay(sheetItem.key, 0.25) : undefined}
                onDone={() => setSheetKey(null)}
                onCancel={() => setSheetKey(null)}
                footer={
                  plan ? <Button kind="ghost" title="More actions…" onPress={() => setShowActions(true)} /> : undefined
                }
              />
            ) : (
              <>
                <Text style={[styles.title, { fontSize: 18 }]} numberOfLines={2}>
                  {sheetItem.track.name}
                </Text>
                <Text style={styles.muted}>
                  <BpmPrefix track={sheetItem.track} />
                  {sheetItem.track.artists.join(', ')} · {formatMs(sheetItem.track.durationMs)}
                </Text>
                <View style={{ marginTop: 10 }}>
                  <TagChips tracks={[sheetItem.track]} />
                </View>
                {sheetIsSpread ? (
                  <Text
                    style={[
                      styles.muted,
                      { backgroundColor: colors.subtle, padding: 10, borderRadius: 10, marginTop: 10 },
                    ]}
                  >
                    A manual song spread among the auto songs. It keeps its place when auto songs change.
                  </Text>
                ) : null}
                {sheetIsAuto ? (
                  <Text
                    style={[
                      styles.muted,
                      { backgroundColor: colors.subtle, padding: 10, borderRadius: 10, marginTop: 10 },
                    ]}
                  >
                    {sheetItem.source === 'backup'
                      ? 'From the backup playlist, because the mix playlists ran out.'
                      : sheetItem.source === 'repeat'
                        ? 'A repeat: every playlist for this slot is used up.'
                        : `Picked by mix "${rulesetName(sheetItem.rulesetId)}"${
                            sheetItem.via?.kind === 'structure'
                              ? `, a step of structure "${targetName(data, sheetItem.via)}" in the blend`
                              : ''
                          }. Replace keeps this mix.`}
                  </Text>
                ) : null}
                <View style={{ marginTop: 6 }}>
                  {sheetIsSpread ||
                  (!sheetInAuto &&
                    !P.isLocked(s, sheetItem.key) &&
                    sheetItem.key !== s.currentKey &&
                    s.auto.length > 0) ? (
                    <SheetAction
                      icon="↕"
                      color={colors.manual}
                      label="Choose the spot"
                      detail="You choose its place among the auto songs."
                      onPress={() => {
                        setSheetKey(null);
                        router.push(`/choose-spot?key=${encodeURIComponent(sheetItem.key)}`);
                      }}
                    />
                  ) : null}
                  {sheetIsSpread ? (
                    <>
                      <SheetAction
                        icon="⤒"
                        color={colors.manual}
                        label="Move back to manual list"
                        detail="Goes to the end of the manual list. Its place here closes."
                        onPress={() => {
                          party.keepAuto(sheetItem.key);
                          setSheetKey(null);
                        }}
                      />
                    </>
                  ) : null}
                  {!sheetInAuto &&
                  !P.isLocked(s, sheetItem.key) &&
                  sheetItem.key !== s.currentKey &&
                  s.auto.length > 0 ? (
                    <SheetAction
                      icon="⇅"
                      color={colors.auto}
                      label="Spread"
                      detail="Moves it to a random spot among the auto songs (not the next 2). ⤒ brings it back."
                      onPress={() => {
                        party.spreadManual(sheetItem.key);
                        setSheetKey(null);
                      }}
                    />
                  ) : null}
                  {sheetIsAuto ? (
                    <>
                      <SheetAction
                        icon="⤒"
                        color={colors.manual}
                        label="Move to manual"
                        detail="Goes to the end of the manual list. A new song from the same mix takes its place here."
                        onPress={() => {
                          party.keepAuto(sheetItem.key);
                          setSheetKey(null);
                        }}
                      />
                      <SheetAction
                        icon="⇄"
                        color={colors.auto}
                        label="Replace this song"
                        detail="Removes it and picks another from the same mix, same position."
                        onPress={() => {
                          party.replaceAuto(sheetItem.key);
                          setSheetKey(null);
                        }}
                      />
                      <SheetAction
                        icon="☰"
                        color={colors.auto}
                        label="Choose from the mix…"
                        detail="You pick the song for this spot."
                        onPress={() => {
                          setSheetKey(null);
                          router.push(`/choose-song?key=${encodeURIComponent(sheetItem.key)}`);
                        }}
                      />
                      <SheetAction
                        icon="↻"
                        color={colors.auto}
                        label="Regenerate from here"
                        detail="Replaces this song and every auto song after it."
                        onPress={() => {
                          party.regenerateFrom(sheetItem.key);
                          setSheetKey(null);
                        }}
                      />
                    </>
                  ) : null}
                  {plan ? (
                    <>
                      <SheetAction
                        icon="▶"
                        color={colors.auto}
                        label="Listen from here"
                        detail="Plays this song, then goes on down the plan. The plan doesn't change."
                        onPress={() => {
                          party.previewPlay(sheetItem.key);
                          setSheetKey(null);
                        }}
                      />
                      <SheetAction
                        icon="▶"
                        color={colors.auto}
                        label="Listen from 25 %"
                        detail="Starts a quarter into the song, to check it quickly."
                        onPress={() => {
                          party.previewPlay(sheetItem.key, 0.25);
                          setSheetKey(null);
                        }}
                      />
                    </>
                  ) : null}
                  {!plan && !P.isLocked(s, sheetItem.key) ? (
                    <SheetAction
                      icon="▶"
                      color={colors.muted}
                      label="Play now"
                      detail="Jumps here. Songs skipped over stay in the list."
                      onPress={() => {
                        party.playNow(sheetItem.key);
                        setSheetKey(null);
                      }}
                    />
                  ) : null}
                  {sheetIsSpread ? (
                    <SheetAction
                      icon="✕"
                      color={colors.danger}
                      label="Remove"
                      detail="Removes the song and its place. Nothing takes its place."
                      onPress={() => {
                        party.replaceAuto(sheetItem.key);
                        setSheetKey(null);
                      }}
                    />
                  ) : !sheetIsAuto && !P.isLocked(s, sheetItem.key) ? (
                    <SheetAction
                      icon="✕"
                      color={colors.danger}
                      label="Remove"
                      onPress={() => {
                        party.removeManual(sheetItem.key);
                        setSheetKey(null);
                      }}
                    />
                  ) : null}
                </View>
                <Button
                  kind="secondary"
                  title="Cancel"
                  style={{ marginTop: 14 }}
                  onPress={() => {
                    setSheetKey(null);
                    setShowActions(false);
                  }}
                />
              </>
            )}
          </>
        ) : null}
      </Sheet>

      {/* Source picker */}
      <Sheet visible={sourceOpen} onClose={() => setSourceOpen(false)}>
        <>
          <Text style={[styles.title, { fontSize: 18 }]}>Auto songs come from</Text>
          <Text style={styles.muted}>Changing this regenerates all upcoming auto songs.</Text>
          <RecentSongs source={s.source} value={recent} onChange={setRecent} />
          {s.source && recentChanged ? (
            <View style={{ marginTop: 10, gap: 6 }}>
              <Button
                title="Apply and pick new songs"
                onPress={() => {
                  party.setSource(s.source, recent);
                  setSourceOpen(false);
                }}
              />
              <Text style={styles.muted}>Or choose a source below to change both.</Text>
            </View>
          ) : null}
          <SourceActions
            data={data}
            onPick={(src) => {
              party.setSource(src, recent);
              setSourceOpen(false);
            }}
          />
          <SheetAction
            icon="∅"
            color={colors.muted}
            label="No auto songs"
            detail="Only play the manual list"
            onPress={() => {
              party.setSource(null);
              setSourceOpen(false);
            }}
          />
          {data.rulesets.length === 0 ? (
            <Text style={[styles.muted, { marginTop: 10 }]}>Create a mix in the Rules tab first.</Text>
          ) : null}
          <Text style={[styles.muted, { marginTop: 12 }]}>The backup playlist is set in Settings.</Text>
          <SheetAction
            icon="✎"
            label={plan ? 'Rename this plan' : 'Rename this party'}
            detail={s.name}
            onPress={() => {
              setSourceOpen(false);
              setRenameOpen(true);
            }}
          />
          <SheetAction
            icon="✕"
            color={colors.danger}
            label={plan ? 'Delete this plan' : 'Delete this party'}
            detail="Removes it from this device. A playlist saved to Spotify stays there."
            onPress={async () => {
              setSourceOpen(false);
              if (
                await confirm(
                  plan ? 'Delete plan' : 'Delete party',
                  `Delete "${s.name}" from this device? A playlist saved to Spotify stays there.`,
                  'Delete',
                )
              ) {
                party.deleteParty(s.id);
                router.replace('/');
              }
            }}
          />
        </>
      </Sheet>

      <RenameSheet
        visible={renameOpen}
        title={plan ? 'Rename plan' : 'Rename party'}
        name={s.name}
        onSave={(n) => party.renameParty(s.id, n)}
        onClose={() => setRenameOpen(false)}
      />

      {/* End party */}
      <Sheet visible={endOpen} onClose={() => setEndOpen(false)}>
        <Text style={[styles.title, { fontSize: 18 }]}>End party</Text>
        <Text style={[styles.muted, { marginTop: 4 }]}>
          After the current song, play this many more songs, then stop. You can cancel any time.
        </Text>
        <View style={[styles.row, { justifyContent: 'center', gap: 24, marginVertical: 18 }]}>
          <Button kind="secondary" title="−" onPress={() => setEndCount((n) => Math.max(0, n - 1))} />
          <Text style={[styles.title, { fontSize: 32, minWidth: 48, textAlign: 'center' }]}>{endCount}</Text>
          <Button kind="secondary" title="+" onPress={() => setEndCount((n) => Math.min(50, n + 1))} />
        </View>
        <Button
          title={
            endCount === 0
              ? 'Stop after the current song'
              : `End after ${endCount} more song${endCount === 1 ? '' : 's'}`
          }
          onPress={() => {
            party.setEndAfter(endCount);
            setEndOpen(false);
          }}
        />
        {s.endAfter != null ? (
          <Button
            kind="ghost"
            title="Cancel end of party"
            onPress={() => {
              party.setEndAfter(null);
              setEndOpen(false);
            }}
            style={{ marginTop: 10 }}
          />
        ) : null}
      </Sheet>

      {/* Devices */}
      <Sheet visible={devicesOpen} onClose={() => setDevicesOpen(false)}>
        <Text style={[styles.title, { fontSize: 18 }]}>Play on</Text>
        <Text style={styles.muted}>Open Spotify on the device first if it is not listed.</Text>
        {party.devices.map((d) => (
          <SheetAction
            key={d.id}
            icon={d.isActive ? '●' : '○'}
            color={d.isActive ? colors.ok : colors.muted}
            label={d.name}
            detail={d.type}
            onPress={() => {
              party.setDeviceId(d.id);
              setDevicesOpen(false);
            }}
          />
        ))}
        <Button kind="secondary" title="Refresh" style={{ marginTop: 14 }} onPress={party.loadDevices} />
      </Sheet>

      <Sheet visible={planOpen} onClose={() => setPlanOpen(false)}>
        <Text style={[styles.title, { fontSize: 18 }]}>Play time</Text>
        <Text style={[styles.muted, { marginBottom: 10 }]}>
          Auto songs are added or removed at the end until the list reaches this play time.
        </Text>
        <PlanTimeInput value={s.planMs ?? 0} onChange={(ms) => void party.setPlanMs(ms)} />
        <Button kind="secondary" title="Done" style={{ marginTop: 14 }} onPress={() => setPlanOpen(false)} />
      </Sheet>
    </SafeAreaView>
  );
}
