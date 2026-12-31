import React, { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { countRecent, type GeneratorContext } from '../engine/generator';
import type { GeneratorSource, RecentPreference } from '../engine/types';
import { buildContext } from '../state/context';
import { useData } from '../state/data';
import { Slider } from './Slider';
import { Chip, colors, styles } from './ui';

const DAYS = [7, 15, 30];
export const RECENT_DEFAULT: RecentPreference = { days: 15, percent: 30 };

/** "Prefer recently added songs" for a party or plan: on or off, how recent, and what share of the picks. */
export function RecentSongs({
  source,
  value,
  onChange,
}: {
  source: GeneratorSource | null;
  value: RecentPreference | null;
  onChange: (v: RecentPreference | null) => void;
}) {
  const data = useData();
  /** What was chosen before switching it off. */
  const [last, setLast] = useState(value ?? RECENT_DEFAULT);
  const [found, setFound] = useState<{ of: string; ctx: GeneratorContext } | null>(null);
  const on = !!value;
  const id = source ? `${source.kind}:${source.id}` : '';
  useEffect(() => {
    if (!on || !source) return;
    let gone = false;
    const nothing = () => undefined;
    void buildContext(data, source, nothing, nothing).then((r) => !gone && setFound({ of: id, ctx: r.ctx }), nothing);
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, id]);

  const v = value ?? last;
  const set = (patch: Partial<RecentPreference>) => {
    setLast({ ...v, ...patch });
    onChange({ ...v, ...patch });
  };
  const n = on && source && found?.of === id ? countRecent(found.ctx, source, v.days) : null;
  const word = source?.kind === 'ruleset' ? 'mix' : source?.kind;
  return (
    <View style={{ backgroundColor: colors.subtle, borderRadius: 14, padding: 14, gap: 8, marginTop: 14 }}>
      <View style={styles.row}>
        <Text style={[styles.text, { flex: 1, fontWeight: '700' }]}>Prefer recently added songs</Text>
        <Switch
          value={on}
          onValueChange={(x) => onChange(x ? last : null)}
          trackColor={{ true: colors.accent, false: colors.border }}
        />
      </View>
      {on ? (
        <>
          <Text style={styles.muted}>Added in the last</Text>
          <View style={styles.wrap}>
            {DAYS.map((d) => (
              <Chip key={d} label={`${d} days`} selected={v.days === d} onPress={() => set({ days: d })} />
            ))}
          </View>
          <View style={styles.row}>
            <Text style={[styles.muted, { flex: 1 }]}>Share of the picks</Text>
            <Text style={[styles.text, { fontWeight: '700' }]}>{v.percent}%</Text>
          </View>
          <View style={{ flexDirection: 'row' }}>
            <Slider value={v.percent} step={5} color={colors.auto} onChange={(x) => set({ percent: Math.max(5, x) })} />
          </View>
          <Text style={styles.muted}>
            {!source
              ? ''
              : n === null
                ? 'Counting new songs… '
                : `${n === 0 ? 'No' : n} new song${n === 1 ? ' fits' : 's fit'} this ${word}’s filters. `}
            Playlist percentages still apply, unless only some of the playlists have new songs.
          </Text>
        </>
      ) : null}
    </View>
  );
}
