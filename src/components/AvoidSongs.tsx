import React, { useMemo, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { countOthers } from '../engine/generator';
import * as P from '../engine/party';
import type { GeneratorSource, PartyState } from '../engine/types';
import { formatDay } from '../lib/format';
import { useParty } from '../state/party';
import { FormScroll } from './Keyboard';
import { Sheet } from './Sheet';
import { Button, Field, IconButton, colors, styles } from './ui';
import { useSourceContext } from './useSourceContext';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "Dec 18 · 46 songs played", or for a plan "Dec 18 · 30 songs". */
function partyInfo(p: PartyState): string {
  const n = P.songsPlayedOrPlanned(p).length;
  return `${formatDay(p.updatedAt ?? p.createdAt)} · ${count(n, 'song')}${P.isPlan(p) ? '' : ' played'}`;
}

/** "Avoid songs from other parties" for a party or plan: off (null), or on with the parties and plans chosen. */
export function AvoidSongs({
  source,
  value,
  onChange,
  self,
}: {
  source: GeneratorSource | null;
  value: string[] | null;
  onChange: (v: string[] | null) => void;
  /** The party this is for: it can't avoid its own songs. */
  self?: string;
}) {
  const { parties } = useParty();
  /** What was chosen before switching it off. */
  const [last, setLast] = useState(value ?? []);
  const [choosing, setChoosing] = useState(false);
  const on = !!value;
  const ctx = useSourceContext(source, on);
  const chosen = useMemo(() => P.avoidedParties(value, parties, self), [value, parties, self]);
  const avoided = useMemo(() => P.avoidedSongs(chosen), [chosen]);
  const others = useMemo(() => (ctx ? countOthers(ctx, source, avoided.keys) : null), [ctx, source, avoided]);
  const set = (ids: string[]) => {
    setLast(ids);
    onChange(ids);
  };

  const word = source?.kind === 'ruleset' ? 'mix' : source?.kind;
  const summary =
    chosen.length === 0
      ? 'Choose the parties and plans whose songs should not be picked again.'
      : avoided.count === 0
        ? 'Nothing to avoid yet: no song played for 20 seconds there.'
        : `${count(avoided.count, 'different song')} avoided. ${
            !source
              ? ''
              : others === null
                ? 'Counting the others…'
                : others === 0
                  ? `This ${word} has no others, so they are picked again, marked PLAYED BEFORE.`
                  : `This ${word} has ${count(others, 'other')}.`
          }`;
  return (
    <View style={{ backgroundColor: colors.subtle, borderRadius: 14, padding: 14, gap: 8, marginTop: 14 }}>
      <View style={styles.row}>
        <Text style={[styles.text, { flex: 1, fontWeight: '700' }]}>Avoid songs from other parties</Text>
        <Switch
          accessibilityLabel="Avoid songs from other parties"
          value={on}
          onValueChange={(x) => onChange(x ? last : null)}
          trackColor={{ true: colors.accent, false: colors.border }}
        />
      </View>
      {on ? (
        <>
          {chosen.map((p) => (
            <View
              key={p.id}
              style={[
                styles.row,
                { backgroundColor: colors.cardAlt, borderRadius: 10, paddingLeft: 12, minHeight: 50 },
              ]}
            >
              <View style={{ flex: 1, minWidth: 0, paddingVertical: 6 }}>
                <Text numberOfLines={1} style={[styles.text, { fontWeight: '600' }]}>
                  {p.name}
                </Text>
                <Text style={styles.muted}>{partyInfo(p)}</Text>
              </View>
              <IconButton label="×" color={colors.muted} onPress={() => set(value.filter((id) => id !== p.id))} />
            </View>
          ))}
          <Button small kind="secondary" title="+ Choose parties" onPress={() => setChoosing(true)} />
          <Text style={styles.muted}>{summary}</Text>
        </>
      ) : null}
      {choosing ? (
        <ChooseParties
          parties={parties.filter((p) => p.id !== self)}
          start={chosen.map((p) => p.id)}
          onDone={(ids) => {
            setChoosing(false);
            set(ids);
          }}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </View>
  );
}

/** Sheet to tick parties and plans. Nothing changes until its button is tapped. */
function ChooseParties({
  parties,
  start,
  onDone,
  onClose,
}: {
  parties: PartyState[];
  start: string[];
  onDone: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState(start);
  const [query, setQuery] = useState('');
  const at = (p: PartyState) => p.updatedAt ?? p.createdAt;
  const sorted = [...parties].sort((a, b) => at(b) - at(a));
  const lists = { parties: sorted.filter((p) => !P.isPlan(p)), plans: sorted.filter(P.isPlan) };
  const [tab, setTab] = useState<keyof typeof lists>(lists.parties.length || !lists.plans.length ? 'parties' : 'plans');
  const q = query.trim().toLowerCase();
  const list = lists[tab].filter((p) => !q || p.name.toLowerCase().includes(q));
  const n = (of: PartyState[]) => of.filter((p) => picked.includes(p.id)).length;
  const words = [
    n(lists.parties) ? (n(lists.parties) === 1 ? '1 party' : `${n(lists.parties)} parties`) : '',
    n(lists.plans) ? count(n(lists.plans), 'plan') : '',
  ].filter(Boolean);
  const toggle = (id: string) => setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));
  return (
    <Sheet visible scroll={false} onClose={onClose}>
      <Text style={[styles.title, { fontSize: 18 }]}>Avoid songs from</Text>
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 12 }}>
        {(['parties', 'plans'] as const).map((t) => (
          <Pressable
            key={t}
            accessibilityRole="button"
            onPress={() => {
              setTab(t);
              setQuery('');
            }}
            style={({ pressed }) => ({
              flex: 1,
              alignItems: 'center',
              paddingVertical: 10,
              borderRadius: 12,
              backgroundColor: t === tab ? colors.accent : colors.cardAlt,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Text style={{ color: t === tab ? colors.accentText : colors.text, fontWeight: '700', fontSize: 14 }}>
              {t === 'parties' ? 'Parties' : 'Plans'} <Text style={{ opacity: 0.65 }}>{lists[t].length}</Text>
            </Text>
          </Pressable>
        ))}
      </View>
      {lists[tab].length >= 6 ? (
        <Field
          style={{ marginTop: 10 }}
          value={query}
          onChangeText={setQuery}
          placeholder={`Search ${tab}`}
          autoCorrect={false}
        />
      ) : null}
      <FormScroll style={{ flexGrow: 0, flexShrink: 1, marginTop: 8 }} bounces={false}>
        {list.map((p) => {
          const on = picked.includes(p.id);
          return (
            <Pressable
              key={p.id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              onPress={() => toggle(p.id)}
              style={({ pressed }) => [
                styles.row,
                {
                  gap: 12,
                  minHeight: 54,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.divider,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <View
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 5,
                  borderWidth: 2,
                  borderColor: on ? colors.accent : colors.muted,
                  backgroundColor: on ? colors.accent : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {on ? <Text style={{ color: colors.accentText, fontWeight: '800', fontSize: 14 }}>✓</Text> : null}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[styles.text, { fontWeight: '600' }]}>
                  {p.name}
                </Text>
                <Text style={styles.muted}>{partyInfo(p)}</Text>
              </View>
            </Pressable>
          );
        })}
        {list.length === 0 ? (
          <Text style={[styles.muted, { paddingVertical: 12 }]}>
            {q ? `Nothing matches "${query}".` : `No other ${tab} yet.`}
          </Text>
        ) : null}
      </FormScroll>
      <Text style={[styles.muted, { marginTop: 10 }]}>
        For a party, songs that played for at least 20 seconds count. For a plan, the whole list counts.
      </Text>
      <Button
        title={words.length ? `Avoid ${words.join(' and ')}` : 'Avoid none'}
        style={{ marginTop: 12 }}
        onPress={() => onDone(picked)}
      />
    </Sheet>
  );
}
