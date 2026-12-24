import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  addToken,
  bpmPartText,
  canClose,
  canJoin,
  exprError,
  removeToken,
  replaceToken,
  simpleToExpr,
} from '../engine/filterExpr';
import { entryMatches, hasBpmRange, hasFilter, usesBpm, usesExpr, filterText } from '../engine/generator';
import { hasTagFilter, matchesTags, tagFilterText } from '../engine/songTags';
import type { BpmOp, FilterToken, RulesetEntry, Track } from '../engine/types';
import { bpmOf, ensureBpm, isManualBpm } from '../lib/bpm';
import { useData } from '../state/data';
import { Sheet } from './Sheet';
import { Button, Chip, colors, Field, palette, styles } from './ui';

/** A tag's own colour, the same everywhere in the filter. */
export function tagColor(tag: string): string {
  let h = 0;
  for (const ch of tag) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

const label = { fontSize: 11, fontWeight: '700' as const, letterSpacing: 1.2, color: colors.muted };

/** One part of an expression, as the filter shows it. */
function TokenView({ t, onPress }: { t: FilterToken; onPress?: () => void }) {
  let inner: React.ReactNode;
  if (t.k === 'tag') {
    const c = tagColor(t.tag);
    inner = (
      <View style={{ backgroundColor: c + '2E', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 }}>
        <Text style={{ color: c, fontSize: 15, fontWeight: '600' }}>{t.tag}</Text>
      </View>
    );
  } else if (t.k === 'bpm') {
    inner = (
      <View style={{ backgroundColor: colors.cardAlt, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 }}>
        <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>{bpmPartText(t)}</Text>
      </View>
    );
  } else if (t.k === '(' || t.k === ')') {
    inner = <Text style={{ color: colors.backup, fontSize: 20, fontWeight: '800', paddingHorizontal: 2 }}>{t.k}</Text>;
  } else {
    inner = (
      <Text
        style={{
          color: t.k === 'not' ? colors.danger : colors.text,
          fontSize: 14,
          fontWeight: '800',
          paddingHorizontal: 2,
        }}
      >
        {t.k.toUpperCase()}
      </Text>
    );
  }
  if (!onPress) return <>{inner}</>;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
      {inner}
    </Pressable>
  );
}

/** An expression as coloured parts. */
export function ExprTokens({
  tokens,
  onPress,
  children,
}: {
  tokens: FilterToken[];
  onPress?: (i: number) => void;
  /** Shown after the last part (the cursor). */
  children?: React.ReactNode;
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
      {tokens.map((t, i) => (
        <TokenView key={i} t={t} onPress={onPress ? () => onPress(i) : undefined} />
      ))}
      {children}
    </View>
  );
}

export interface EntryFit {
  total: number;
  fit: number;
  /** Songs left out because their tempo is unknown (only when the filter uses BPM). */
  unknown: number;
  /** Songs left out because their tempo isn't confirmed (with "only confirmed bpm"). */
  unconfirmed: number;
}

