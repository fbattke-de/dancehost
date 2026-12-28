import { router, useIsFocused } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  backspace,
  bpmPartText,
  canClose,
  canJoin,
  exprError,
  insertToken,
  removeAt,
  replaceToken,
  sameFilter,
  simpleToExpr,
  tokenText,
  type Edited,
} from '../engine/filterExpr';
import { entryMatches, hasBpmRange, hasFilter, usesBpm, usesExpr, filterText } from '../engine/generator';
import { hasTagFilter, matchesTags, tagFilterText } from '../engine/songTags';
import type { BpmOp, FilterToken, RulesetEntry, Track } from '../engine/types';
import { bpmOf, ensureBpm, isManualBpm } from '../lib/bpm';
import { useData } from '../state/data';
import { dismissUndo, offerUndo } from '../state/undo';
import { FormScroll, KeyboardSpace } from './Keyboard';
import { Sheet } from './Sheet';
import { Button, Chip, colors, Field, palette, styles } from './ui';
import { useLeaveGuard } from './LeaveGuard';
import { UndoBar } from './UndoBar';

/** A tag's own colour, the same everywhere in the filter. */
export function tagColor(tag: string): string {
  let h = 0;
  for (const ch of tag) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

const label = { fontSize: 11, fontWeight: '700' as const, letterSpacing: 1.2, color: colors.muted };

/** One part of an expression, as the filter shows it. */
function TokenView({ t, onPress, tall }: { t: FilterToken; onPress?: () => void; tall?: boolean }) {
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
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        opacity: pressed ? 0.6 : 1,
        ...(tall ? { minWidth: 24, height: 44, alignItems: 'center', justifyContent: 'center' } : null),
      })}
    >
      {inner}
    </Pressable>
  );
}

/** An expression as coloured parts. */
function ExprTokens({ tokens }: { tokens: FilterToken[] }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
      {tokens.map((t, i) => (
        <TokenView key={i} t={t} />
      ))}
    </View>
  );
}

/** A place between two parts, as high as a thumb needs; shows the cursor when it is there. */
function Gap({ on, label, wide, onPress }: { on: boolean; label: string; wide?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={{ width: wide ? 24 : 16, height: 44, alignItems: 'center', justifyContent: 'center' }}
    >
      <View style={{ width: 3, height: 32, borderRadius: 2, backgroundColor: on ? colors.accent : 'transparent' }} />
    </Pressable>
  );
}

/**
 * The expression while it is edited. Tapping a part puts the cursor behind it, and tapping the part
 * the cursor is already behind changes it; tapping a gap puts the cursor there, and the empty space
 * puts it at the end.
 */
