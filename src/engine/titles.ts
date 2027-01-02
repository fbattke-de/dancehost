import { isReleaseNote, normalizeTitle } from './songKey';

/**
 * Compares song titles loosely, to find the same song under a slightly different title. Only for
 * showing songs to the user: what is stored by title uses normalizeTitle.
 */

/** Different spellings of one word. */
const SAME_WORD: Record<string, string> = {
  n: 'and',
  pt: 'part',
  vol: 'volume',
  alt: 'alternate',
  alternative: 'alternate',
  ...Object.fromEntries(
    'one two three four five six seven eight nine ten eleven twelve'.split(' ').map((w, i) => [w, String(i + 1)]),
  ),
  ...Object.fromEntries(
    'ii iii iv vi vii viii ix xi xii'.split(' ').map((w, i) => [w, String([2, 3, 4, 6, 7, 8, 9, 11, 12][i])]),
  ),
};
/** "Part I", "Vol. V": a number only behind such a word. */
const COUNTED = new Set(['part', 'volume', 'take', 'no', 'number', 'act']);
const ONE_LETTER: Record<string, string> = { i: '1', v: '5', x: '10' };

/** Words for another recording that stay one even next to "Remastered". */
const RECORDING =
  'live take alternate instrumental demo acoustic unplugged rehearsal reprise remix karaoke medley vivo'.split(' ');
/** Titles that differ in one of these words name another recording or another part. */
const MARKS = new Set([
  ...RECORDING,
  ...'part volume version mix edit extended short long intro outro interlude overture finale'.split(' '),
  ...'session outtake slow fast vocal acapella solo piano first second third dub cover'.split(' '),
]);

export interface Title {
  /** All words, or only those outside brackets, without spaces and small spelling differences. */
  full: string;
  main: string;
  /** Numbers and words such as "live": titles with different ones are never the same. */
  marks: string;
}

function words(title: string): string[] {
  const list = normalizeTitle(title)
    .split(' ')
    .filter(Boolean)
    .map((w) => SAME_WORD[w] ?? w);
  return list.map((w, i) => {
    if (COUNTED.has(list[i - 1]) && ONE_LETTER[w]) return ONE_LETTER[w];
    return w.length >= 5 && w.endsWith('ing') ? w.slice(0, -1) : w;
  });
}

const cache = new Map<string, Title>();

export function readTitle(name: string): Title {
  const have = cache.get(name);
  if (have) return have;
  const text = name
    .toLowerCase()
    .replace(/['’‘`´ʼ]/g, '')
    .replace(/\s*[&+]\s*/g, ' and ');
  const all = words(text);
  const outside = words(text.replace(/[([]([^)\]]*)[)\]]/g, (m, inner: string) => (isReleaseNote(inner) ? m : ' ')));
  const marks = new Set(all.filter((w) => /\d/.test(w) || MARKS.has(w)));
  const raw = text.split(/[^a-z]+/).map((w) => SAME_WORD[w] ?? w);
  for (const w of RECORDING) if (raw.includes(w)) marks.add(w);
  const full = all.join('');
  const title = { full, main: outside.join('') || full, marks: [...marks].sort().join(' ') };
  cache.set(name, title);
  return title;
}

/** Which letters a text has, as bits. */
function letterBits(s: string): number {
  let bits = 0;
  for (let i = 0; i < s.length; i++) bits |= 1 << (s.charCodeAt(i) & 31);
  return bits;
}

/** At most max letters added, missing, different or swapped. */
export function withinEdits(a: string, b: string, max: number): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > max) return false;
  // Each edit changes two bits at most. This sorts out nearly all titles quickly.
  let bits = letterBits(a) ^ letterBits(b);
  for (let n = 0; bits; bits &= bits - 1) if (++n > 2 * max) return false;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let n = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, before[j - 2] + 1);
      row.push(n);
      if (n < best) best = n;
    }
    if (best > max) return false;
    before = last;
    last = row;
  }
  return last[b.length] <= max;
}

/** The same as withinEdits with 1, but quick, for many comparisons. */
function oneEdit(a: string, b: string): boolean {
  if (a.length > b.length) return oneEdit(b, a);
  if (b.length - a.length > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let end = 0;
  while (end < a.length - i && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const rest = a.length - i - end;
  if (rest <= 1 && b.length - i - end <= 1) return true;
  return rest === 2 && a.length === b.length && a[i] === b[i + 1] && a[i + 1] === b[i];
}

/** Short titles have to be equal: "Blue" and "Blues" are two songs. */
function close(a: string, b: string): boolean {
  const length = Math.min(a.length, b.length);
  return withinEdits(a, b, length >= 14 ? 2 : length >= 8 ? 1 : 0);
}

/** For two songs by one artist: a typo, another spelling, or a subtitle in brackets that one of them lacks. */
export function nearlySameTitle(a: Title, b: Title): boolean {
  if (!a.full || !b.full || a.marks !== b.marks) return false;
  return close(a.full, b.full) || ((a.main === a.full || b.main === b.full) && close(a.main, b.main));
}

/** From this length on, titles by different artists may differ by one letter. */
const TYPO_LENGTH = 10;

/**
 * Puts items with the same title together, whoever plays it: subtitles in brackets don't count, and
 * long titles may have a typo. Returns the groups with two items or more.
 */
export function groupByTitle<T>(items: { item: T; names: string[] }[]): T[][] {
  const parent = new Map<string, string>();
  const root = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    while (parent.get(k) !== r) {
      const next = parent.get(k)!;
      parent.set(k, r);
      k = next;
    }
    return r;
  };
  const join = (a: string, b: string) => parent.set(root(a), root(b));
  /** One letter apart, the first or the last half is the same: only such titles are compared. */
  const halves = new Map<string, { text: string; key: string }[]>();
  const add = (text: string, marks: string) => {
    const key = `${marks}|${text}`;
    if (parent.has(key)) return key;
    parent.set(key, key);
    if (text.length < TYPO_LENGTH) return key;
    const n = text.length;
    // The other title may be one letter shorter: the halves of both lengths.
    for (const h of new Set([n >> 1, (n - 1) >> 1]))
      for (const half of [`${h}${marks}<${text.slice(0, h)}`, `${h}${marks}>${text[0]}${text.slice(-h)}`]) {
        const list = halves.get(half);
        if (!list) halves.set(half, [{ text, key }]);
        else {
          for (const other of list) if (oneEdit(text, other.text)) join(key, other.key);
          list.push({ text, key });
        }
      }
    return key;
  };
  const keyOf = items.map(({ names }) => {
    const keys = names.flatMap((name) => {
      const { full, main, marks } = readTitle(name);
      return full ? [add(main, marks), add(full, marks)] : [];
    });
    for (const k of keys) join(keys[0], k);
    return keys[0];
  });
  const groups = new Map<string, T[]>();
  items.forEach(({ item }, i) => {
    if (keyOf[i] === undefined) return;
    const r = root(keyOf[i]);
    const list = groups.get(r);
    if (list) list.push(item);
    else groups.set(r, [item]);
  });
  return [...groups.values()].filter((g) => g.length > 1);
}