/** How many songs of the entry's playlist pass its filter. Looks up missing tempos when needed. */
export function useEntryFit(entry: RulesetEntry, enabled = true) {
  const data = useData();
  const [fit, setFit] = useState<EntryFit | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify([
    entry.playlistId,
    entry.filterMode,
    entry.expr,
    entry.tags,
    entry.tagMode,
    entry.bpmMin,
    entry.bpmMax,
    entry.onlyConfirmed,
  ]);
  useEffect(() => {
    if (!enabled || !hasFilter(entry)) {
      setFit(null);
      return;
    }
    let cancelled = false;
    setError(null);
    (async () => {
      try {
        const pool: Track[] = await data.getPool(entry.playlistId);
        const bpm = usesBpm(entry);
        if (bpm)
          await ensureBpm(pool, (done, total) => !cancelled && setProgress(done < total ? { done, total } : null));
        if (cancelled) return;
        setProgress(null);
        const known = bpm ? pool.filter((t) => bpmOf(t.id) != null) : pool;
        const pass = (t: Track, confirmed: boolean) => entryMatches(entry, data.tagsOf(t), bpmOf(t.id), confirmed);
        const fitCount = pool.filter((t) => pass(t, isManualBpm(t.id))).length;
        const unconfirmed =
          bpm && entry.onlyConfirmed ? known.filter((t) => !isManualBpm(t.id) && pass(t, true)).length : 0;
        setFit({ total: pool.length, fit: fitCount, unknown: pool.length - known.length, unconfirmed });
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, data.tagsOf]);
  return { fit, progress, error };
}

/** "74 of 412 songs fit. 23 have no known tempo and are left out." */
export function FitLine({ entry, enabled = true }: { entry: RulesetEntry; enabled?: boolean }) {
  return <FitText {...useEntryFit(entry, enabled)} />;
}

function FitText({ fit, progress, error }: ReturnType<typeof useEntryFit>) {
  if (progress)
    return (
      <Text style={styles.muted}>
        Getting song tempos: {progress.done} of {progress.total}. Each song is only looked up once.
      </Text>
    );
  if (error) return <Text style={[styles.muted, { color: colors.warn }]}>{error}</Text>;
  if (!fit) return null;
  return (
    <Text style={[styles.muted, fit.fit === 0 ? { color: colors.warn } : null]}>
      <Text style={{ color: colors.text, fontWeight: '700' }}>
        {fit.fit} of {fit.total}
      </Text>{' '}
      songs fit.
      {fit.unknown > 0 ? ` ${fit.unknown} have no known tempo and are left out.` : ''}
      {fit.unconfirmed > 0
        ? ` ${fit.unconfirmed} more ${fit.unconfirmed === 1 ? 'fits' : 'fit'} with an unconfirmed online tempo and ${fit.unconfirmed === 1 ? 'is' : 'are'} left out.`
        : ''}
    </Text>
  );
}

/** The filter part of a mix entry's card: what it is, how many songs fit, and Edit. */
export function FilterSummary({ entry, onEdit }: { entry: RulesetEntry; onEdit: () => void }) {
  if (!hasFilter(entry)) {
    return <Button small kind="ghost" title="Advanced: filter" onPress={onEdit} style={{ alignSelf: 'flex-start' }} />;
  }
  return (
    <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 8 }}>
      <View style={styles.row}>
        <Text style={[styles.text, { flex: 1, fontWeight: '700' }]}>Filter</Text>
        <Button small kind="ghost" title="Edit" onPress={onEdit} />
      </View>
      {usesExpr(entry) ? (
        <ExprTokens tokens={entry.expr ?? []} />
      ) : (
        <Text style={styles.text}>Only songs {filterText(entry)}</Text>
      )}
      <FitLine entry={entry} />
    </View>
  );
}

function Check({ on, title, onPress }: { on: boolean; title: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={[styles.row, { paddingVertical: 4 }]}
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
      <Text style={[styles.text, { flex: 1 }]}>{title}</Text>
    </Pressable>
  );
}

const OPS: BpmOp[] = ['<', '>', '<=', '>=', 'between'];

/** Sheet to enter a BPM part: a comparison and one or two numbers, with a keypad. */
function BpmSheet({
  start,
  editing,
  onDone,
  onRemove,
  onClose,
}: {
  start: { op: BpmOp; a?: number; b?: number } | null;
  editing: boolean;
  onDone: (t: FilterToken) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [op, setOp] = useState<BpmOp>('<');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [field, setField] = useState<'a' | 'b'>('a');
  useEffect(() => {
    if (!start) return;
    setOp(start.op);
    setA(start.a != null ? String(start.a) : '');
    setB(start.b != null ? String(start.b) : '');
    setField('a');
  }, [start]);
  const between = op === 'between';
  const set = field === 'a' || !between ? setA : setB;
  const press = (d: string) => set((v) => (v + d).replace(/^0+(?=\d)/, '').slice(0, 3));
  const back = () => set((v) => v.slice(0, -1));
  const ok = a !== '' && (!between || b !== '');
  const hint = !a
    ? 'Type the tempo in beats per minute.'
    : op === 'between'
      ? `${a} and ${b || '…'} both count.`
      : op === '<'
        ? `Below ${a}; ${a} itself doesn't count.`
        : op === '>'
          ? `Above ${a}; ${a} itself doesn't count.`
          : op === '<='
            ? `${a} and below.`
            : `${a} and above.`;
  const box = (which: 'a' | 'b', value: string) => (
    <Pressable
      onPress={() => setField(which)}
      style={{
        flex: 1,
        borderRadius: 14,
        borderWidth: 2,
        borderColor: field === which || !between ? colors.accent : 'transparent',
        backgroundColor: colors.cardAlt,
        paddingVertical: 10,
        alignItems: 'center',
      }}
    >
      <Text style={{ color: value ? colors.text : colors.muted, fontSize: 26, fontWeight: '700' }}>{value || '…'}</Text>
    </Pressable>
  );
  const key = (k: string, onPress: () => void) => (
    <Pressable
      key={k}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        backgroundColor: pressed ? colors.border : colors.cardAlt,
        borderRadius: 12,
        paddingVertical: 9,
        alignItems: 'center',
      })}
    >
      <Text style={{ color: colors.text, fontSize: 20, fontWeight: '600' }}>{k}</Text>
    </Pressable>
  );
  return (
    <Sheet visible={!!start} onClose={onClose}>
      <View style={{ gap: 10 }}>
        <Text style={[styles.title, { fontSize: 20 }]}>BPM</Text>
        <View style={styles.row}>
          {OPS.map((o) => (
            <Button
              key={o}
              small
              kind={op === o ? 'primary' : 'secondary'}
              title={o}
              style={o === 'between' ? { flex: 2 } : { flex: 1 }}
              onPress={() => {
                setOp(o);
                if (o !== 'between') setField('a');
              }}
            />
          ))}
        </View>
        <View style={[styles.row, { gap: 10 }]}>
          {box('a', a)}
          {between ? <Text style={styles.text}>and</Text> : null}
          {between ? box('b', b) : null}
        </View>
        <Text style={styles.muted}>{hint}</Text>
        {[
          ['1', '2', '3'],
          ['4', '5', '6'],
          ['7', '8', '9'],
        ].map((row) => (
          <View key={row[0]} style={[styles.row, { gap: 8 }]}>
            {row.map((d) => key(d, () => press(d)))}
          </View>
        ))}
        <View style={[styles.row, { gap: 8 }]}>
          <View style={{ flex: 1 }} />
          {key('0', () => press('0'))}
          {key('⌫', back)}
        </View>
        <View style={[styles.row, { gap: 10 }]}>
          <Button
            kind="secondary"
            title={editing ? 'Remove' : 'Cancel'}
            style={{ flex: 1 }}
            onPress={editing ? onRemove : onClose}
          />
          <Button
            title={editing ? 'Change' : 'Insert'}
            style={{ flex: 1 }}
            disabled={!ok}
            onPress={() => {
              const x = Number(a);
              const y = Number(b);
              onDone(between ? { k: 'bpm', op, a: Math.min(x, y), b: Math.max(x, y) } : { k: 'bpm', op, a: x });
            }}
          />
        </View>
      </View>
    </Sheet>
  );
}

