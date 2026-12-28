import { numberedName } from '../../engine/names';
import type { RulesetEntry } from '../../engine/types';
import { router } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { FormScroll } from '../../components/Keyboard';
import { MixStrip, mixColors, targetColors } from '../../components/Blend';
import { Sheet, SheetAction } from '../../components/Sheet';
import { UndoBar } from '../../components/UndoBar';
import { Button, colors, confirm, Field, styles } from '../../components/ui';
import { filterText, patternFor, validateRuleset } from '../../engine/generator';
import { newKey } from '../../engine/party';
import { blendSummary, byName, structureSummary, usedNote, whereUsed } from '../../lib/rules';
import { useData } from '../../state/data';

type Tab = 'mixes' | 'structures' | 'blends';
type Kind = 'ruleset' | 'structure' | 'blend';
const KIND: Record<Tab, Kind> = { mixes: 'ruleset', structures: 'structure', blends: 'blend' };
const WORD: Record<Kind, string> = { ruleset: 'mix', structure: 'structure', blend: 'blend' };
const PATH: Record<Kind, string> = { ruleset: '/ruleset/', structure: '/structure/', blend: '/blend/' };

/** A mix entry's filters in brackets: " (130–160 bpm, tagged medium or easy)". */
function filterNote(e: RulesetEntry): string {
  const t = filterText(e);
  return t ? ` (${t})` : '';
}

