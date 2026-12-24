import React, { useEffect, useState } from 'react';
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

/** Play time in h:mm with −1h, −30m, +30m, +1h buttons. */
export function PlanTimeInput({ value, onChange }: { value: number; onChange: (ms: number) => void }) {
  const [text, setText] = useState(formatHm(value));
  useEffect(() => setText(formatHm(value)), [value]);
  const step = (d: number) => onChange(Math.min(MAX_MS, Math.max(30 * MIN, value + d)));
  return (
    <View style={[styles.row, { gap: 6 }]}>
      <Button small kind="secondary" title="−1h" onPress={() => step(-60 * MIN)} />
      <Button small kind="secondary" title="−30m" onPress={() => step(-30 * MIN)} />
      <View style={{ flex: 1, minWidth: 70 }}>
        <Field
          value={text}
          onChangeText={setText}
          onEndEditing={() => {
            const ms = parsePlan(text);
            if (ms && ms > 0) onChange(Math.min(MAX_MS, ms));
            else setText(formatHm(value));
          }}
          onBlur={() => {
            const ms = parsePlan(text);
            if (ms && ms > 0 && ms !== value) onChange(Math.min(MAX_MS, ms));
          }}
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