/** Full-screen editor for a mix entry's filter: the simple one, or an expression built by tapping. */
export function FilterEditor({
  entry,
  title,
  backTitle,
  onDone,
  onClose,
}: {
  /** The entry to edit; null: closed. */
  entry: RulesetEntry | null;
  title: string;
  backTitle: string;
  onDone: (e: RulesetEntry) => void;
  onClose: () => void;
}) {
  const data = useData();
  const [e, setE] = useState<RulesetEntry | null>(entry);
  const [bpm, setBpm] = useState<{ index: number | null; start: { op: BpmOp; a?: number; b?: number } } | null>(null);
  const [tagAt, setTagAt] = useState<number | null>(null);
  useEffect(() => setE(entry), [entry]);
  if (!e) return null;
  const expr = e.expr ?? [];
  const isExpr = usesExpr(e);
  const err = isExpr ? exprError(expr) : null;
  const patch = (p: Partial<RulesetEntry>) => setE((x) => (x ? { ...x, ...p } : x));
  const setExpr = (next: FilterToken[]) => patch({ expr: next });
  const add = (t: FilterToken) => setExpr(addToken(expr, t));
  const tap = (i: number) => {
    const t = expr[i];
    if (t.k === 'and' || t.k === 'or') setExpr(replaceToken(expr, i, { k: t.k === 'and' ? 'or' : 'and' }));
    else if (t.k === 'tag') setTagAt(i);
    else if (t.k === 'bpm') setBpm({ index: i, start: t });
    else setExpr(removeToken(expr, i));
  };
  const last = expr[expr.length - 1];
  const opBtn = (t: FilterToken, text: string, enabled: boolean) => (
    <Button
      key={text}
      kind="secondary"
      title={text}
      disabled={!enabled}
      style={{ flex: 1, paddingHorizontal: 0 }}
      onPress={() => add(t)}
    />
  );
  const [errHead, ...errRest] = (err ?? '').split('. ');
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.screen}>
        <ScrollView contentContainerStyle={[styles.content, { gap: 14 }]}>
          <View style={styles.row}>
            <Button kind="ghost" small title={`‹ ${backTitle}`} onPress={onClose} />
            <View style={{ flex: 1 }} />
            <Button small title="Done" disabled={!!err} onPress={() => onDone(e)} />
          </View>
          <Text style={[styles.title, { fontSize: 26 }]}>{title}</Text>
          <View style={[styles.row, { backgroundColor: colors.card, borderRadius: 14, padding: 4 }]}>
            <Button
              kind={!isExpr ? 'primary' : 'ghost'}
              title="Simple"
              style={{ flex: 1 }}
              onPress={() => patch({ filterMode: 'simple' })}
            />
            <Button
              kind={isExpr ? 'primary' : 'ghost'}
              title="Expression"
              style={{ flex: 1 }}
              onPress={() => patch({ filterMode: 'expr', expr: e.expr && e.expr.length ? e.expr : simpleToExpr(e) })}
            />
          </View>

          {!isExpr ? (
            <View style={{ gap: 12 }}>
              <TagFilter entry={e} onChange={patch} />
              <BpmRange entry={e} onChange={patch} />
            </View>
          ) : (
            <View style={{ gap: 14 }}>
              <View
                style={{
                  borderWidth: 2,
                  borderColor: err ? colors.danger : colors.accent,
                  borderRadius: 16,
                  padding: 12,
                  minHeight: 100,
                  backgroundColor: colors.card,
                }}
              >
                <ExprTokens tokens={expr} onPress={tap}>
                  <View style={{ width: 2, height: 24, backgroundColor: colors.accent }} />
                  {expr.length === 0 ? (
                    <Text style={styles.muted}>Tap tags, BPM and AND / OR / NOT below. Empty: all songs.</Text>
                  ) : null}
                </ExprTokens>
              </View>
              {err ? (
                <Text style={styles.text}>
                  <Text style={{ fontWeight: '700' }}>{errHead}.</Text>
                  {errRest.length ? <Text style={{ color: colors.danger }}> {errRest.join('. ')}</Text> : null}
                </Text>
              ) : (
                <FitLine entry={e} />
              )}

              <Text style={label}>TAGS</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {data.tagCatalog.map((t) => (
                  <TokenView key={t} t={{ k: 'tag', tag: t }} onPress={() => add({ k: 'tag', tag: t })} />
                ))}
                {data.tagCatalog.length === 0 ? (
                  <Text style={styles.muted}>No tags yet. Tag songs on the Playlists tab first.</Text>
                ) : null}
              </View>

              <Text style={label}>COMBINE</Text>
              <View style={[styles.row, { gap: 8 }]}>
                {opBtn({ k: 'and' }, 'AND', canJoin(expr))}
                {opBtn({ k: 'or' }, 'OR', canJoin(expr))}
                {opBtn({ k: 'not' }, 'NOT', true)}
                {opBtn({ k: '(' }, '(', true)}
                {opBtn({ k: ')' }, ')', canClose(expr))}
                <Button
                  kind="secondary"
                  title="⌫"
                  disabled={!last}
                  style={{ flex: 1, paddingHorizontal: 0 }}
                  onPress={() => setExpr(expr.slice(0, -1))}
                />
              </View>

              <Text style={label}>BPM</Text>
              <View style={[styles.row, { gap: 8 }]}>
                {OPS.map((o) => (
                  <Button
                    key={o}
                    kind="secondary"
                    title={o}
                    style={o === 'between' ? { flex: 2, paddingHorizontal: 0 } : { flex: 1, paddingHorizontal: 0 }}
                    onPress={() => setBpm({ index: null, start: { op: o } })}
                  />
                ))}
              </View>
              {usesBpm(e) ? (
                <Check
                  on={!!e.onlyConfirmed}
                  title="Only confirmed bpm"
                  onPress={() => patch({ onlyConfirmed: !e.onlyConfirmed })}
                />
              ) : null}
              <Text style={styles.muted}>
                AND is added for you between parts. Tap it to switch to OR. AND goes before OR unless you use brackets.
                Tap any part to change or remove it. Songs with no known tempo never fit a filter that uses BPM.
              </Text>
            </View>
          )}

          {hasFilter(e) ? (
            <Button
              kind="ghost"
              title="Remove filter"
              onPress={() =>
                onDone({
                  ...e,
                  filterMode: undefined,
                  expr: undefined,
                  tags: undefined,
                  tagMode: undefined,
                  bpmMin: null,
                  bpmMax: null,
                  onlyConfirmed: false,
                })
              }
            />
          ) : null}
        </ScrollView>

        <BpmSheet
          start={bpm?.start ?? null}
          editing={bpm?.index != null}
          onClose={() => setBpm(null)}
          onRemove={() => {
            if (bpm?.index != null) setExpr(removeToken(expr, bpm.index));
            setBpm(null);
          }}
          onDone={(t) => {
            setExpr(bpm?.index != null ? replaceToken(expr, bpm.index, t) : addToken(expr, t));
            setBpm(null);
          }}
        />
        <Sheet visible={tagAt != null} onClose={() => setTagAt(null)}>
          {tagAt != null && expr[tagAt]?.k === 'tag' ? (
            <View style={{ gap: 12 }}>
              <Text style={[styles.title, { fontSize: 18 }]}>Change or remove this tag</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {data.tagCatalog.map((t) => (
                  <Chip
                    key={t}
                    label={t}
                    color={tagColor(t)}
                    selected={(expr[tagAt] as { tag: string }).tag === t}
                    onPress={() => {
                      setExpr(replaceToken(expr, tagAt, { k: 'tag', tag: t }));
                      setTagAt(null);
                    }}
                  />
                ))}
              </View>
              <Button
                kind="secondary"
                title="Remove"
                onPress={() => {
                  setExpr(removeToken(expr, tagAt));
                  setTagAt(null);
                }}
              />
            </View>
          ) : null}
        </Sheet>
      </SafeAreaView>
    </Modal>
  );
}

