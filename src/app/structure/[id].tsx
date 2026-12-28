import { numberedName } from '../../engine/names';
import { newKey } from '../../engine/party';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React from 'react';
import { Text, View } from 'react-native';
import { FormScroll } from '../../components/Keyboard';
import { Button, Chip, colors, confirm, Field, IconButton, styles } from '../../components/ui';
import { useLeaveGuard } from '../../components/LeaveGuard';
import { whenLoaded } from '../../components/whenLoaded';
import { UndoBar } from '../../components/UndoBar';
import { patternFor } from '../../engine/generator';
import type { Structure } from '../../engine/types';
import { useData } from '../../state/data';
import { useDraft } from '../../state/undo';
import { byName, usedNote, whereUsed } from '../../lib/rules';

function StructureEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useData();
  const existing = data.structures.find((s) => s.id === id);
  const firstRuleset = data.rulesets[0]?.id ?? '';
  const { draft, changed, change, changeWithUndo, rename } = useDraft<Structure>(
    () => existing ?? { id: id!, name: 'New structure', steps: [{ rulesetId: firstRuleset, count: 1 }] },
  );
  const rulesetName = (rid: string) => data.rulesets.find((r) => r.id === rid)?.name ?? '?';
  const pattern = patternFor({ kind: 'structure', id: draft.id }, { [draft.id]: draft });
  /** Why it can't be saved yet. */
  const problem = !draft.name.trim()
    ? 'It needs a name.'
    : !pattern.length || !draft.steps.every((s) => data.rulesets.some((r) => r.id === s.rulesetId))
      ? 'Every step needs a mix.'
      : null;

  const updateStep = (i: number, patch: Partial<Structure['steps'][number]>) =>
    change({ ...draft, steps: draft.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });

  const save = () => data.saveStructure({ ...draft, name: draft.name.trim() });
  const guard = useLeaveGuard({
    changed,
    name: draft.name.trim() ? `“${draft.name.trim()}”` : 'this structure',
    problem,
    onSave: save,
  });

  return (
    <View style={styles.screen}>
      <FormScroll contentContainerStyle={styles.content}>
        <Stack.Screen options={{ title: existing ? 'Edit structure' : 'New structure' }} />
        <Field value={draft.name} onChangeText={rename} placeholder="Structure name" />
        <Text style={styles.muted}>
          Steps run in order and then repeat. Example: 2 songs from "Regular", then 1 song from "Blues".
        </Text>

        {draft.steps.map((step, i) => (
          <View key={i} style={styles.card}>
            <View style={styles.row}>
              <Text style={[styles.text, { flex: 1, fontWeight: '700' }]}>Step {i + 1}</Text>
              <IconButton
                label="↑"
                disabled={i === 0}
                onPress={() => {
                  const steps = [...draft.steps];
                  [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]];
                  change({ ...draft, steps });
                }}
              />
              <IconButton
                label="↓"
                disabled={i === draft.steps.length - 1}
                onPress={() => {
                  const steps = [...draft.steps];
                  [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]];
                  change({ ...draft, steps });
                }}
              />
              <IconButton
                label="✕"
                color={colors.danger}
                disabled={draft.steps.length === 1}
                onPress={() =>
                  changeWithUndo(`Step ${i + 1} removed`, { ...draft, steps: draft.steps.filter((_, j) => j !== i) })
                }
              />
            </View>
            <View style={styles.row}>
              <Button
                small
                kind="secondary"
                title="−"
                disabled={step.count <= 1}
                onPress={() => updateStep(i, { count: step.count - 1 })}
              />
              <Text style={[styles.text, { minWidth: 70, textAlign: 'center' }]}>
                {step.count} song{step.count === 1 ? '' : 's'}
              </Text>
              <Button small kind="secondary" title="+" onPress={() => updateStep(i, { count: step.count + 1 })} />
            </View>
            <View style={styles.wrap}>
              {byName(data.rulesets).map((r) => (
                <Chip
                  key={r.id}
                  label={r.name}
                  selected={step.rulesetId === r.id}
                  onPress={() => updateStep(i, { rulesetId: r.id })}
                />
              ))}
            </View>
          </View>
        ))}

        <Button
          kind="secondary"
          title="+ Add step"
          onPress={() => change({ ...draft, steps: [...draft.steps, { rulesetId: firstRuleset, count: 1 }] })}
        />

        <Text style={styles.muted}>Pattern: {pattern.map(rulesetName).join(' → ')} → repeat</Text>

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
            title="Clone structure"
            onPress={() => {
              const copy = {
                ...draft,
                id: newKey(),
                name: numberedName(
                  draft.name,
                  data.structures.map((x) => x.name),
                ),
              };
              data.saveStructure(copy);
              guard.leave(() => router.replace(`/structure/${copy.id}`));
            }}
          />
        ) : null}
        {existing ? (
          <Button
            kind="danger"
            title="Delete structure"
            onPress={async () => {
              if (
                await confirm(
                  'Delete structure',
                  `Delete "${existing.name}"?${usedNote(whereUsed(data, 'structure', existing.id))}`,
                  'Delete',
                )
              ) {
                data.deleteStructure(existing.id);
                guard.leave();
              }
            }}
          />
        ) : null}
      </FormScroll>
      <UndoBar />
      {guard.question}
    </View>
  );
}

export default whenLoaded(StructureEditor);
