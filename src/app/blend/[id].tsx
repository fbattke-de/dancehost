import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { FormScroll } from '../../components/Keyboard';
import { BlendChart, BlendLegend, MixStrip, mixColors, targetColors } from '../../components/Blend';
import { Sheet } from '../../components/Sheet';
import { Button, colors, confirm, Field, IconButton, styles } from '../../components/ui';
import { useLeaveGuard } from '../../components/LeaveGuard';
import { whenLoaded } from '../../components/whenLoaded';
import { UndoBar } from '../../components/UndoBar';
import { blendLengthMs, blendSlot, sameTarget, sortedKeys, type GeneratorContext } from '../../engine/generator';
import type { Blend, BlendKey, BlendTarget } from '../../engine/types';
import { blendSummary, byName, formatHm, structureSummary, targetName, targetPattern } from '../../lib/rules';
import { useData } from '../../state/data';
import { useDraft } from '../../state/undo';

const STEP = 15 * 60_000;
const HOUR = 60 * 60_000;
/** Song length assumed for the preview strip. */
const PREVIEW_SONG_MS = 3.5 * 60_000;

function seeded(seed = 11) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function BlendEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useData();
  const existing = data.blends.find((b) => b.id === id);
  const firstTarget = (): BlendTarget | null => {
    const s = byName(data.structures)[0];
    if (s) return { kind: 'structure', id: s.id };
    const r = byName(data.rulesets)[0];
    return r ? { kind: 'ruleset', id: r.id } : null;
  };
  const { draft, changed, change, changeWithUndo, rename } = useDraft<Blend>(() => {
    if (existing) return existing;
    const t = firstTarget();
    return { id: id!, name: 'New blend', keys: t ? [{ atMs: 0, target: t }] : [] };
  });
  /** Picker sheet: null closed; index of the keyframe to change; 'add' for a new keyframe. */
  const [picker, setPicker] = useState<number | 'add' | null>(null);
  const [addAt, setAddAt] = useState(0);
  const [addTarget, setAddTarget] = useState<BlendTarget | null>(null);

  const mixColor = useMemo(() => mixColors(data.rulesets), [data.rulesets]);
  const colorOf = targetColors(draft);
  const name = (t: BlendTarget) => targetName(data, t);
  const exists = (t: BlendTarget) =>
    t.kind === 'ruleset' ? data.rulesets.some((r) => r.id === t.id) : data.structures.some((s) => s.id === t.id);
  const keys = sortedKeys(draft);
  const lastMs = keys.length ? keys[keys.length - 1].atMs : 0;
  /** Why it can't be saved yet. */
  const problem = !draft.name.trim()
    ? 'It needs a name.'
    : !draft.keys.length || !draft.keys.every((k) => exists(k.target))
      ? 'Every keyframe needs a structure or mix.'
      : null;

  // Preview: the mixes of the songs over the blend, songs of 3½ minutes each.
  const preview = useMemo(() => {
    const ctx = {
      rulesets: {},
      structures: Object.fromEntries(data.structures.map((s) => [s.id, s])),
      pools: {},
      backupPlaylistId: null,
      rng: seeded(),
    } as GeneratorContext;
    const span = Math.max(blendLengthMs(draft) + HOUR / 2, HOUR);
    const n = Math.min(80, Math.ceil(span / PREVIEW_SONG_MS));
    const ids: string[] = [];
    for (let i = 0; i < n; i++) ids.push(blendSlot(ctx, draft, i, i * PREVIEW_SONG_MS).rulesetId ?? '');
    return { ids, span };
  }, [draft, data.structures]);

  const setKeys = (next: BlendKey[]) => change({ ...draft, keys: next });
  const indexOf = (k: BlendKey) => draft.keys.indexOf(k);
  const updateKey = (k: BlendKey, patch: Partial<BlendKey>) =>
    setKeys(draft.keys.map((x) => (x === k ? { ...x, ...patch } : x)));

  const describeKey = (i: number) => {
    const k = keys[i];
    if (i === 0) return keys.length === 1 ? 'the whole party' : k.atMs > 0 ? `${name(k.target)} until here` : 'start';
    const prev = keys[i - 1];
    if (sameTarget(prev.target, k.target)) return `hold ${name(k.target)} until here`;
    const over = k.atMs - prev.atMs;
    const then = i === keys.length - 1 ? ', then stay' : '';
    return over > 0 ? `change over ${formatHm(over)}${then}` : `switch at once${then}`;
  };

  const openAdd = () => {
    setAddAt(keys.length ? lastMs + HOUR : 0);
    setAddTarget(null);
    setPicker('add');
  };

  const targetOptions = () => {
    const option = (t: BlendTarget, label: string, detail: string, pattern: string[]) => {
      const selected =
        picker === 'add'
          ? !!addTarget && sameTarget(addTarget, t)
          : picker !== null && sameTarget(keys[picker].target, t);
      return (
        <Pressable
          key={t.kind + t.id}
          onPress={() => {
            if (picker === 'add') setAddTarget(t);
            else if (picker !== null) {
              updateKey(keys[picker], { target: t });
              setPicker(null);
            }
          }}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            padding: 10,
            borderRadius: 12,
            marginBottom: 8,
            backgroundColor: colors.cardAlt,
            borderWidth: 2,
            borderColor: selected ? colors.accent : 'transparent',
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Text style={{ color: colors.auto, width: 16 }}>{t.kind === 'structure' ? '▦' : '%'}</Text>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.text, { fontWeight: '700' }]}>{label}</Text>
            <Text style={styles.muted} numberOfLines={2}>
              {detail}
            </Text>
          </View>
          <View style={{ maxWidth: 100 }}>
            <MixStrip ids={pattern.slice(0, 12)} color={mixColor} size={8} />
          </View>
        </Pressable>
      );
    };
    return (
      <>
        {data.structures.length ? <Text style={[styles.muted, { marginBottom: 6 }]}>STRUCTURES</Text> : null}
        {byName(data.structures).map((s) => {
          const t: BlendTarget = { kind: 'structure', id: s.id };
          return option(t, s.name, structureSummary(data, s), targetPattern(data, t));
        })}
        <Text style={[styles.muted, { marginVertical: 6 }]}>MIXES</Text>
        {byName(data.rulesets).map((r) => {
          const t: BlendTarget = { kind: 'ruleset', id: r.id };
          return option(
            t,
            r.name,
            r.entries.map((e) => `${data.playlistName(e.playlistId)} ${e.percent}%`).join(' · '),
            [r.id],
          );
        })}
      </>
    );
  };

  const prevAtAdd = [...keys].reverse().find((k) => k.atMs <= addAt) ?? keys[keys.length - 1];

  const save = () => data.saveBlend({ ...draft, name: draft.name.trim() });
  const guard = useLeaveGuard({
    changed,
    name: draft.name.trim() ? `“${draft.name.trim()}”` : 'this blend',
    problem,
    onSave: save,
  });

  return (
    <View style={styles.screen}>
      <FormScroll contentContainerStyle={styles.content}>
        <Stack.Screen options={{ title: existing ? 'Edit blend' : 'New blend' }} />
        <Field value={draft.name} onChangeText={rename} placeholder="Blend name" />

        <View style={styles.card}>
          <Text style={[styles.text, { fontWeight: '700' }]}>Which structure, when</Text>
          <Text style={[styles.muted, { marginBottom: 8 }]}>{blendSummary(data, draft)}</Text>
          <BlendChart blend={draft} />
          <BlendLegend blend={draft} name={name} />
        </View>

        <Text style={styles.sectionTitle}>Keyframes</Text>
        {keys.map((k, i) => (
          <View key={indexOf(k)} style={[styles.card, { flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
            <IconButton
              label="−"
              disabled={k.atMs <= 0}
              onPress={() => updateKey(k, { atMs: Math.max(0, k.atMs - STEP) })}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.text, { fontWeight: '700', fontSize: 17 }]}>{formatHm(k.atMs)}</Text>
              <Text style={styles.muted} numberOfLines={1}>
                {describeKey(i)}
              </Text>
            </View>
            <IconButton label="+" onPress={() => updateKey(k, { atMs: k.atMs + STEP })} />
            <Pressable
              onPress={() => setPicker(i)}
              style={({ pressed }) => ({
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 16,
                backgroundColor: exists(k.target) ? colorOf(k.target) : colors.danger,
                maxWidth: 130,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <Text numberOfLines={1} style={{ color: '#1A1220', fontWeight: '700' }}>
                {k.target.kind === 'structure' ? '▦ ' : '% '}
                {name(k.target)} ▾
              </Text>
            </Pressable>
            <IconButton
              label="✕"
              color={colors.danger}
              disabled={draft.keys.length <= 1}
              onPress={() =>
                changeWithUndo(`Keyframe at ${formatHm(k.atMs)} removed`, {
                  ...draft,
                  keys: draft.keys.filter((x) => x !== k),
                })
              }
            />
          </View>
        ))}
        <Button kind="secondary" title="+ Add keyframe" onPress={openAdd} />

        <View style={styles.card}>
          <Text style={[styles.text, { fontWeight: '700' }]}>Songs over {formatHm(preview.span)}</Text>
          <Text style={[styles.muted, { marginBottom: 8 }]}>
            An example, with songs of 3½ minutes. Each block is one song, coloured by mix.
          </Text>
          <MixStrip ids={preview.ids} color={mixColor} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 }}>
            {byName(data.rulesets)
              .filter((r) => preview.ids.includes(r.id))
              .map((r) => (
                <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: mixColor[r.id] }} />
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{r.name}</Text>
                </View>
              ))}
          </View>
        </View>
        <Text style={styles.muted}>
          Times count the play time of the songs before each spot in the party list. In a plan, "Fit to play time"
          stretches the keyframes so the last one falls at the plan's end.
        </Text>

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
            kind="danger"
            title="Delete blend"
            onPress={async () => {
              if (await confirm('Delete blend', `Delete "${existing.name}"?`, 'Delete')) {
                data.deleteBlend(existing.id);
                guard.leave();
              }
            }}
          />
        ) : null}

        <Sheet visible={picker !== null} onClose={() => setPicker(null)}>
          <>
            <Text style={[styles.title, { fontSize: 18, marginBottom: 10 }]}>
              {picker === 'add' ? 'Add keyframe' : 'Use for this keyframe'}
            </Text>
            {picker === 'add' ? (
              <>
                <Text style={[styles.muted, { marginBottom: 6 }]}>AT PLAY TIME</Text>
                <View style={[styles.row, { gap: 10 }]}>
                  <Button
                    small
                    kind="secondary"
                    title="−"
                    disabled={addAt <= 0}
                    onPress={() => setAddAt(Math.max(0, addAt - STEP))}
                  />
                  <Text style={[styles.text, { flex: 1, textAlign: 'center', fontSize: 22, fontWeight: '700' }]}>
                    {formatHm(addAt)}
                  </Text>
                  <Button small kind="secondary" title="+" onPress={() => setAddAt(addAt + STEP)} />
                </View>
                <Text style={[styles.muted, { marginVertical: 8 }]}>
                  Steps of 15 minutes{keys.length ? ` · the last keyframe is at ${formatHm(lastMs)}` : ''}
                </Text>
                <Text style={[styles.muted, { marginBottom: 6 }]}>USE</Text>
              </>
            ) : null}
            {targetOptions()}
            {picker === 'add' ? (
              <>
                {addTarget && prevAtAdd ? (
                  <Text style={[styles.muted, { marginVertical: 8 }]}>
                    {sameTarget(prevAtAdd.target, addTarget)
                      ? `Holds ${name(addTarget)} until ${formatHm(addAt)}.`
                      : `${name(prevAtAdd.target)} changes to ${name(addTarget)} from ${formatHm(prevAtAdd.atMs)} to ${formatHm(addAt)}.`}
                  </Text>
                ) : null}
                <Button
                  title="Add keyframe"
                  disabled={!addTarget}
                  style={{ marginTop: 6 }}
                  onPress={() => {
                    if (addTarget) setKeys([...draft.keys, { atMs: addAt, target: addTarget }]);
                    setPicker(null);
                  }}
                />
              </>
            ) : null}
          </>
        </Sheet>
      </FormScroll>
      <UndoBar />
      {guard.question}
    </View>
  );
}

export default whenLoaded(BlendEditor);