/**
 * Advanced option of a mix entry: only use songs with any / all / none of some song tags.
 * Shows how many songs of the playlist pass.
 */
export function TagFilter({
  entry,
  onChange,
}: {
  entry: RulesetEntry;
  onChange: (patch: Partial<RulesetEntry>) => void;
}) {
  const data = useData();
  const active = hasTagFilter(entry);
  const [open, setOpen] = useState(active);
  const [pool, setPool] = useState<Track[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    data.getPool(entry.playlistId).then(
      (p) => !cancelled && setPool(p),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, entry.playlistId]);

  if (!open) {
    return (
      <Button
        small
        kind="ghost"
        title="+ Song tags"
        onPress={() => setOpen(true)}
        style={{ alignSelf: 'flex-start' }}
      />
    );
  }
  const tags = entry.tags ?? [];
  const mode = entry.tagMode ?? 'any';
  const toggle = (t: string) => {
    const next = tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t];
    onChange({ tags: next.length ? next : undefined, tagMode: next.length ? mode : undefined });
  };
  const fit = pool && active ? pool.filter((t) => matchesTags(entry, data.tagsOf(t))).length : null;
  const untagged = pool ? pool.filter((t) => data.tagsOf(t).length === 0).length : 0;
  return (
    <View style={{ gap: 6, borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 8 }}>
      <View style={styles.row}>
        <Text style={[styles.text, { flex: 1, fontWeight: '600' }]}>Song tags</Text>
        <Button
          small
          kind="ghost"
          title="Remove"
          onPress={() => {
            onChange({ tags: undefined, tagMode: undefined });
            setOpen(false);
          }}
        />
      </View>
      <View style={styles.row}>
        {(
          [
            ['any', 'has any of'],
            ['all', 'has all of'],
            ['none', 'has none of'],
          ] as const
        ).map(([k, label]) => (
          <Button
            key={k}
            small
            kind={mode === k ? 'primary' : 'secondary'}
            title={label}
            onPress={() => onChange({ tagMode: k })}
          />
        ))}
      </View>
      <View style={styles.wrap}>
        {data.tagCatalog.map((t) => (
          <Chip key={t} label={tags.includes(t) ? `✓ ${t}` : t} selected={tags.includes(t)} onPress={() => toggle(t)} />
        ))}
      </View>
      {data.tagCatalog.length === 0 ? (
        <Text style={styles.muted}>No tags yet. Tag songs on the Playlists tab first.</Text>
      ) : !active ? (
        <Text style={styles.muted}>Pick one or more tags.</Text>
      ) : fit !== null ? (
        <Text style={[styles.muted, fit === 0 ? { color: colors.warn } : null]}>
          Only songs {tagFilterText(entry)}: {fit} of {pool!.length} songs fit
          {hasBpmRange(entry) ? ' (before the bpm range)' : ''}.
          {untagged > 0 && mode !== 'none' ? ` ${untagged} have no tags yet.` : ''}
        </Text>
      ) : null}
      {active && untagged > 0 ? (
        <Button
          small
          kind="secondary"
          title="Tag songs"
          onPress={() => router.push(`/bpm/${entry.playlistId}`)}
          style={{ alignSelf: 'flex-start' }}
        />
      ) : null}
    </View>
  );
}

