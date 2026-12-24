import React from 'react';
import { Text } from 'react-native';
import type { Track } from '../engine/types';
import { useBpm } from '../lib/bpm';
import { useData } from '../state/data';
import { colors } from './ui';

/** "128 BPM · " in front of the artist, or nothing when the tempo is unknown. Use inside a <Text>. */
export function BpmPrefix({ track }: { track: Track }) {
  const { settings } = useData();
  const bpm = useBpm(track, settings.showBpm !== false);
  if (!bpm) return null;
  return (
    <Text style={{ color: colors.text, fontWeight: '600' }}>
      {bpm} bpm <Text style={{ color: colors.muted }}>· </Text>
    </Text>
  );
}
