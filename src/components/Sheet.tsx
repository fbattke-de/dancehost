import React from 'react';
import { Modal, Platform, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, styles } from './ui';
import { UndoBar } from './UndoBar';

/** For the browser only: phones don't know this value. */
const noFrame = (Platform.OS === 'web' ? { outlineStyle: 'none' } : {}) as object;

/** Bottom sheet with a list of actions. */
export function Sheet({
  visible,
  onClose,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      {/* The browser puts the focus here when the sheet opens: without its white frame. */}
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(8,6,12,.6)', ...noFrame }} onPress={onClose} />
      {/* A sheet covers the bar of its screen. */}
      <View style={{ height: 0, zIndex: 5 }}>
        <UndoBar />
      </View>
      <View
        style={{
          backgroundColor: colors.card,
          borderTopLeftRadius: 22,
          borderTopRightRadius: 22,
          paddingHorizontal: 20,
          paddingTop: 10,
          paddingBottom: 26 + insets.bottom,
          maxHeight: '85%',
        }}
      >
        <View
          style={{
            width: 40,
            height: 4,
            borderRadius: 2,
            backgroundColor: colors.border,
            alignSelf: 'center',
            marginBottom: 14,
          }}
        />
        {children}
      </View>
    </Modal>
  );
}

export function SheetAction({
  label,
  detail,
  icon,
  color = colors.text,
  onPress,
  disabled,
}: {
  label: string;
  detail?: string;
  icon: string;
  color?: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        minHeight: 60,
        paddingVertical: 8,
        borderBottomWidth: 1,
        borderBottomColor: colors.divider,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 12,
          backgroundColor: color + '26',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ color, fontSize: 18 }}>{icon}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{label}</Text>
        {detail ? <Text style={styles.muted}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
}
