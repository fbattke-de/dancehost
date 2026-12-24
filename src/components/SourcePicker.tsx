import React from 'react';
import { Text, View } from 'react-native';
import type { GeneratorSource } from '../engine/types';
import { blendSummary, byName, structureSummary } from '../lib/rules';
import type { DataValue } from '../state/data';
import { SheetAction } from './Sheet';
import { Chip, colors, styles } from './ui';

/** Mixes, structures and blends, each group A to Z. */
export function sourceGroups(d: DataValue) {
  return [
    {
      title: 'Blends',
      items: byName(d.blends).map((b) => ({
        source: { kind: 'blend', id: b.id } as GeneratorSource,
        icon: '◆',
        name: b.name,
        detail: blendSummary(d, b),
      })),
    },
    {
      title: 'Structures',
      items: byName(d.structures).map((s) => ({
        source: { kind: 'structure', id: s.id } as GeneratorSource,
        icon: '▦',
        name: s.name,
        detail: structureSummary(d, s),
      })),
    },
    {
      title: 'Mixes',
      items: byName(d.rulesets).map((r) => ({
        source: { kind: 'ruleset', id: r.id } as GeneratorSource,
        icon: '%',
        name: r.name,
        detail: r.entries.map((e) => `${d.playlistName(e.playlistId)} ${e.percent}%`).join(' · '),
      })),
    },
  ].filter((g) => g.items.length > 0);
}

const same = (a: GeneratorSource | null, b: GeneratorSource) => !!a && a.kind === b.kind && a.id === b.id;

/** Chips in groups, for the New party sheet. */
export function SourceChips({
  data,
  value,
  onChange,
}: {
  data: DataValue;
  value: GeneratorSource | null;
  onChange: (s: GeneratorSource | null) => void;
}) {
  return (
    <View style={{ gap: 4, marginTop: 6 }}>
      {sourceGroups(data).map((g) => (
        <View key={g.title}>
          <Text style={[styles.muted, { fontSize: 12, marginBottom: 4 }]}>{g.title.toUpperCase()}</Text>
          <View style={styles.wrap}>
            {g.items.map((i) => (
              <Chip
                key={i.source.kind + i.source.id}
                label={`${i.icon} ${i.name}`}
                selected={same(value, i.source)}
                onPress={() => onChange(i.source)}
              />
            ))}
          </View>
        </View>
      ))}
      <View style={styles.wrap}>
        <Chip label="Manual only" selected={!value} onPress={() => onChange(null)} />
      </View>
    </View>
  );
}

/** Sheet actions in groups, for changing a party's source. */
export function SourceActions({ data, onPick }: { data: DataValue; onPick: (s: GeneratorSource) => void }) {
  return (
    <>
      {sourceGroups(data).map((g) => (
        <View key={g.title}>
          <Text style={[styles.muted, { fontSize: 12, marginTop: 12 }]}>{g.title.toUpperCase()}</Text>
          {g.items.map((i) => (
            <SheetAction
              key={i.source.kind + i.source.id}
              icon={i.icon}
              color={i.source.kind === 'blend' ? colors.accent : colors.auto}
              label={i.name}
              detail={i.detail}
              onPress={() => onPick(i.source)}
            />
          ))}
        </View>
      ))}
    </>
  );
}