function ExprBox({
  tokens,
  cursor,
  error,
  onCursor,
  onEdit,
}: Edited & { error: boolean; onCursor: (at: number) => void; onEdit: (i: number) => void }) {
  return (
    <Pressable
      onPress={() => onCursor(tokens.length)}
      style={{
        borderWidth: 2,
        borderColor: error ? colors.danger : colors.accent,
        borderRadius: 16,
        paddingHorizontal: 6,
        paddingVertical: 8,
        minHeight: 100,
        backgroundColor: colors.card,
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        alignContent: 'flex-start',
      }}
    >
      <Gap wide on={cursor === 0} label="Cursor to the start" onPress={() => onCursor(0)} />
      {tokens.map((t, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <TokenView t={t} tall onPress={() => (cursor === i + 1 ? onEdit(i) : onCursor(i + 1))} />
          <Gap on={cursor === i + 1} label={`Cursor behind ${tokenText(t)}`} onPress={() => onCursor(i + 1)} />
        </View>
      ))}
      {tokens.length === 0 ? (
        <Text style={[styles.muted, { flex: 1 }]}>Tap tags, BPM and AND / OR / NOT below. Empty: all songs.</Text>
      ) : null}
    </Pressable>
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
  // Counted again after a visit to the playlist screen, where tags and tempos are set.
  const focused = useIsFocused();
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
    if (!focused) return;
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
  }, [key, enabled, focused, data.tagsOf]);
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
  const focused = useIsFocused();
  const [e, setE] = useState<RulesetEntry | null>(entry);
  const [bpm, setBpm] = useState<{ index: number | null; start: { op: BpmOp; a?: number; b?: number } } | null>(null);
  const [tagAt, setTagAt] = useState<number | null>(null);
  /** Where the next part of the expression goes. */
  const [cursor, setCursor] = useState(0);
  const offered = useRef<number | null>(null);
  useEffect(() => {
    setE(entry);
    setCursor(entry?.expr?.length ?? 0);
    // Closed: what was edited here is gone or was handed over.
    return () => dismissUndo(offered.current);
  }, [entry]);
  const expr = e?.expr ?? [];
  const isExpr = !!e && usesExpr(e);
  const err = isExpr ? exprError(expr) : null;
  const guard = useLeaveGuard({
    changed: !!entry && !!e && !sameFilter(entry, e),
    name: 'this filter',
    problem: err,
    saveTitle: 'Keep changes and go back',
    onSave: () => e && onDone(e),
    onClose,
  });
  // While the playlist screen is open (Tag songs, Set missing tempos) the editor would cover it. What
  // was changed here stays, and the editor is back when that screen closes.
  if (!e || !focused) return null;
  const patch = (p: Partial<RulesetEntry>) => {
    // What was removed before this can't go back any more.
    dismissUndo(offered.current);
    setE((x) => (x ? { ...x, ...p } : x));
  };
  /** Takes something out of the filter, with undo. */
  const remove = (label: string, p: Partial<RulesetEntry>, to = cursor, group?: string) => {
    setE({ ...e, ...p });
    setCursor(to);
    offered.current = offerUndo(
      label,
      () => {
        setE(e);
        setCursor(cursor);
      },
      { group, plural: '# parts removed' },
    );
  };
  const here: Edited = { tokens: expr, cursor: Math.min(cursor, expr.length) };
  const edit = (next: Edited) => {
    patch({ expr: next.tokens });
    setCursor(next.cursor);
  };
  const add = (t: FilterToken) => edit(insertToken(here, t));
  const removePart = (i: number) => {
    const next = removeAt(here, i);
    const k = expr[i].k;
    remove(
      k === '(' || k === ')' ? 'Brackets removed' : `“${tokenText(expr[i])}” removed`,
      { expr: next.tokens },
      next.cursor,
    );
  };
  /** What the part at i can be changed to: the button below the expression, and a second tap on the part. */
  const change = (i: number): { title: string; run: () => void } | null => {
    const t = expr[i];
    switch (t?.k) {
      case 'and':
      case 'or': {
        const other = t.k === 'and' ? 'or' : 'and';
        return {
          title: `Change to ${other.toUpperCase()}`,
          run: () => patch({ expr: replaceToken(expr, i, { k: other }) }),
        };
      }
      case 'tag':
        return { title: `Change “${t.tag}”`, run: () => setTagAt(i) };
      case 'bpm':
        return { title: 'Change BPM', run: () => setBpm({ index: i, start: t }) };
      case '(':
      case ')':
        return { title: 'Remove this pair ( )', run: () => removePart(i) };
      default:
        return null;
    }
  };
  const changeHere = change(here.cursor - 1);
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
  /** The first sentence is what is wrong, the rest what to do. */
  const errEnd = err ? err.indexOf('. ') + 1 || err.length : 0;
  return (
    <Modal visible animationType="slide" onRequestClose={guard.close}>
      <KeyboardSpace style={{ backgroundColor: colors.bg }}>
        <SafeAreaView style={styles.screen}>
          <FormScroll contentContainerStyle={[styles.content, { gap: 14 }]}>
            <View style={styles.row}>
              <Button kind="ghost" small title={`‹ ${backTitle}`} onPress={guard.close} />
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
                onPress={() => {
                  const next = expr.length ? expr : simpleToExpr(e);
                  patch({ filterMode: 'expr', expr: next });
                  if (!isExpr) setCursor(next.length);
                }}
              />
            </View>

            {!isExpr ? (
              <View style={{ gap: 12 }}>
                <TagFilter entry={e} onChange={patch} onRemove={(p) => remove('Song tags removed', p)} />
                <BpmRange entry={e} onChange={patch} onRemove={(p) => remove('BPM range removed', p)} />
              </View>
            ) : (
              <View style={{ gap: 14 }}>
                <ExprBox {...here} error={!!err} onCursor={setCursor} onEdit={(i) => change(i)?.run()} />
                <View style={[styles.row, { gap: 8 }]}>
                  <Button
                    kind="secondary"
                    title="◀"
                    label="Cursor left"
                    disabled={here.cursor === 0}
                    onPress={() => setCursor(here.cursor - 1)}
                  />
                  <Button
                    kind="secondary"
                    title="▶"
                    label="Cursor right"
                    disabled={here.cursor === expr.length}
                    onPress={() => setCursor(here.cursor + 1)}
                  />
                  <View style={{ flex: 1 }} />
                  {changeHere ? <Button kind="ghost" title={changeHere.title} onPress={changeHere.run} /> : null}
                </View>
                {err ? (
                  <Text style={styles.text}>
                    <Text style={{ fontWeight: '700' }}>{err.slice(0, errEnd)}</Text>
                    <Text style={{ color: colors.danger }}>{err.slice(errEnd)}</Text>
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
                  {opBtn({ k: 'and' }, 'AND', canJoin(expr, here.cursor))}
                  {opBtn({ k: 'or' }, 'OR', canJoin(expr, here.cursor))}
                  {opBtn({ k: 'not' }, 'NOT', true)}
                  {opBtn({ k: '(' }, '(', true)}
                  {opBtn({ k: ')' }, ')', canClose(expr, here.cursor))}
                  <Button
                    kind="secondary"
                    title="⌫"
                    disabled={here.cursor === 0}
                    style={{ flex: 1, paddingHorizontal: 0 }}
                    onPress={() => {
                      const next = backspace(here);
                      const text = tokenText(expr[here.cursor - 1]);
                      remove(`“${text}” removed`, { expr: next.tokens }, next.cursor, 'filter ⌫');
                    }}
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
                  New parts go where the cursor is. Tap a part or a gap to put it there, or use ◀ ▶. Tap a part again to
                  change it. AND is added for you between parts, and goes before OR unless you use brackets. Songs with
                  no known tempo never fit a filter that uses BPM.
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
          </FormScroll>
          <UndoBar />
          {guard.question}

          <BpmSheet
            start={bpm?.start ?? null}
            editing={bpm?.index != null}
            onClose={() => setBpm(null)}
            onRemove={() => {
              if (bpm?.index != null) removePart(bpm.index);
              setBpm(null);
            }}
            onDone={(t) => {
              if (bpm?.index != null) patch({ expr: replaceToken(expr, bpm.index, t) });
              else add(t);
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
                        patch({ expr: replaceToken(expr, tagAt, { k: 'tag', tag: t }) });
                        setTagAt(null);
                      }}
                    />
                  ))}
                </View>
                <Button
                  kind="secondary"
                  title="Remove"
                  onPress={() => {
                    removePart(tagAt);
                    setTagAt(null);
                  }}
                />
              </View>
            ) : null}
          </Sheet>
        </SafeAreaView>
      </KeyboardSpace>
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
  onRemove,
}: {
  entry: RulesetEntry;
  onChange: (patch: Partial<RulesetEntry>) => void;
  /** All tags taken out at once. */
  onRemove: (patch: Partial<RulesetEntry>) => void;
}) {
  const data = useData();
  const active = hasTagFilter(entry);
  const [opened, setOpen] = useState(active);
  const open = opened || active;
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
            if (active) onRemove({ tags: undefined, tagMode: undefined });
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
  onRemove,
}: {
  entry: RulesetEntry;
  onChange: (patch: Partial<RulesetEntry>) => void;
  /** The whole range taken out. */
  onRemove: (patch: Partial<RulesetEntry>) => void;
}) {
  const active = hasBpmRange(entry);
  const [opened, setOpen] = useState(active);
  const open = opened || active;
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
            if (active) onRemove({ bpmMin: null, bpmMax: null, onlyConfirmed: false });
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
