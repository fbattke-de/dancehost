import React from 'react';
import { Text, View } from 'react-native';
import { blendAt, sameTarget, sortedKeys } from '../engine/generator';
import type { Blend, BlendTarget, Ruleset } from '../engine/types';
import { formatHm } from '../lib/rules';
import { colors, palette } from '../theme';

/** Colours for the targets of a blend's keyframes, in order of first use. */
const TARGET_COLORS = ['#F2A7D8', '#FFD66B', '#9FD3FF', '#7EE0A8', '#FFA3A3', '#A79BFF'];

export function targetColors(blend: Blend): (t: BlendTarget) => string {
  const seen: BlendTarget[] = [];
  for (const k of sortedKeys(blend)) if (!seen.some((t) => sameTarget(t, k.target))) seen.push(k.target);
  return (t) => {
    const i = seen.findIndex((x) => sameTarget(x, t));
    return TARGET_COLORS[(i < 0 ? 0 : i) % TARGET_COLORS.length];
  };
}

/** A colour per mix, the same as in the party list. */
export function mixColors(rulesets: Ruleset[]): Record<string, string> {
  const m: Record<string, string> = {};
  rulesets.forEach((r, i) => (m[r.id] = palette[i % palette.length]));
  return m;
}

/** A row of small blocks, one per song, coloured by mix. */
export function MixStrip({ ids, color, size = 10 }: { ids: string[]; color: Record<string, string>; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 3 }}>
      {ids.map((id, i) => (
        <View
          key={i}
          style={{ width: size, height: size * 1.5, borderRadius: 3, backgroundColor: color[id] ?? colors.border }}
        />
      ))}
    </View>
  );
}

const COLUMNS = 72;

/**
 * Stacked share chart: which keyframe target is used when, over the play time. scale stretches
 * the keyframe times (plan fitted to its play time); nowMs draws a marker.
 */
export function BlendChart({
  blend,
  scale = 1,
  nowMs,
  height = 120,
}: {
  blend: Blend;
  scale?: number;
  nowMs?: number | null;
  height?: number;
}) {
  const keys = sortedKeys(blend);
  const colorOf = targetColors(blend);
  const last = keys.length ? keys[keys.length - 1].atMs * scale : 0;
  // A little room after the last keyframe, so its line and "then stay" show.
  const span = Math.max(last * 1.08, 60 * 60_000);
  const cols = Array.from({ length: COLUMNS }, (_, c) => {
    const at = blendAt(blend, ((c + 0.5) / COLUMNS) * span, scale);
    return at;
  });
  const pos = (ms: number) => `${Math.max(0, Math.min(100, (ms / span) * 100))}%` as const;
  return (
    <View>
      <View style={{ height: 12, marginBottom: 2 }}>
        {keys.map((k, i) => (
          <View
            key={i}
            style={{
              position: 'absolute',
              left: pos(k.atMs * scale),
              marginLeft: -5,
              top: 1,
              width: 10,
              height: 10,
              borderRadius: 5,
              backgroundColor: colors.accent,
            }}
          />
        ))}
      </View>
      <View style={{ height, flexDirection: 'row', borderRadius: 8, overflow: 'hidden' }}>
        {cols.map((at, c) => (
          <View key={c} style={{ flex: 1 }}>
            {at ? (
              <>
                <View style={{ flex: at.toShare, backgroundColor: colorOf(at.to) }} />
                <View style={{ flex: 1 - at.toShare, backgroundColor: colorOf(at.from) }} />
              </>
            ) : (
              <View style={{ flex: 1, backgroundColor: colors.cardAlt }} />
            )}
          </View>
        ))}
        {keys.map((k, i) => (
          <View
            key={i}
            style={{
              position: 'absolute',
              left: pos(k.atMs * scale),
              top: 0,
              bottom: 0,
              width: 2,
              backgroundColor: colors.text,
              opacity: 0.8,
            }}
          />
        ))}
        {nowMs != null ? (
          <View
            style={{
              position: 'absolute',
              left: pos(nowMs),
              top: 0,
              bottom: 0,
              width: 3,
              backgroundColor: colors.bg,
            }}
          />
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
        {[0, 1 / 3, 2 / 3, 1].map((f) => (
          <Text key={f} style={{ color: colors.muted, fontSize: 11 }}>
            {formatHm(f * span)}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** Legend: a dot and name per keyframe target. */
export function BlendLegend({ blend, name }: { blend: Blend; name: (t: BlendTarget) => string }) {
  const colorOf = targetColors(blend);
  const seen: BlendTarget[] = [];
  for (const k of sortedKeys(blend)) if (!seen.some((t) => sameTarget(t, k.target))) seen.push(k.target);
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 6 }}>
      {seen.map((t, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colorOf(t) }} />
          <Text style={{ color: colors.muted, fontSize: 12 }}>{name(t)}</Text>
        </View>
      ))}
    </View>
  );
}
