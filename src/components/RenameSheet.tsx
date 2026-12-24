import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { Sheet } from './Sheet';
import { Button, Field, styles } from './ui';

/** A sheet with a name field: Save name / Cancel. */
export function RenameSheet({
  visible,
  title,
  name,
  onSave,
  onClose,
}: {
  visible: boolean;
  title: string;
  name: string;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(name);
  useEffect(() => {
    if (visible) setText(name);
  }, [visible, name]);
  const save = () => {
    if (!text.trim()) return;
    onSave(text.trim());
    onClose();
  };
  return (
    <Sheet visible={visible} onClose={onClose}>
      <Text style={[styles.title, { fontSize: 18 }]}>{title}</Text>
      <Field style={{ marginTop: 12 }} value={text} onChangeText={setText} autoFocus onSubmitEditing={save} />
      <Button title="Save name" style={{ marginTop: 10 }} disabled={!text.trim()} onPress={save} />
      <Button kind="secondary" title="Cancel" style={{ marginTop: 8 }} onPress={onClose} />
    </Sheet>
  );
}
