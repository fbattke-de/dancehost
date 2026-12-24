import { useCallback, useEffect, useRef, useState } from 'react';

/** How long the undo bar stays after a change to the song list. */
export const UNDO_MS = 5_000;

/** The last song list change, offered for undo for a few seconds. */
export interface UndoInfo {
  id: number;
  label: string;
}

interface Entry<T> {
  id: number;
  label: string;
  /** Changes with the same group undo together (repeated ↑/↓ taps on one song, songs added at once). */
  group: string | null;
  count: number;
  /** What to go back to. */
  before: T;
}

/**
 * The undo bar: keeps what things looked like before the last change, for UNDO_MS.
 * What "before" holds and how it is put back is up to the caller.
 */
export function useUndoBar<T>() {
  const [info, setInfo] = useState<UndoInfo | null>(null);
  const entry = useRef<Entry<T> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);

  const dismiss = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    entry.current = null;
    setInfo(null);
  }, []);
  useEffect(() => dismiss, [dismiss]);

  /**
   * Call right before a change. snapshot is taken only when the change starts a new undo step;
   * a change in the same group as the last one keeps the older snapshot. plural: label for
   * several changes of a group, with # for the number.
   */
  const remember = useCallback(
    (
      label: string,
      snapshot: () => T,
      sameTarget: (before: T) => boolean,
      group: string | null = null,
      plural?: string,
    ) => {
      const prev = entry.current;
      const id = ++seq.current;
      entry.current =
        group && prev?.group === group && sameTarget(prev.before)
          ? {
              ...prev,
              id,
              count: prev.count + 1,
              label: plural ? plural.replace('#', String(prev.count + 1)) : prev.label,
            }
          : { id, label, group, count: 1, before: snapshot() };
      setInfo({ id, label: entry.current.label });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(dismiss, UNDO_MS);
    },
    [dismiss],
  );

  /** Takes the snapshot to go back to (and closes the bar), or null. */
  const take = useCallback((): T | null => {
    const e = entry.current;
    dismiss();
    return e ? e.before : null;
  }, [dismiss]);

  return { info, remember, take, dismiss, active: () => entry.current !== null };
}
