/**
 * Taking back one change to stored data without touching anything changed since. Each function gets
 * the value now, and what it was before and right after the change.
 */

/** A list of items with ids: what the change altered, removed or added goes back, unless it was edited since. */
export function restoreItems<T extends { id: string }>(now: T[], before: T[], after: T[]): T[] {
  const was = new Map(before.map((x) => [x.id, x]));
  const became = new Map(after.map((x) => [x.id, x]));
  const out = now.flatMap((x) => {
    if (became.get(x.id) !== x) return [x]; // edited or created since
    const old = was.get(x.id);
    return old ? [old] : [];
  });
  before.forEach((b, i) => {
    if (became.has(b.id) || out.some((x) => x.id === b.id)) return;
    insertAfterNeighbour(out, b, before.slice(0, i), (x, y) => x.id === y.id);
  });
  return out;
}

/** A list of different words, such as the tag list. */
export function restoreWords(now: string[], before: string[], after: string[]): string[] {
  if (now === after) return before;
  const out = now.filter((w) => before.includes(w) || !after.includes(w));
  before.forEach((w, i) => {
    if (after.includes(w) || out.includes(w)) return;
    insertAfterNeighbour(out, w, before.slice(0, i), (x, y) => x === y);
  });
  return out;
}

/** Puts x back behind the closest item that stood before it, or first. */
function insertAfterNeighbour<T>(out: T[], x: T, earlier: T[], same: (a: T, b: T) => boolean) {
  for (let j = earlier.length - 1; j >= 0; j--) {
    const at = out.findIndex((y) => same(y, earlier[j]));
    if (at >= 0) return void out.splice(at + 1, 0, x);
  }
  out.unshift(x);
}

/** An object by key: keys changed since stay as they are now, or are merged. */
export function restoreKeys<V>(
  now: Record<string, V>,
  before: Record<string, V>,
  after: Record<string, V>,
  merge?: (now: V | undefined, before: V | undefined, after: V | undefined) => V | undefined,
): Record<string, V> {
  const out = { ...now };
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[k] === after[k]) continue;
    const v = now[k] === after[k] ? before[k] : merge ? merge(now[k], before[k], after[k]) : now[k];
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** The tags of songs: a song tagged again since keeps its new tags as well. */
export function restoreSongTags(
  now: Record<string, string[]>,
  before: Record<string, string[]>,
  after: Record<string, string[]>,
): Record<string, string[]> {
  return restoreKeys(now, before, after, (n = [], b = [], a = []) => {
    const tags = restoreWords(n, b, a);
    return tags.length ? tags : undefined;
  });
}
