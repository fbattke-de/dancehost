import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useData } from '../state/data';
import { Sheet } from './Sheet';
import { Button, Chip, confirm, Field, styles } from './ui';

/** The tag list: add a tag, or tap one to rename or delete it (on all songs and in all mixes). */
export function ManageTags({ header = true }: { header?: boolean }) {
  const data = useData();
  const [newTag, setNewTag] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const add = () => {
    data.addTagToCatalog(newTag);
    setNewTag('');
  };
  return (
    <View style={{ gap: 10, marginTop: 8 }}>
      {header ? (
        <Text style={[styles.muted, { fontWeight: '700', letterSpacing: 1.2, fontSize: 11 }]}>SONG TAGS</Text>
      ) : null}
      <Text style={styles.muted}>
        Tag songs in a playlist, in tap through, or from a song's menu in a party. Tap a tag here to rename or delete
        it.
      </Text>
      <View style={styles.wrap}>
        {data.tagCatalog.map((t) => (
          <Chip
            key={t}
            label={t}
            onPress={() => {
              setEditing(t);
              setName(t);
            }}
          />
        ))}
      </View>
      <View style={styles.row}>
        <Field
          style={{ flex: 1 }}
          placeholder="New tag"
          value={newTag}
          onChangeText={setNewTag}
          autoCapitalize="none"
          onSubmitEditing={add}
        />
        <Button title="Add tag" kind="secondary" disabled={!newTag.trim()} onPress={add} />
      </View>
      <Sheet visible={!!editing} onClose={() => setEditing(null)}>
        {editing ? (
          <View style={{ gap: 10 }}>
            <Text style={[styles.title, { fontSize: 18 }]}>Tag “{editing}”</Text>
            <Field value={name} onChangeText={setName} autoCapitalize="none" />
            <View style={styles.row}>
              <Button
                kind="secondary"
                title="Delete"
                style={{ flex: 1 }}
                onPress={async () => {
                  const tag = editing;
                  const ok = await confirm(
                    'Delete tag',
                    `Delete "${tag}"? It is removed from all songs and from the tag filters of all mixes.`,
                    'Delete',
                  );
                  if (!ok) return;
                  data.removeTagFromCatalog(tag);
                  setEditing(null);
                }}
              />
              <Button
                title="Rename"
                style={{ flex: 1 }}
                disabled={!name.trim() || name.trim().toLowerCase() === editing}
                onPress={() => {
                  data.renameTagInCatalog(editing, name);
                  setEditing(null);
                }}
              />
            </View>
            <Text style={styles.muted}>Renaming to a tag that already exists merges the two.</Text>
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}
