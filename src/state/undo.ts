import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

/** How long the undo bar stays after a change to a party's song list. */
export const UNDO_MS = 5_000;
/** The same for everything else: often another screen opens first. */
export const UNDO_LONG_MS = 8_000;

/** The last change, offered for undo for a few seconds. There is one for the whole app. */
export interface UndoInfo {
  id: number;
  label: string;
}

type Undo = () => void | Promise<unknown>;
interface Entry extends UndoInfo {
  /** Changes with the same group undo together (repeated ↑/↓ taps on one song, songs added at once). */
  group: string | null;
  count: number;
  undo: Undo;
}

let entry: Entry | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const set = (next: Entry | null) => {
  if (timer) clearTimeout(timer);
  timer = null;
  entry = next;
  for (const l of listeners) l();
};

/**
 * Shows "label · UNDO" on the screen the user is on. undo puts things back; it should leave alone
 * what was changed since. A change in the same group as the last one keeps the older undo; plural is
 * then the label, with # for the number. Returns an id for dismissUndo.
 */
export function offerUndo(
  label: string,
  undo: Undo,
  { group = null, plural, ms = UNDO_LONG_MS }: { group?: string | null; plural?: string; ms?: number } = {},
): number {
  const same = group && entry?.group === group ? entry : null;
  const count = same ? same.count + 1 : 1;
  const id = ++seq;
  set({
    id,
    group,
    count,
    label: same ? (plural ? plural.replace('#', String(count)) : same.label) : label,
    undo: same ? same.undo : undo,
  });
  timer = setTimeout(() => set(null), ms);
  return id;
}

/** Closes the bar; with an id, only if it still shows that change. */
export function dismissUndo(id?: number | null): void {
  if (entry && (id === undefined || entry.id === id)) set(null);
}

/** Takes the change back that the bar shows. Fails if that can't be done. */
export async function runUndo(): Promise<void> {
  const e = entry;
  set(null);
  await e?.undo();
}

export function useUndoInfo(): UndoInfo | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => entry,
    () => null,
  );
}

/** What is being edited on a screen, not saved yet, with undo for parts taken out of it. */
export function useDraft<T extends { name: string }>(initial: () => T) {
  const [draft, setDraft] = useState(initial);
  const [start] = useState(draft);
  const offered = useRef<number | null>(null);
  // Saved, deleted or left: the draft is gone.
  useEffect(() => () => dismissUndo(offered.current), []);
  /** Any other change makes the state before the last one out of date, except typing the name. */
  const change = useCallback((next: T | ((d: T) => T)) => {
    dismissUndo(offered.current);
    setDraft(next);
  }, []);
  const changeWithUndo = (label: string, next: T) => {
    const before = draft;
    setDraft(next);
    offered.current = offerUndo(label, () => setDraft((now) => ({ ...before, name: now.name })));
  };
  const rename = (name: string) => setDraft((d) => ({ ...d, name }));
  /** Different from how it was opened. Taking a change back, or a space after the name, doesn't count. */
  const text = (d: T) => JSON.stringify({ ...d, name: d.name.trim() });
  const changed = draft !== start && text(draft) !== text(start);
  return { draft, changed, change, changeWithUndo, rename };
}
