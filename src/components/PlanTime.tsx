import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { formatHm } from '../lib/rules';
import { Button, Field, styles } from './ui';

const MIN = 60_000;
const MAX_MS = 24 * 60 * MIN;

/** "1:30" → 90 min, "45" → 45 min, "2" … read as hours when given as "2:" or minutes otherwise. */
export function parsePlan(text: string): number | null {
  const t = text.trim();
  const hm = /^(\d{1,2}):(\d{1,2})$/.exec(t);
  if (hm) return (Number(hm[1]) * 60 + Number(hm[2])) * MIN;
  if (/^\d{1,4}$/.test(t)) return Number(t) * MIN;
  return null;
}

/**
 * Play time in h:mm with −1h, −30m, +30m, +1h buttons. A typed time counts once the field is left, also
 * by closing the sheet; `live`: while typing, for a form whose button uses the value right away.
 */
export function PlanTimeInput({
  value,
  onChange,
  live = false,
}: {
  value: number;
  onChange: (ms: number) => void;
  live?: boolean;
}) {
  /** What is being typed; null: nothing, the field shows `value`. */
  const [text, setText] = useState<string | null>(null);
  const typed = () => {
    const ms = text === null ? null : parsePlan(text);
    return ms ? Math.min(MAX_MS, ms) : null;
  };
  const leave = () => {
    const ms = typed();
    setText(null);
    if (ms && ms !== value) onChange(ms);
  };
  // Closing the sheet with the keyboard open does not leave the field first.
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => () => latest.current(), []);
  const step = (d: number) => {
    setText(null);
    onChange(Math.min(MAX_MS, Math.max(30 * MIN, (typed() ?? value) + d)));
  };
  return (
    <View style={[styles.row, { gap: 6 }]}>
      <Button small kind="secondary" title="−1h" onPress={() => step(-60 * MIN)} />
      <Button small kind="secondary" title="−30m" onPress={() => step(-30 * MIN)} />
      <View style={{ flex: 1, minWidth: 70 }}>
        <Field
          value={text ?? formatHm(value)}
          onChangeText={(t) => {
            setText(t);
            const ms = live ? parsePlan(t) : null;
            if (ms) onChange(Math.min(MAX_MS, ms));
          }}
          onEndEditing={leave}
          onBlur={leave}
          keyboardType="numbers-and-punctuation"
          style={{ textAlign: 'center', fontSize: 18, fontWeight: '700' }}
        />
        <Text style={[styles.muted, { textAlign: 'center' }]}>h:mm</Text>
      </View>
      <Button small kind="secondary" title="+30m" onPress={() => step(30 * MIN)} />
      <Button small kind="secondary" title="+1h" onPress={() => step(60 * MIN)} />
    </View>
  );
}
