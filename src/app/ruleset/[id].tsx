import { numberedName } from '../../engine/names';
import { newKey } from '../../engine/party';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { FormScroll } from '../../components/Keyboard';
import { PlaylistPicker } from '../../components/PlaylistPicker';
import { FilterEditor, FilterSummary } from '../../components/FilterEditor';
import { Banner, Button, colors, confirm, Field, IconButton, styles } from '../../components/ui';
import { useLeaveGuard } from '../../components/LeaveGuard';
import { whenLoaded } from '../../components/whenLoaded';
import { UndoBar } from '../../components/UndoBar';
import { hasFilter, rebalance, validateRuleset } from '../../engine/generator';
import { Slider } from '../../components/Slider';
import type { Ruleset, RulesetEntry } from '../../engine/types';
import { useData } from '../../state/data';
import { useDraft } from '../../state/undo';
import { usedNote, whereUsed } from '../../lib/rules';

function evenSplit(n: number): number[] {
  const base = Math.floor(100 / n);
  return Array.from({ length: n }, (_, i) => base + (i < 100 - base * n ? 1 : 0));
}

function RulesetEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useData();
  const existing = data.rulesets.find((r) => r.id === id);
  const { draft, changed, change, changeWithUndo, rename } = useDraft<Ruleset>(
    () => existing ?? { id: id!, name: 'New mix', entries: [] },
  );
  const [picking, setPicking] = useState(false);
  const [filterAt, setFilterAt] = useState<number | null>(null);
  const errors = validateRuleset(draft);
  const total = draft.entries.reduce((s, e) => s + e.percent, 0);

  // A playlist found by searching Spotify isn't in the user's library: use the name kept in the mix.
  const nameOf = (e: RulesetEntry) => data.playlists.find((p) => p.id === e.playlistId)?.name ?? e.playlistName;

  // While one value is being dragged or typed, the others are spread from where they were when it
  // started, so rounding doesn't pile up on one playlist.
  const base = useRef<number[] | null>(null);
  const startEdit = () => {
    base.current = draft.entries.map((e) => e.percent);
  };
  const endEdit = () => {
    base.current = null;
  };
  const setPercent = (index: number, value: number) => {
    const from =
      base.current && base.current.length === draft.entries.length ? base.current : draft.entries.map((e) => e.percent);
    const next = rebalance(from, index, value);
    change((d) => ({ ...d, entries: d.entries.map((e, i) => ({ ...e, percent: next[i] ?? e.percent })) }));
  };

  /** Why it can't be saved yet. */
  const problem = errors[0] ?? (draft.name.trim() ? null : 'It needs a name.');
  const save = () => data.saveRuleset({ ...draft, name: draft.name.trim() });
  const guard = useLeaveGuard({
    changed,
    name: draft.name.trim() ? `“${draft.name.trim()}”` : 'this mix',
    problem,
    onSave: save,
  });

  return (
    <View style={styles.screen}>
      <FormScroll contentContainerStyle={styles.content}>
        <Stack.Screen options={{ title: existing ? 'Edit mix' : 'New mix' }} />
        <Field value={draft.name} onChangeText={rename} placeholder="Mix name" />
        <Text style={styles.muted}>Changing one percentage adjusts the others so the total stays at 100%.</Text>

        {draft.entries.map((e, i) => (
          <View key={i} style={styles.card}>
            <View style={styles.row}>
              <Text style={[styles.text, { flex: 1, fontWeight: '600' }]}>{nameOf(e)}</Text>
              <IconButton
                label="✕"
                color={colors.danger}
                onPress={() => {
                  const rest = draft.entries.filter((_, j) => j !== i);
                  const split = rest.length ? evenSplit(rest.length) : [];
                  changeWithUndo(`“${nameOf(e)}” removed`, {
                    ...draft,
                    entries: rest.map((x, j) => ({ ...x, percent: split[j] })),
                  });
                }}
              />
            </View>
            {data.canReadSongs(e.playlistId) === false ? (
              <Text style={[styles.muted, { color: colors.warn }]}>Spotify does not let the app read its songs.</Text>
            ) : null}
            <View style={styles.row}>
              <Slider value={e.percent} onChange={(v) => setPercent(i, v)} onStart={startEdit} onEnd={endEdit} />
              <PercentField value={e.percent} onFocus={startEdit} onBlur={endEdit} onChange={(v) => setPercent(i, v)} />
              <Text style={styles.text}>%</Text>
            </View>
            <FilterSummary entry={e} onEdit={() => setFilterAt(i)} />
          </View>
        ))}

        <View style={styles.row}>
          <Button kind="secondary" title="+ Add playlist" onPress={() => setPicking(true)} style={{ flex: 1 }} />
          <Button
            kind="ghost"
            title="Even split"
            disabled={draft.entries.length < 2}
            onPress={() => {
              const split = evenSplit(draft.entries.length);
              changeWithUndo('Split evenly', {
                ...draft,
                entries: draft.entries.map((e, i) => ({ ...e, percent: split[i] })),
              });
            }}
          />
        </View>

        {draft.entries.length > 0 ? (
          <Text style={styles.muted}>
            You can add the same playlist again, for example with another filter: 80% slow songs and 20% fast ones from
            one playlist.
          </Text>
        ) : null}
        <Text style={[styles.text, { color: total === 100 ? colors.ok : colors.danger }]}>Total: {total}%</Text>
        {errors.map((e) => (
          <Banner key={e} text={e} color={colors.danger} />
        ))}

        <Button
          title="Save"
          disabled={!!problem}
          onPress={() => {
            save();
            guard.leave();
          }}
        />
        {existing ? (
          <Button
            kind="secondary"
            title="Clone mix"
            onPress={() => {
              const copy = {
                ...draft,
                id: newKey(),
                name: numberedName(
                  draft.name,
                  data.rulesets.map((x) => x.name),
                ),
              };
              data.saveRuleset(copy);
              guard.leave(() => router.replace(`/ruleset/${copy.id}`));
            }}
          />
        ) : null}
        {existing ? (
          <Button
            kind="danger"
            title="Delete mix"
            onPress={async () => {
              if (
                await confirm(
                  'Delete mix',
                  `Delete "${existing.name}"?${usedNote(whereUsed(data, 'ruleset', existing.id))}`,
                  'Delete',
                )
              ) {
                data.deleteRuleset(existing.id);
                guard.leave();
              }
            }}
          />
        ) : null}

        <FilterEditor
          entry={filterAt != null ? (draft.entries[filterAt] ?? null) : null}
          title={`${filterAt != null && draft.entries[filterAt] ? nameOf(draft.entries[filterAt]) : ''} filter`}
          backTitle={draft.name.trim() || 'Mix'}
          onClose={() => setFilterAt(null)}
          onDone={(next) => {
            const at = filterAt;
            const old = at != null ? draft.entries[at] : null;
            setFilterAt(null);
            if (!old || JSON.stringify(old) === JSON.stringify(next)) return;
            const changed = { ...draft, entries: draft.entries.map((x, j) => (j === at ? next : x)) };
            if (hasFilter(old)) changeWithUndo(hasFilter(next) ? 'Filter changed' : 'Filter removed', changed);
            else change(changed);
          }}
        />
        <PlaylistPicker
          visible={picking}
          title="Add playlist"
          onClose={() => setPicking(false)}
          onPick={(p) => {
            const entries = [...draft.entries, { playlistId: p.id, playlistName: p.name, percent: 0 }];
            const percents =
              entries.length === 1
                ? [100]
                : rebalance(
                    entries.map((e) => e.percent),
                    entries.length - 1,
                    Math.round(100 / entries.length),
                  );
            change({ ...draft, entries: entries.map((e, i) => ({ ...e, percent: percents[i] })) });
            setPicking(false);
          }}
        />
      </FormScroll>
      <UndoBar />
      {guard.question}
    </View>
  );
}

export default whenLoaded(RulesetEditor);

/** Number box for a percentage: free typing, applied as you type, tidied up when you leave it. */
function PercentField({
  value,
  onChange,
  onFocus,
  onBlur,
}: {
  value: number;
  onChange: (v: number) => void;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Field
      style={{ width: 60, textAlign: 'center' }}
      keyboardType="number-pad"
      inputMode="numeric"
      selectTextOnFocus
      value={text ?? String(value)}
      onFocus={() => {
        onFocus();
        setText(String(value));
      }}
      onBlur={() => {
        setText(null);
        onBlur();
      }}
      onChangeText={(t) => {
        const digits = t.replace(/\D/g, '').slice(0, 3);
        setText(digits);
        if (digits !== '') onChange(Math.min(100, Number(digits)));
      }}
    />
  );
}