/**
 * Advanced option of a mix entry: only use songs within a tempo range. Looks up the tempo of
 * every song in the playlist (cached on the device) and shows how many songs fit.
 */
export function BpmRange({
  entry,
  onChange,
}: {
  entry: RulesetEntry;
  onChange: (patch: Partial<RulesetEntry>) => void;
}) {
  const active = hasBpmRange(entry);
  const [open, setOpen] = useState(active);
  // This part only counts its own tempo range; the tags of the entry are counted under "Song tags".
  const range: RulesetEntry = { ...entry, filterMode: undefined, expr: undefined, tags: undefined, tagMode: undefined };
  const { fit, progress, error } = useEntryFit(range, open && active);

  if (!open) {
    return (
      <Button
        small
        kind="ghost"
        title="+ BPM range"
        onPress={() => setOpen(true)}
        style={{ alignSelf: 'flex-start' }}
      />
    );
  }
  const num = (t: string) => {
    const d = t.replace(/\D/g, '').slice(0, 3);
    return d === '' ? null : Number(d);
  };
  return (
    <View style={{ gap: 6, borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 8 }}>
      <Text style={styles.text}>Only songs with a tempo of</Text>
      <View style={styles.row}>
        <Field
          style={{ width: 70, textAlign: 'center' }}
          keyboardType="number-pad"
          inputMode="numeric"
          placeholder="min"
          value={entry.bpmMin == null ? '' : String(entry.bpmMin)}
          onChangeText={(t) => onChange({ bpmMin: num(t) })}
        />
        <Text style={styles.text}>to</Text>
        <Field
          style={{ width: 70, textAlign: 'center' }}
          keyboardType="number-pad"
          inputMode="numeric"
          placeholder="max"
          value={entry.bpmMax == null ? '' : String(entry.bpmMax)}
          onChangeText={(t) => onChange({ bpmMax: num(t) })}
        />
        <Text style={styles.text}>bpm</Text>
        <View style={{ flex: 1 }} />
        <Button
          small
          kind="ghost"
          title="Remove"
          onPress={() => {
            onChange({ bpmMin: null, bpmMax: null, onlyConfirmed: false });
            setOpen(false);
          }}
        />
      </View>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: !!entry.onlyConfirmed }}
        onPress={() => onChange({ onlyConfirmed: !entry.onlyConfirmed })}
        style={[styles.row, { paddingVertical: 4 }]}
      >
        <View
          style={{
            width: 22,
            height: 22,
            borderRadius: 5,
            borderWidth: 2,
            borderColor: entry.onlyConfirmed ? colors.accent : colors.muted,
            backgroundColor: entry.onlyConfirmed ? colors.accent : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {entry.onlyConfirmed ? (
            <Text style={{ color: colors.accentText, fontWeight: '800', fontSize: 14 }}>✓</Text>
          ) : null}
        </View>
        <Text style={[styles.text, { flex: 1 }]}>Only confirmed bpm</Text>
      </Pressable>
      {entry.onlyConfirmed ? (
        <Text style={styles.muted}>
          Uses only songs whose tempo you set, tapped or confirmed, not plain online values.
        </Text>
      ) : null}
      {!active ? (
        <Text style={styles.muted}>Leave a box empty for no limit on that side.</Text>
      ) : (
        <FitText fit={fit} progress={progress} error={error} />
      )}
      {active && fit && fit.unknown > 0 && !progress ? (
        <Button
          small
          kind="secondary"
          title="Set missing tempos"
          onPress={() => router.push(`/bpm/${entry.playlistId}`)}
          style={{ alignSelf: 'flex-start' }}
        />
      ) : null}
    </View>
  );
}
