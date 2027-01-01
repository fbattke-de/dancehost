import { router, Stack } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { mixColors } from '../components/Blend';
import { CheckSettings, type CheckFacts } from '../components/CheckSettings';
import { SongRow, TempoChart, TempoLegend, TimeAxis } from '../components/OverviewCharts';
import { SongMenu } from '../components/SongMenu';
import { Banner, Button, colors, confirm, IconButton, Loading, styles } from '../components/ui';
import { UndoBar } from '../components/UndoBar';
import { keepMarks } from '../components/useMarks';
import { readChecks } from '../engine/checks';
import { rulesetIdsOf } from '../engine/generator';
import {
  isByHand,
  lengthOf,
  longestGap,
  mixRows,
  runChecks,
  songInPlace,
  tempoQuarters,
  timeline,
  type Finding,
  type Gap,
  type Spot,
} from '../engine/overview';
import * as P from '../engine/party';
import type { Track } from '../engine/types';
import { bpmOf, isManualBpm, useBpmChanges } from '../lib/bpm';
import { findingText, gapText, minutesOf } from '../lib/overviewText';
import { formatHm } from '../lib/rules';
import { useData } from '../state/data';
import { useParty } from '../state/party';

type Tab = 'tempo' | 'tags' | 'mixes' | 'check';
/** Blocks of songs with a tag. Not violet or orange, which mean auto and manual here. */
const TAG_COLOR = '#9FD3FF';

const wholeBpm = (t: Track) => {
  const v = bpmOf(t.id);
  return v ? Math.round(v) : null;
};
const songCount = (n: number) => `${n} song${n === 1 ? '' : 's'}`;

/** A plan or party at a glance: tempo, tags and mixes over the play time, and what stands out. */
export default function OverviewScreen() {
  const party = useParty();
  const data = useData();
  if (!party.loaded || !data.loaded) return <Loading />;
  return <Overview />;
}

