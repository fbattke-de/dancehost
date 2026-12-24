import React, { useState } from 'react';
import { Text, View } from 'react-native';
import type { Track } from '../engine/types';
import { useData } from '../state/data';
import { Button, Chip, colors, Field, styles } from './ui';

/**
 * The tags of one or more songs as chips to switch on and off, plus "+ New" for a new tag.
 * Several songs: a tag shows as on when every one of them has it; tapping it then removes it
 * from all, otherwise adds it to all.
 */
export function TagChips({ tracks, label = true }: { tracks: Track[]; label?: boolean }) {
  const data = useData();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const has = (tag: string) => tracks.length > 0 && tracks.every((t) => data.tagsOf(t).includes(tag));
  const add = () => {
    const t = data.addTagToCatalog(text);
    if (t) data.setSongTag(tracks, t, true);
    setText('');
    setAdding(false);
  };
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={[styles.muted, { fontSize: 11, fontWeight: '700', letterSpacing: 1.2 }]}>TAGS</Text> : null}
      <View style={styles.wrap}>
        {data.tagCatalog.map((t) => {
          const on = has(t);
          return (
            <Chip key={t} label={on ? `✓ ${t}` : t} selected={on} onPress={() => data.setSongTag(tracks, t, !on)} />
          );
        })}
        {!adding ? <Chip label="+ New" color={colors.auto} onPress={() => setAdding(true)} /> : null}
      </View>
      {adding ? (
        <View style={styles.row}>
          <Field
            style={{ flex: 1 }}
            placeholder="New tag"
            value={text}
            onChangeText={setText}
            autoCapitalize="none"
            autoFocus
            onSubmitEditing={add}
          />
          <Button small title="Add" disabled={!text.trim()} onPress={add} />
          <Button small kind="ghost" title="Cancel" onPress={() => setAdding(false)} />
        </View>
      ) : null}
    </View>
  );
}

/** A song's tags as one short line ("medium · easy"), or null without tags. */
export function TagLine({ track, style }: { track: Track; style?: object }) {
  const data = useData();
  const tags = data.tagsOf(track);
  if (!tags.length) return null;
  return (
    <Text numberOfLines={1} style={[styles.muted, { color: colors.auto, fontSize: 12 }, style]}>
      {tags.join(' · ')}
    </Text>
  );
}