export default function RulesScreen() {
  const data = useData();
  const tab: Tab = data.settings.rulesTab ?? 'mixes';
  const kind = KIND[tab];
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<{ id: string; name: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [showUsed, setShowUsed] = useState(false);
  const color = useMemo(() => mixColors(data.rulesets), [data.rulesets]);
  const structuresById = useMemo(() => Object.fromEntries(data.structures.map((s) => [s.id, s])), [data.structures]);

  const counts: Record<Tab, number> = {
    mixes: data.rulesets.length,
    structures: data.structures.length,
    blends: data.blends.length,
  };
  const q = query.trim().toLowerCase();
  const match = (name: string) => !q || name.toLowerCase().includes(q);

  const openMenu = (id: string, name: string) => {
    setMenu({ id, name });
    setRenaming(null);
    setShowUsed(false);
  };
  const closeMenu = () => setMenu(null);

  const duplicate = (id: string) => {
    const nid = newKey();
    if (kind === 'ruleset') {
      const r = data.rulesets.find((x) => x.id === id);
      if (r)
        data.saveRuleset({
          ...r,
          id: nid,
          name: numberedName(
            r.name,
            data.rulesets.map((x) => x.name),
          ),
        });
    } else if (kind === 'structure') {
      const s = data.structures.find((x) => x.id === id);
      if (s)
        data.saveStructure({
          ...s,
          id: nid,
          name: numberedName(
            s.name,
            data.structures.map((x) => x.name),
          ),
        });
    } else {
      const b = data.blends.find((x) => x.id === id);
      if (b)
        data.saveBlend({
          ...b,
          id: nid,
          name: numberedName(
            b.name,
            data.blends.map((x) => x.name),
          ),
        });
    }
  };
  const rename = (id: string, name: string) => {
    if (kind === 'ruleset') {
      const r = data.rulesets.find((x) => x.id === id);
      if (r) data.saveRuleset({ ...r, name });
    } else if (kind === 'structure') {
      const s = data.structures.find((x) => x.id === id);
      if (s) data.saveStructure({ ...s, name });
    } else {
      const b = data.blends.find((x) => x.id === id);
      if (b) data.saveBlend({ ...b, name });
    }
  };
  const remove = async (id: string, name: string) => {
    const note = usedNote(whereUsed(data, kind, id));
    if (await confirm(`Delete ${WORD[kind]}`, `Delete "${name}"?${note}`, 'Delete')) {
      if (kind === 'ruleset') data.deleteRuleset(id);
      else if (kind === 'structure') data.deleteStructure(id);
      else data.deleteBlend(id);
    }
  };

  const card = (id: string, name: string, children: React.ReactNode, right?: React.ReactNode) => (
    <Pressable
      key={id}
      style={({ pressed }) => [
        styles.card,
        { flexDirection: 'row', alignItems: 'center', gap: 10, opacity: pressed ? 0.75 : 1 },
      ]}
      onPress={() => router.push(`${PATH[kind]}${id}` as never)}
      onLongPress={() => openMenu(id, name)}
      delayLongPress={350}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.text, { fontWeight: '700' }]}>{name}</Text>
        {children}
      </View>
      {right}
    </Pressable>
  );

  const list = () => {
    if (kind === 'ruleset') {
      const items = byName(data.rulesets).filter((r) => match(r.name));
      return items.map((r) => {
        const errors = validateRuleset(r);
        return card(
          r.id,
          r.name,
          <>
            <Text style={styles.muted} numberOfLines={2}>
              {r.entries.map((e) => `${data.playlistName(e.playlistId)} ${e.percent}%` + filterNote(e)).join(' · ')}
            </Text>
            {errors.length ? <Text style={{ color: colors.danger, fontSize: 13 }}>{errors[0]}</Text> : null}
          </>,
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color[r.id] }} />,
        );
      });
    }
    if (kind === 'structure') {
      return byName(data.structures)
        .filter((s) => match(s.name))
        .map((s) =>
          card(
            s.id,
            s.name,
            <Text style={styles.muted}>{structureSummary(data, s)}</Text>,
            <View style={{ maxWidth: 110 }}>
              <MixStrip ids={patternFor({ kind: 'structure', id: s.id }, structuresById).slice(0, 16)} color={color} />
            </View>,
          ),
        );
    }
    return byName(data.blends)
      .filter((b) => match(b.name))
      .map((b) => {
        const colorOf = targetColors(b);
        return card(
          b.id,
          b.name,
          <Text style={styles.muted}>{blendSummary(data, b)}</Text>,
          <View style={{ flexDirection: 'row', gap: 2 }}>
            {b.keys.slice(0, 6).map((k, i) => (
              <View key={i} style={{ width: 8, height: 18, borderRadius: 2, backgroundColor: colorOf(k.target) }} />
            ))}
          </View>,
        );
      });
  };

  const shown = list();
  const canCreate = kind === 'ruleset' || data.rulesets.length > 0;
  const intro: Record<Kind, string> = {
    ruleset: 'A mix picks songs from playlists by percentage, optionally only songs in a tempo range.',
    structure: 'A structure repeats mixes in a pattern, for example 2 songs from Medium, then 1 from Blues.',
    blend:
      'A blend changes from one structure or mix to the next over the party, for example to slower songs late in the evening.',
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FormScroll style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: 100 }]}>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {(['mixes', 'structures', 'blends'] as Tab[]).map((t) => (
            <Pressable
              key={t}
              onPress={() => {
                data.updateSettings({ rulesTab: t });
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
                {t[0].toUpperCase() + t.slice(1)} <Text style={{ opacity: 0.65 }}>{counts[t]}</Text>
              </Text>
            </Pressable>
          ))}
        </View>
        {counts[tab] >= 6 ? (
          <Field value={query} onChangeText={setQuery} placeholder={`Search ${tab}`} autoCorrect={false} />
        ) : null}
        <Text style={styles.muted}>{intro[kind]} Long-press an item for more.</Text>
        {counts[tab] === 0 ? (
          <Text style={styles.muted}>
            {canCreate ? `No ${tab} yet. Tap + to create one.` : 'Create a mix first: structures and blends use mixes.'}
          </Text>
        ) : shown.length === 0 ? (
          <Text style={styles.muted}>Nothing matches "{query}".</Text>
        ) : (
          shown
        )}
      </FormScroll>

      <Pressable
        accessibilityLabel={`New ${WORD[kind]}`}
        disabled={!canCreate}
        onPress={() => router.push(`${PATH[kind]}${newKey()}` as never)}
        style={({ pressed }) => ({
          position: 'absolute',
          right: 20,
          bottom: 20,
          width: 58,
          height: 58,
          borderRadius: 29,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.accent,
          opacity: !canCreate ? 0.35 : pressed ? 0.8 : 1,
          elevation: 4,
        })}
      >
        <Text style={{ color: colors.accentText, fontSize: 30, fontWeight: '700', marginTop: -2 }}>+</Text>
      </Pressable>

      {/* Above the + button. */}
      <UndoBar bottom={78} />

      <Sheet visible={!!menu} onClose={closeMenu}>
        {menu ? (
          <>
            <Text style={[styles.title, { fontSize: 18 }]}>{menu.name}</Text>
            {renaming !== null ? (
              <>
                <Field style={{ marginTop: 12 }} value={renaming} onChangeText={setRenaming} autoFocus />
                <Button
                  title="Save name"
                  style={{ marginTop: 10 }}
                  disabled={!renaming.trim()}
                  onPress={() => {
                    rename(menu.id, renaming.trim());
                    closeMenu();
                  }}
                />
                <Button kind="secondary" title="Cancel" style={{ marginTop: 8 }} onPress={() => setRenaming(null)} />
              </>
            ) : (
              <>
                <SheetAction icon="✎" label="Rename" onPress={() => setRenaming(menu.name)} />
                <SheetAction
                  icon="⧉"
                  label="Duplicate"
                  detail={`Adds "${numberedName(
                    menu.name,
                    (kind === 'ruleset' ? data.rulesets : kind === 'structure' ? data.structures : data.blends).map(
                      (x) => x.name,
                    ),
                  )}"`}
                  onPress={() => {
                    duplicate(menu.id);
                    closeMenu();
                  }}
                />
                {kind !== 'blend' ? (
                  <SheetAction icon="⌖" label="Where used" onPress={() => setShowUsed(!showUsed)} />
                ) : null}
                {showUsed ? (
                  <Text
                    style={[
                      styles.muted,
                      { backgroundColor: colors.subtle, padding: 10, borderRadius: 10, marginTop: 8 },
                    ]}
                  >
                    {whereUsed(data, kind, menu.id).length
                      ? `Used in ${whereUsed(data, kind, menu.id).join(', ')}.`
                      : 'Not used in any structure or blend.'}
                  </Text>
                ) : null}
                <SheetAction
                  icon="✕"
                  color={colors.danger}
                  label="Delete"
                  onPress={() => {
                    const m = menu;
                    closeMenu();
                    void remove(m.id, m.name);
                  }}
                />
              </>
            )}
          </>
        ) : null}
      </Sheet>
    </View>
  );
}