function Overview() {
  const party = useParty();
  const data = useData();
  const s = party.party;
  const tempos = useBpmChanges();
  const [tab, setTab] = useState<Tab>('tempo');
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sliding, setSliding] = useState(false);

  const spots = useMemo(() => timeline(s), [s]);
  const total = lengthOf(spots);
  const [selected, setSelected] = useState<string | null>(() => s.currentKey ?? spots[0]?.item.key ?? null);
  // After a change: the song that is in the place of the selected one now.
  const [before, setBefore] = useState(s);
  if (before !== s) {
    setBefore(s);
    if (selected) setSelected(songInPlace(before, s, selected) ?? spots[0]?.item.key ?? null);
    else if (spots.length) setSelected(spots[0].item.key);
  }

  const { values, confirmed, byHand } = useMemo(
    () => ({
      values: spots.map((x) => wholeBpm(x.item.track)),
      confirmed: spots.map((x) => isManualBpm(x.item.track.id)),
      byHand: spots.map((x) => isByHand(s, x.item)),
    }),
    // Tempos are kept outside React; `tempos` changes with them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [spots, s, tempos],
  );

  const tagsOf = data.tagsOf;
  const tagRows = useMemo(() => {
    const rows = new Map<string, Spot[]>();
    for (const x of spots) for (const t of tagsOf(x.item.track)) rows.set(t, [...(rows.get(t) ?? []), x]);
    const place = (t: string) => {
      const i = data.tagCatalog.indexOf(t);
      return i < 0 ? Infinity : i;
    };
    return [...rows].sort(([a], [b]) => (place(a) === place(b) ? a.localeCompare(b) : place(a) - place(b)));
    // tagsOf is a new function on every render; songTags is what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spots, data.songTags, data.tagCatalog]);
  const untagged = spots.filter((x) => tagsOf(x.item.track).length === 0);

  const rows = useMemo(() => {
    const byId = <T extends { id: string }>(list: T[]) => Object.fromEntries(list.map((x) => [x.id, x]));
    const ofSource = rulesetIdsOf(s.source, byId(data.structures), byId(data.blends));
    return mixRows(spots, ofSource, (id) => data.rulesets.some((r) => r.id === id));
  }, [spots, s.source, data.structures, data.blends, data.rulesets]);
  const mixColor = useMemo(() => mixColors(data.rulesets), [data.rulesets]);

  // ---- Checks ----
  const checks = readChecks(s.checks ?? { ...data.settings.planChecks, fastBpm: null, slowBpm: null });
  // From the songs of the plan or party itself, so the suggestion follows every change of the list.
  const suggestion = useMemo(() => {
    const bpms = values.filter((b): b is number => b !== null);
    return { bpms, quarters: tempoQuarters(bpms) };
  }, [values]);
  const word = P.isPlan(s) ? 'plan' : 'party';
  const facts: CheckFacts = {
    fast: checks.fastBpm ?? suggestion.quarters.fast,
    slow: checks.slowBpm ?? suggestion.quarters.slow,
    artistSpacing: data.settings.artistSpacing,
    bpms: suggestion.bpms,
    quarters: suggestion.quarters,
    where: `this ${word}`,
    tags: data.tagCatalog,
  };
  const findings = runChecks({
    spots,
    // A tag deleted or renamed since would otherwise be missing everywhere.
    checks: { ...checks, tagGaps: checks.tagGaps.filter((g) => data.tagCatalog.includes(g.tag)) },
    fast: facts.fast,
    slow: facts.slow,
    bpmOf: wholeBpm,
    confirmed: (t) => isManualBpm(t.id),
    tagsOf,
    artistSpacing: facts.artistSpacing,
  });
  const songOf = (key: string) => {
    const x = spots.find((y) => y.item.key === key);
    return x && { title: x.item.track.name, startMs: x.startMs };
  };

  const showInList = (keys: string[], label: string, tag?: string) => {
    const id = keepMarks({ partyId: s.id, keys: new Set(keys), label, tag });
    router.push(`/party?marks=${id}`);
  };
  const tapThrough = async () => {
    // Trying songs out takes Spotify away from the party that plays.
    const playing = (party.isLive && party.playback?.isPlaying) || party.otherPlaying;
    if (
      playing &&
      !(await confirm(
        'Tap through the songs',
        'This plays the songs in Spotify, so the music of the party that is playing now stops.',
        'Tap through',
      ))
    )
      return;
    router.push('/bpm/plan');
  };

  const choosing = {
    spots,
    selected,
    onSelect: useCallback((key: string) => setSelected(key), []),
    onSlide: setSliding,
  };
  const at = spots.findIndex((x) => x.item.key === selected);
  const spot = at >= 0 ? spots[at] : null;

  const link = (title: string, onPress: () => void, label?: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={8} onPress={onPress}>
      <Text style={{ color: colors.auto, fontWeight: '600', fontSize: 14 }}>{title}</Text>
    </Pressable>
  );

  /** "Longest time without" for tags or mixes, the longest first. */
  const longest = (list: { key: string; name: string; gap: Gap | null; tag?: string }[]) => (
    <View style={[styles.card, { gap: 0 }]}>
      <Text style={[styles.text, { fontWeight: '700', marginBottom: 4 }]}>Longest time without</Text>
      {[...list]
        .sort((a, b) => length(b.gap) - length(a.gap))
        .map(({ key, name, gap, tag }) => (
          <View
            key={key}
            style={[styles.row, { paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.divider }]}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={[styles.text, { fontWeight: '500' }]}>
                {name}
              </Text>
              <Text style={styles.muted}>{gap ? gapText(gap) : 'In every song'}</Text>
            </View>
            {gap
              ? link(
                  'Show in list',
                  () => showInList(gap.keys, `Without “${name}”: ${gapText(gap)}`, tag),
                  `Show the songs without ${name} in the list`,
                )
              : null}
          </View>
        ))}
    </View>
  );

  const missing = spots.filter((_, i) => values[i] === null);
  const tempoTab = () => (
    <>
      <View style={styles.card}>
        {missing.length < spots.length ? (
          <>
            <TempoChart {...choosing} values={values} confirmed={confirmed} byHand={byHand} />
            <TempoLegend />
          </>
        ) : (
          <Text style={styles.muted}>No tempos are known for these songs yet.</Text>
        )}
      </View>
      {missing.length > 0 ? (
        <View style={[styles.card, styles.row]}>
          <Text style={[styles.muted, { flex: 1 }]}>
            {songCount(missing.length)} without a known tempo {missing.length === 1 ? 'is' : 'are'} not in the chart.
          </Text>
          <Button
            small
            kind="secondary"
            title={missing.length === 1 ? 'Select it' : 'Select next'}
            onPress={() => {
              const next = missing.find((x) => x.startMs > (spot?.startMs ?? -1)) ?? missing[0];
              setSelected(next.item.key);
            }}
          />
          {link('Show in list', () =>
            showInList(
              missing.map((x) => x.item.key),
              `${songCount(missing.length)} without a known tempo`,
            ),
          )}
        </View>
      ) : null}
    </>
  );

  const LABEL = 92;
  const tagsTab = () =>
    tagRows.length === 0 ? (
      <View style={styles.card}>
        <Text style={styles.muted}>None of these songs has tags yet. Tap a song in the list to give it some.</Text>
      </View>
    ) : (
      <>
        <View style={[styles.card, { gap: 4 }]}>
          <Text style={[styles.text, { fontWeight: '700', marginBottom: 4 }]}>What comes when</Text>
          {tagRows.map(([tag, songs]) => (
            <View key={tag} style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text numberOfLines={1} style={[styles.text, { width: LABEL, paddingRight: 8, fontSize: 13 }]}>
                {tag}
              </Text>
              <SongRow {...choosing} songs={songs} color={TAG_COLOR} label={`Songs tagged ${tag}`} />
            </View>
          ))}
          <TimeAxis total={total} left={LABEL} />
          {untagged.length > 0 ? (
            <View style={[styles.row, { marginTop: 4 }]}>
              <Text style={[styles.muted, { flex: 1 }]}>{songCount(untagged.length)} without tags</Text>
              {link('Show in list', () =>
                showInList(
                  untagged.map((x) => x.item.key),
                  `${songCount(untagged.length)} without tags`,
                ),
              )}
            </View>
          ) : null}
        </View>
        {longest(
          tagRows.map(([tag]) => ({
            key: tag,
            name: tag,
            tag,
            gap: longestGap(spots, (x) => tagsOf(x.item.track).includes(tag)),
          })),
        )}
      </>
    );

  const named = rows.map((r) => ({
    ...r,
    key: r.id ?? r.kind,
    name:
      r.kind === 'hand'
        ? 'Added by hand'
        : r.kind === 'backup'
          ? 'Backup playlist'
          : r.kind === 'repeat'
            ? 'Repeated songs'
            : (data.rulesets.find((x) => x.id === r.id)?.name ?? 'Deleted mix'),
    color:
      r.kind === 'hand'
        ? colors.manual
        : r.kind === 'backup'
          ? colors.backup
          : r.kind === 'repeat'
            ? colors.danger
            : (mixColor[r.id ?? ''] ?? colors.auto),
  }));
  const mixesTab = () => (
    <>
      <View style={[styles.card, { gap: 8 }]}>
        <Text style={[styles.text, { fontWeight: '700' }]}>What comes when</Text>
        {named.map((r) => (
          <View key={r.key}>
            <View style={styles.row}>
              <Text numberOfLines={1} style={[styles.text, { flex: 1, fontSize: 13, color: r.color }]}>
                {r.name}
              </Text>
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {songCount(r.spots.length)}
                {r.spots.length ? ` · ${minutesOf(r.spots.reduce((sum, x) => sum + x.endMs - x.startMs, 0))}` : ''}
              </Text>
            </View>
            <View style={{ flexDirection: 'row' }}>
              <SongRow {...choosing} songs={r.spots} color={r.color} label={r.name} />
            </View>
          </View>
        ))}
        <TimeAxis total={total} />
      </View>
      {named.some((r) => r.kind === 'mix')
        ? longest(
            named
              .filter((r) => r.kind === 'mix')
              .map((r) => {
                const mine = new Set(r.spots.map((x) => x.item.key));
                return { key: r.key, name: r.name, gap: longestGap(spots, (x) => mine.has(x.item.key)) };
              }),
          )
        : null}
    </>
  );

  const finding = (f: Finding, i: number) => {
    const { title, text } = findingText(f, songOf);
    return (
      <View
        key={`${f.id}:${i}`}
        style={{ paddingVertical: 10, gap: 6, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}
      >
        <Text style={[styles.text, { fontWeight: '600' }]}>{title}</Text>
        <Text style={styles.muted}>{text}</Text>
        <View style={[styles.row, { gap: 18 }]}>
          {f.id === 'tempo'
            ? link('▶ Tap through these songs', () => void tapThrough())
            : link('Show in list', () => showInList(f.keys, title, f.id === 'tag' ? f.tag : undefined))}
        </View>
      </View>
    );
  };
  const checkTab = () => (
    <>
      <View style={[styles.card, { gap: 0 }]}>
        {findings.length ? (
          findings.map(finding)
        ) : (
          <>
            <Text style={[styles.text, { fontWeight: '600', color: colors.ok }]}>✓ Nothing stands out</Text>
            <Text style={[styles.muted, { marginTop: 4 }]}>
              {checks.off.length === 9
                ? 'All checks are switched off.'
                : 'None of the checks that are on found anything in this list.'}
            </Text>
          </>
        )}
      </View>
      <View style={{ alignItems: 'center', paddingVertical: 6 }}>
        {link('What to check', () => setSettingsOpen(true))}
      </View>
    </>
  );

  const songBox = () => {
    if (!spot) return null;
    const { track } = spot.item;
    const bpm = values[at];
    return (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: colors.card,
          borderTopWidth: 1,
          borderTopColor: colors.divider,
          paddingVertical: 8,
          paddingHorizontal: 4,
        }}
      >
        <IconButton label="‹" disabled={at <= 0} onPress={() => setSelected(spots[at - 1].item.key)} />
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Opens the menu of this song"
            onPress={() => setMenuKey(spot.item.key)}
            style={({ pressed }) => ({
              backgroundColor: colors.cardAlt,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text numberOfLines={1} style={[styles.text, { fontWeight: '600' }]}>
              {track.name}
            </Text>
            <Text numberOfLines={1} style={styles.muted}>
              {formatHm(spot.startMs)} · {bpm === null ? 'no tempo' : `${bpm} bpm`} · {track.artists.join(', ')}
            </Text>
          </Pressable>
          <View style={[styles.row, { justifyContent: 'center', gap: 22 }]}>
            {link('Show in list', () => showInList([spot.item.key], `${formatHm(spot.startMs)}: ${track.name}`))}
            {party.previewKey ? link('❚❚ Stop listening', () => void party.previewStop()) : null}
          </View>
        </View>
        <IconButton label="›" disabled={at >= spots.length - 1} onPress={() => setSelected(spots[at + 1].item.key)} />
      </View>
    );
  };

  const tabs: [Tab, string][] = [
    ['tempo', 'Tempo'],
    ['tags', 'Tags'],
    ['mixes', 'Mixes'],
    ['check', findings.length ? `Check · ${findings.length}` : 'Check'],
  ];
  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={[styles.row, { paddingHorizontal: 6, paddingTop: 18, paddingBottom: 10 }]}>
        <IconButton label="‹" onPress={() => (router.canGoBack() ? router.back() : router.replace('/party'))} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.title, { fontSize: 24 }]}>Overview</Text>
          <Text numberOfLines={1} style={styles.muted}>
            {s.name} · {songCount(spots.length)} · {formatHm(total)}
          </Text>
        </View>
        {party.busy ? <ActivityIndicator size="small" color={colors.auto} style={{ marginRight: 12 }} /> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 12, paddingBottom: 10 }}>
        {tabs.map(([id, title]) => (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === id }}
            onPress={() => setTab(id)}
            style={({ pressed }) => ({
              flexGrow: 1,
              alignItems: 'center',
              paddingVertical: 9,
              paddingHorizontal: 6,
              borderRadius: 8,
              backgroundColor: tab === id ? colors.accent : colors.cardAlt,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text
              numberOfLines={1}
              style={{ fontSize: 14, fontWeight: '600', color: tab === id ? colors.accentText : colors.text }}
            >
              {title}
            </Text>
          </Pressable>
        ))}
      </View>
      <ScrollView
        style={{ flex: 1 }}
        scrollEnabled={!sliding}
        contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 24, gap: 10 }}
      >
        {spots.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.muted}>There are no songs in this {word} yet.</Text>
          </View>
        ) : tab === 'tempo' ? (
          tempoTab()
        ) : tab === 'tags' ? (
          tagsTab()
        ) : tab === 'mixes' ? (
          mixesTab()
        ) : (
          checkTab()
        )}
      </ScrollView>
      <View style={{ height: 0, zIndex: 5 }}>
        <UndoBar />
      </View>
      {party.error ? (
        <View style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
          <Banner text={party.error} color={colors.danger} onClose={party.clearError} />
        </View>
      ) : null}
      {tab === 'check' ? null : songBox()}
      <SongMenu itemKey={menuKey} onClose={() => setMenuKey(null)} />
      <CheckSettings
        visible={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        checks={checks}
        onChange={party.setChecks}
        facts={facts}
      />
    </SafeAreaView>
  );
}

const length = (g: Gap | null) => (g ? g.toMs - g.fromMs : 0);
