import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useParty } from '../state/party';
import { colors } from './ui';

/**
 * "Song removed · Undo": shown for a few seconds after each change to the party's song list.
 * Floats `bottom` px above the bottom of its parent (put it in a zero-height View to sit above what follows).
 */
export function UndoBar({ bottom = 0 }: { bottom?: number }) {
  const { undoInfo, undo, dismissUndo } = useParty();
  if (!undoInfo) return null;
  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 12, right: 12, bottom: bottom + 12, alignItems: 'center' }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          width: '100%',
          maxWidth: 520,
          backgroundColor: colors.undoBg,
          borderRadius: 10,
          paddingLeft: 16,
          shadowColor: '#000',
          shadowOpacity: 0.4,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 },
          elevation: 8,
        }}
      >
        <Pressable style={{ flex: 1, paddingVertical: 14 }} onPress={dismissUndo} accessibilityLabel="Close">
          <Text style={{ color: colors.bg, fontSize: 15 }}>{undoInfo.label}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={undo}
          style={({ pressed }) => ({ paddingVertical: 14, paddingHorizontal: 18, opacity: pressed ? 0.6 : 1 })}
        >
          <Text style={{ color: colors.undoAction, fontWeight: '800', fontSize: 15, letterSpacing: 0.5 }}>UNDO</Text>
        </Pressable>
      </View>
    </View>
  );
}
