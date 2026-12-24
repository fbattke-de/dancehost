import React, { useRef, useState } from 'react';
import { GestureResponderEvent, View } from 'react-native';
import { colors } from './ui';

/**
 * Horizontal slider from 0 to max, built on the responder system so it works the same
 * on Android, iOS and the web without a native module. Drag or tap anywhere on the track.
 */
export function Slider({
  value,
  onChange,
  max = 100,
  step = 1,
  color = colors.accent,
  onStart,
  onEnd,
}: {
  value: number;
  onChange: (v: number) => void;
  max?: number;
  step?: number;
  color?: string;
  /** Called when a drag starts and ends. */
  onStart?: () => void;
  onEnd?: () => void;
}) {
  const [width, setWidth] = useState(0);
  const start = useRef({ pageX: 0, x: 0 });

  const emit = (x: number) => {
    if (width <= 0) return;
    const raw = (Math.min(Math.max(x, 0), width) / width) * max;
    const v = Math.round(raw / step) * step;
    if (v !== value) onChange(v);
  };
  const grant = (e: GestureResponderEvent) => {
    start.current = { pageX: e.nativeEvent.pageX, x: e.nativeEvent.locationX };
    onStart?.();
    emit(e.nativeEvent.locationX);
  };
  const move = (e: GestureResponderEvent) => emit(start.current.x + e.nativeEvent.pageX - start.current.pageX);

  const pct = max > 0 ? Math.min(Math.max(value / max, 0), 1) : 0;
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityValue={{ min: 0, max, now: value }}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'increment') onChange(Math.min(max, value + step));
        if (e.nativeEvent.actionName === 'decrement') onChange(Math.max(0, value - step));
      }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={grant}
      onResponderMove={move}
      onResponderRelease={() => onEnd?.()}
      onResponderTerminate={() => onEnd?.()}
      style={{ flex: 1, height: 36, justifyContent: 'center', cursor: 'pointer', userSelect: 'none' } as object}
    >
      <View pointerEvents="none" style={{ height: 6, borderRadius: 3, backgroundColor: colors.border }}>
        <View style={{ width: `${pct * 100}%`, height: 6, borderRadius: 3, backgroundColor: color }} />
      </View>
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: pct * width - 12,
          width: 24,
          height: 24,
          borderRadius: 12,
          backgroundColor: colors.text,
          borderWidth: 3,
          borderColor: color,
        }}
      />
    </View>
  );
}
