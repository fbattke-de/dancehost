import React, { useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { CHECK_IDS, CHECK_LIMITS } from '../engine/checks';
import { countFaster, countSlower, MIN_TEMPOS, type TempoQuarters } from '../engine/overview';
import type { CheckId, PlanChecks } from '../engine/types';
import { CHECK_NAMES, checkDetail, quarterText } from '../lib/overviewText';
import { Sheet } from './Sheet';
import { Button, Chip, colors, IconButton, styles } from './ui';

/** What the sheet has to know about the plan. */
export interface CheckFacts {
  /** The limits in use. */
  fast: number | null;
  slow: number | null;
  artistSpacing: number;
  /** The tempos the suggestion is made from, and where those songs are ("this plan"). */
  bpms: number[];
  quarters: TempoQuarters;
  where: string;
  tags: string[];
}

const WITH_LIMIT: CheckId[] = ['fast', 'slow', 'jump', 'tag', 'artistOften', 'artistClose'];

/** − value + */
function Stepper({
  value,
  text,
  steps,
  range: [min, max],
  onChange,
  name,
}: {
  value: number;
  text: string;
  /** Small to large, for example [1, 5]. */
  steps: number[];
  range: readonly [number, number];
  onChange: (v: number) => void;
  name: string;
}) {
  const button = (by: number) => (
    <Button
      key={by}
      small
      kind="secondary"
      title={`${by < 0 ? '−' : '+'}${steps.length > 1 ? Math.abs(by) : ''}`}
      label={`${name}: ${by < 0 ? 'minus' : 'plus'} ${Math.abs(by)}`}
      disabled={by < 0 ? value <= min : value >= max}
      onPress={() => onChange(Math.min(max, Math.max(min, value + by)))}
      style={{ minWidth: 40 }}
    />
  );
  return (
    <View style={[styles.row, { justifyContent: 'center', gap: 6 }]}>
      {[...steps].reverse().map((s) => button(-s))}
      <Text style={[styles.title, { fontSize: 18, minWidth: 92, textAlign: 'center' }]}>{text}</Text>
      {steps.map(button)}
    </View>
  );
}

const Label = ({ children }: { children: React.ReactNode }) => (
  <Text style={[styles.text, { fontWeight: '600', marginTop: 16, marginBottom: 8 }]}>{children}</Text>
);

/** "What to check": the nine checks with their switches, and a page for each limit. */
export function CheckSettings({
  visible,
  onClose,
  checks,
  onChange,
  facts,
}: {
  visible: boolean;
  onClose: () => void;
  checks: PlanChecks;
  onChange: (c: PlanChecks) => void;
  facts: CheckFacts;
}) {
  const [page, setPage] = useState<CheckId | null>(null);
  const close = () => {
    setPage(null);
    onClose();
  };
  const set = (patch: Partial<PlanChecks>) => onChange({ ...checks, ...patch });
  const turn = (id: CheckId, on: boolean) =>
    set({ off: on ? checks.off.filter((x) => x !== id) : [...checks.off, id] });

  const overview = () => (
    <>
      <Text style={[styles.title, { fontSize: 18 }]}>What to check</Text>
      <Text style={styles.muted}>Tap a check to change its limit. New plans start with what you choose here.</Text>
      {CHECK_IDS.map((id) => {
        const on = !checks.off.includes(id);
        const limit = WITH_LIMIT.includes(id);
        return (
          <View
            key={id}
            style={[styles.row, { minHeight: 58, borderBottomWidth: 1, borderBottomColor: colors.divider }]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${CHECK_NAMES[id]}${limit ? ', change the limit' : ''}`}
              disabled={!limit}
              onPress={() => setPage(id)}
              style={({ pressed }) => ({
                flex: 1,
                minWidth: 0,
                paddingVertical: 8,
                opacity: pressed ? 0.6 : on ? 1 : 0.5,
              })}
            >
              <Text style={[styles.text, { fontWeight: '600' }]}>{CHECK_NAMES[id]}</Text>
              <Text style={[styles.muted, limit && { color: colors.auto }]}>
                {checkDetail(id, checks, facts)}
                {limit ? ' ›' : ''}
              </Text>
            </Pressable>
            <Switch
              accessibilityLabel={CHECK_NAMES[id]}
              value={on}
              onValueChange={(v) => turn(id, v)}
              trackColor={{ true: colors.accent, false: colors.border }}
              thumbColor={colors.text}
            />
          </View>
        );
      })}
      <Button title="Done" style={{ marginTop: 14 }} onPress={close} />
    </>
  );

  const tempoPage = (id: 'fast' | 'slow') => {
    const fast = id === 'fast';
    const own = fast ? checks.fastBpm : checks.slowBpm;
    const limit = fast ? facts.fast : facts.slow;
    const suggestion = facts.quarters[id];
    const row = fast ? checks.fastRow : checks.slowRow;
    const setLimit = (v: number | null) => set(fast ? { fastBpm: v } : { slowBpm: v });
    const word = fast ? 'faster' : 'slower';
    return (
      <>
        <Label>{fast ? 'Fast is above' : 'Slow is below'}</Label>
        {limit === null ? (
          <>
            <Text style={styles.muted}>
              {`There is no suggestion: it needs at least ${MIN_TEMPOS} songs with a known tempo, and ${facts.where} has ${facts.quarters.count}. Until then this check reports nothing, unless you set a limit yourself.`}
            </Text>
            <Button
              small
              kind="secondary"
              title="Set a limit"
              style={{ marginTop: 10, alignSelf: 'flex-start' }}
              onPress={() => setLimit(facts.bpms.length ? (fast ? Math.max : Math.min)(...facts.bpms) : 120)}
            />
          </>
        ) : (
          <>
            <Stepper
              name={fast ? 'Fast is above' : 'Slow is below'}
              value={limit}
              text={`${limit} bpm`}
              steps={[1, 5]}
              range={CHECK_LIMITS.bpm}
              onChange={setLimit}
            />
            {facts.quarters.count > 0 ? (
              <Text style={[styles.muted, { marginTop: 10 }]}>
                {quarterText(
                  id,
                  limit,
                  (fast ? countFaster : countSlower)(facts.bpms, limit),
                  facts.quarters,
                  facts.where,
                )}
              </Text>
            ) : null}
            {own === null ? (
              <Text style={[styles.muted, { marginTop: 6 }]}>
                {`This is the suggestion. It follows the songs in ${facts.where} until you change the number.`}
              </Text>
            ) : (
              <Button
                small
                kind="secondary"
                title={suggestion === null ? 'Remove the limit' : `Use the suggestion (${suggestion} bpm)`}
                style={{ marginTop: 10, alignSelf: 'flex-start' }}
                onPress={() => setLimit(null)}
              />
            )}
          </>
        )}
        <Label>Songs in a row</Label>
        <Stepper
          name="Songs in a row"
          value={row}
          text={String(row)}
          steps={[1]}
          range={CHECK_LIMITS.row}
          onChange={(v) => set(fast ? { fastRow: v } : { slowRow: v })}
        />
        <Text style={[styles.muted, { marginTop: 10 }]}>
          {`${row} ${row === 1 ? 'song' : 'songs in a row'} that ${row === 1 ? 'is' : 'are'} ${word} ${row === 1 ? 'is' : 'are'} fine, ${row + 1} stand out.`}
        </Text>
      </>
    );
  };

  const tagPage = () => {
    const known = [...facts.tags, ...checks.tagGaps.map((g) => g.tag).filter((t) => !facts.tags.includes(t))];
    return (
      <>
        <Text style={[styles.muted, { marginVertical: 10 }]}>
          Choose the tags that should come up regularly, and after how many minutes without one you want to know.
        </Text>
        <View style={styles.wrap}>
          {known.map((t) => {
            const on = checks.tagGaps.some((g) => g.tag === t);
            return (
              <Chip
                key={t}
                label={on ? `✓ ${t}` : t}
                selected={on}
                onPress={() =>
                  set({
                    tagGaps: on
                      ? checks.tagGaps.filter((g) => g.tag !== t)
                      : [...checks.tagGaps, { tag: t, minutes: 30 }],
                  })
                }
              />
            );
          })}
        </View>
        {checks.tagGaps.map((g) => (
          <View key={g.tag}>
            <Label>
              {g.tag}
              {facts.tags.includes(g.tag) ? '' : ' (this tag no longer exists)'}
            </Label>
            <Stepper
              name={g.tag}
              value={g.minutes}
              text={`${g.minutes} min`}
              steps={[5]}
              range={CHECK_LIMITS.minutes}
              onChange={(minutes) =>
                set({ tagGaps: checks.tagGaps.map((x) => (x.tag === g.tag ? { ...x, minutes } : x)) })
              }
            />
          </View>
        ))}
      </>
    );
  };

  const pages: Partial<Record<CheckId, () => React.ReactNode>> = {
    fast: () => tempoPage('fast'),
    slow: () => tempoPage('slow'),
    jump: () => (
      <>
        <Label>More than this share of the bpm span</Label>
        <Stepper
          name="Share of the bpm span"
          value={checks.jumpShare}
          text={`${checks.jumpShare}%`}
          steps={[5]}
          range={CHECK_LIMITS.jumpShare}
          onChange={(jumpShare) => set({ jumpShare })}
        />
        <Text style={[styles.muted, { marginTop: 10 }]}>
          The span goes from the slowest to the fastest song of the plan. Changes under 30 bpm are never reported.
        </Text>
      </>
    ),
    tag: tagPage,
    artistOften: () => (
      <>
        <Label>More songs by one artist than</Label>
        <Stepper
          name="Songs by one artist"
          value={checks.artistMax}
          text={String(checks.artistMax)}
          steps={[1]}
          range={CHECK_LIMITS.artistMax}
          onChange={(artistMax) => set({ artistMax })}
        />
      </>
    ),
    artistClose: () => {
      const apart = checks.artistApart ?? facts.artistSpacing;
      return (
        <>
          <Label>At least this many songs apart</Label>
          <Stepper
            name="Songs apart"
            value={Math.max(1, apart)}
            text={apart > 1 ? String(apart) : 'Off'}
            steps={[1]}
            range={CHECK_LIMITS.artistApart}
            onChange={(artistApart) => set({ artistApart })}
          />
          <Text style={[styles.muted, { marginTop: 10 }]}>
            Songs you added by hand count too.
            {checks.artistApart === null ? ' This is the Artist spacing from Settings, until you change it here.' : ''}
          </Text>
          {checks.artistApart !== null ? (
            <Button
              small
              kind="secondary"
              title={`Use Artist spacing from Settings (${facts.artistSpacing > 1 ? facts.artistSpacing : 'off'})`}
              style={{ marginTop: 10, alignSelf: 'flex-start' }}
              onPress={() => set({ artistApart: null })}
            />
          ) : null}
        </>
      );
    },
  };

  return (
    <Sheet visible={visible} onClose={page ? () => setPage(null) : close}>
      {page ? (
        <>
          <View style={styles.row}>
            <IconButton label="‹" onPress={() => setPage(null)} />
            <Text style={[styles.title, { fontSize: 18, flex: 1 }]}>{CHECK_NAMES[page]}</Text>
          </View>
          {pages[page]?.()}
          <Button title="Done" style={{ marginTop: 20 }} onPress={() => setPage(null)} />
        </>
      ) : (
        overview()
      )}
    </Sheet>
  );
}
