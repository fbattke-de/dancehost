import React, { useState } from 'react';
import { Text } from 'react-native';
import { numberedName } from '../engine/names';
import * as P from '../engine/party';
import type { PartyState } from '../engine/types';
import { formatHm, targetName } from '../lib/rules';
import { useData } from '../state/data';
import { useParty } from '../state/party';
import { AvoidSongs } from './AvoidSongs';
import { Sheet } from './Sheet';
import { Button, Field, styles } from './ui';

/**
 * "New party, same setup": its name, and the parties and plans whose songs it avoids. Starts with the
 * one it is copied from. Nothing is created before the button.
 */
export function SameSetupSheet({
  from,
  onCreate,
  onClose,
}: {
  from: PartyState;
  onCreate: (name: string, avoid: string[] | null) => void;
  onClose: () => void;
}) {
  const data = useData();
  const { parties } = useParty();
  const [name, setName] = useState(() =>
    numberedName(
      from.name,
      parties.map((p) => p.name),
    ),
  );
  const [avoid, setAvoid] = useState<string[] | null>(() => P.avoidForCopy(from));
  const plan = P.isPlan(from);
  const { source } = from;
  const setup = [
    source ? `${targetName(data, source)} ${source.kind === 'ruleset' ? 'mix' : source.kind}` : 'Manual only',
    plan ? formatHm(from.planMs!) : '',
    source ? (data.settings.backupPlaylistId ? 'same backup, new songs' : 'new songs') : '',
  ];
  return (
    <Sheet visible onClose={onClose}>
      <Text style={[styles.title, { fontSize: 18 }]}>{plan ? 'New plan, same setup' : 'New party, same setup'}</Text>
      <Text style={[styles.muted, { marginTop: 4 }]}>{setup.filter(Boolean).join(' · ')}</Text>
      <Field
        style={{ marginTop: 12 }}
        placeholder={plan ? 'Plan name' : 'Party name'}
        value={name}
        onChangeText={setName}
      />
      {source ? <AvoidSongs source={source} value={avoid} onChange={setAvoid} /> : null}
      <Button
        title={plan ? 'Create plan' : 'Start party'}
        style={{ marginTop: 14 }}
        disabled={!name.trim()}
        onPress={() => onCreate(name.trim(), source && avoid?.length ? avoid : null)}
      />
    </Sheet>
  );
}
