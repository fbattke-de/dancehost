import { numberedName } from '../../engine/names';
import { newKey } from '../../engine/party';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Button, Chip, colors, confirm, Field, IconButton, styles } from '../../components/ui';
import { patternFor } from '../../engine/generator';
import type { Structure } from '../../engine/types';
import { useData } from '../../state/data';
import { byName, usedNote, whereUsed } from '../../lib/rules';

export default function StructureEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useData();
  const existing = data.structures.find((s) => s.id === id);
  const firstRuleset = data.rulesets[0]?.id ?? '';
  const [draft, setDraft] = useState<Structure>(
    () => existing ?? { id: id!, name: 'New structure', steps: [{ rulesetId: firstRuleset, count: 1 }] },
  );
  const rulesetName = (rid: string) => data.rulesets.find((r) => r.id === rid)?.name ?? '?';
  const pattern = patternFor({ kind: 'structure', id: draft.id }, { [draft.id]: draft });
  const valid =
    draft.name.trim() &&
    pattern.length > 0 &&
    draft.steps.every((s) => data.rulesets.some((r) => r.id === s.rulesetId));

  const updateStep = (i: number, patch: Partial<Structure['steps'][number]>) =>
    setDraft({ ...draft, steps: draft.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: existing ? 'Edit structure' : 'New structure' }} />
      <Field value={draft.name} onChangeText={(name) => setDraft({ ...draft, name })} placeholder="Structure name" />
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
                setDraft({ ...draft, steps });
              }}
            />
            <IconButton
              label="↓"
              disabled={i === draft.steps.length - 1}
              onPress={() => {
                const steps = [...draft.steps];
                [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]];
                setDraft({ ...draft, steps });
              }}
            />
            <IconButton
              label="✕"
              color={colors.danger}
              disabled={draft.steps.length === 1}
              onPress={() => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i) })}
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
        onPress={() => setDraft({ ...draft, steps: [...draft.steps, { rulesetId: firstRuleset, count: 1 }] })}
      />

      <Text style={styles.muted}>Pattern: {pattern.map(rulesetName).join(' → ')} → repeat</Text>

      <Button
        title="Save"
        disabled={!valid}
        onPress={() => {
          data.saveStructure({ ...draft, name: draft.name.trim() });
          router.back();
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
            router.replace(`/structure/${copy.id}`);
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
              router.back();
            }
          }}
        />
      ) : null}
    </ScrollView>
  );
}
