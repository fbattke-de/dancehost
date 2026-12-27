import type { BpmOp, FilterToken, RulesetEntry } from './types';

/**
 * Expression filters for mix entries: song tags and BPM comparisons combined with AND, OR, NOT and
 * brackets. NOT binds closest, then AND, then OR ("a OR b AND c" is "a OR (b AND c)").
 */

type Node =
  | { k: 'tag'; tag: string }
  | { k: 'bpm'; op: BpmOp; a: number; b?: number }
  | { k: 'not'; x: Node }
  | { k: 'and' | 'or'; l: Node; r: Node };

const isOperand = (t: FilterToken | undefined) => !!t && (t.k === 'tag' || t.k === 'bpm' || t.k === ')');
const isStart = (t: FilterToken) => t.k === 'tag' || t.k === 'bpm' || t.k === 'not' || t.k === '(';

/** What is wrong with a part that follows another one (undefined: it is the first), or null. */
function pairError(before: FilterToken | undefined, t: FilterToken): string | null {
  if (isStart(t)) return isOperand(before) ? 'Two parts follow each other: put AND or OR between them.' : null;
  if (isOperand(before)) return null;
  if (before?.k === '(' && t.k === ')') return 'A pair of brackets is empty.';
  return `${t.k.toUpperCase()} needs a tag or a BPM part before it.`;
}

/** Parses the tokens, or returns an error message for the person. Empty: null (no filter). */
function parse(tokens: FilterToken[]): { node: Node | null; error: string | null } {
  if (tokens.length === 0) return { node: null, error: null };
  const fail = (error: string) => ({ node: null, error });
  const last = tokens[tokens.length - 1];
  const open = openBrackets(tokens);
  if (open < 0) return fail('A ) has no ( before it. Add ( where the brackets start, or remove the ).');
  for (let j = 0; j < tokens.length; j++) {
    const error = pairError(tokens[j - 1], tokens[j]);
    if (error) return fail(error);
  }
  if (last.k === 'and' || last.k === 'or' || last.k === 'not' || last.k === '(')
    return fail(
      `The filter ends with ${last.k === '(' ? '(' : last.k.toUpperCase()}. Add a tag or a BPM part to finish it.`,
    );
  if (open > 0)
    return fail(
      open === 1 ? 'A bracket is still open. Add ) to finish the filter.' : `${open} brackets are still open.`,
    );
  // From here on every part has what it needs next to it.
  let i = 0;
  const orExpr = (): Node => {
    let l = andExpr();
    while (tokens[i]?.k === 'or') {
      i++;
      l = { k: 'or', l, r: andExpr() };
    }
    return l;
  };
  const andExpr = (): Node => {
    let l = unary();
    while (tokens[i]?.k === 'and') {
      i++;
      l = { k: 'and', l, r: unary() };
    }
    return l;
  };
  const unary = (): Node => {
    const t = tokens[i++];
    if (t.k === 'not') return { k: 'not', x: unary() };
    if (t.k !== '(') return t as Extract<FilterToken, { k: 'tag' | 'bpm' }>;
    const x = orExpr();
    i++; // its )
    return x;
  };
  return { node: orExpr(), error: null };
}

/** How many brackets are open at the end (negative: a ) too many somewhere). */
export function openBrackets(tokens: FilterToken[]): number {
  let n = 0;
  for (const t of tokens) {
    if (t.k === '(') n++;
    if (t.k === ')' && --n < 0) return -1;
  }
  return n;
}

/** Why the expression can't be used yet, or null if it is fine (or empty). */
export function exprError(tokens: FilterToken[] | undefined): string | null {
  return parse(tokens ?? []).error;
}

export function exprUsesBpm(tokens: FilterToken[] | undefined): boolean {
  return (tokens ?? []).some((t) => t.k === 'bpm');
}

/** True if a tempo passes a BPM part. Whole bpm values; "between" includes both ends. */
export function bpmPasses(t: { op: BpmOp; a: number; b?: number }, bpm: number): boolean {
  const v = Math.round(bpm);
  switch (t.op) {
    case '<':
      return v < t.a;
    case '>':
      return v > t.a;
    case '<=':
      return v <= t.a;
    case '>=':
      return v >= t.a;
    default:
      return v >= Math.min(t.a, t.b ?? t.a) && v <= Math.max(t.a, t.b ?? t.a);
  }
}

/**
 * True if a song passes the expression. A song with unknown tempo never passes an expression that
 * uses BPM. An empty or unfinished expression lets every song pass.
 */
export function matchesExpr(tokens: FilterToken[] | undefined, songTags: string[], bpm: number | null | undefined) {
  const { node } = parse(tokens ?? []);
  if (!node) return true;
  if (bpm == null && exprUsesBpm(tokens)) return false;
  const ev = (n: Node): boolean => {
    switch (n.k) {
      case 'tag':
        return songTags.includes(n.tag);
      case 'bpm':
        return bpmPasses(n, bpm!);
      case 'not':
        return !ev(n.x);
      case 'and':
        return ev(n.l) && ev(n.r);
      default:
        return ev(n.l) || ev(n.r);
    }
  };
  return ev(node);
}

export function bpmPartText(t: { op: BpmOp; a: number; b?: number }): string {
  return t.op === 'between' ? `BPM between ${t.a} and ${t.b ?? t.a}` : `BPM ${t.op} ${t.a}`;
}

export function tokenText(t: FilterToken): string {
  switch (t.k) {
    case 'tag':
      return t.tag;
    case 'bpm':
      return bpmPartText(t);
    case '(':
    case ')':
      return t.k;
    default:
      return t.k.toUpperCase();
  }
}

/** "(slow OR blues) AND NOT hard AND BPM < 120" */
export function exprText(tokens: FilterToken[] | undefined): string {
  return (tokens ?? []).map(tokenText).join(' ').replace(/\( /g, '(').replace(/ \)/g, ')');
}

/** An expression being edited, and where its cursor is: before the part with this index (0: at the start). */
export interface Edited {
  tokens: FilterToken[];
  cursor: number;
}

const isJoin = (t: FilterToken | undefined) => t?.k === 'and' || t?.k === 'or';
const splice = (tokens: FilterToken[], at: number, remove: number, ...add: FilterToken[]) => [
  ...tokens.slice(0, at),
  ...add,
  ...tokens.slice(at + remove),
];

/**
 * Adds a part at the cursor, which then stands behind it. AND is put in for you between two parts;
 * AND or OR next to an AND or OR replaces it. A bracket or NOT goes to the side of a neighbouring
 * AND or OR where it can stand: "a | OR b" and ( gives "a OR ( b".
 */
export function insertToken({ tokens, cursor }: Edited, t: FilterToken): Edited {
  let at = cursor;
  if (isJoin(t)) {
    if (isJoin(tokens[at - 1])) return { tokens: splice(tokens, at - 1, 1, t), cursor: at };
    if (isJoin(tokens[at])) return { tokens: splice(tokens, at, 1, t), cursor: at + 1 };
    return canJoin(tokens, at) ? { tokens: splice(tokens, at, 0, t), cursor: at + 1 } : { tokens, cursor };
  }
  if (t.k === ')') {
    if (!canClose(tokens, at)) return { tokens, cursor };
    if (isJoin(tokens[at - 1])) at--;
  } else if ((t.k === '(' || t.k === 'not') && isOperand(tokens[at - 1]) && isJoin(tokens[at])) at++;
  const add: FilterToken[] = t.k !== ')' && isOperand(tokens[at - 1]) ? [{ k: 'and' }, t] : [t];
  const behind = at + add.length;
  // Something that needs a joint follows directly.
  if (isOperand(t) && tokens[at] && isStart(tokens[at])) add.push({ k: 'and' });
  return { tokens: splice(tokens, at, 0, ...add), cursor: behind };
}

/** Adds a part at the end. */
export function addToken(tokens: FilterToken[], t: FilterToken): FilterToken[] {
  return insertToken({ tokens, cursor: tokens.length }, t).tokens;
}

/** Takes out just the part before the cursor (⌫), also if the expression is unfinished then. */
export function backspace({ tokens, cursor }: Edited): Edited {
  return cursor > 0 ? { tokens: splice(tokens, cursor - 1, 1), cursor: cursor - 1 } : { tokens, cursor };
}

/** AND or OR can go here. */
export function canJoin(tokens: FilterToken[], cursor = tokens.length): boolean {
  return isOperand(tokens[cursor - 1]) || isJoin(tokens[cursor - 1]) || isJoin(tokens[cursor]);
}

/** ) can go here: the part before it is finished. Its ( may still be missing. */
export function canClose(tokens: FilterToken[], cursor = tokens.length): boolean {
  return isOperand(tokens[isJoin(tokens[cursor - 1]) && cursor < tokens.length ? cursor - 2 : cursor - 1]);
}

/** The index of the bracket that matches the bracket at i, or -1. */
function matchingBracket(tokens: FilterToken[], i: number): number {
  const dir = tokens[i].k === '(' ? 1 : -1;
  let depth = 0;
  for (let j = i; j >= 0 && j < tokens.length; j += dir) {
    if (tokens[j].k === '(') depth += dir;
    if (tokens[j].k === ')') depth -= dir;
    if (depth === 0) return j;
  }
  return -1;
}

/**
 * Removes the part at i, keeping the rest tidy: a tag or BPM part goes with the NOT before it and
 * the AND or OR that joined it; a bracket goes with its partner.
 */
export function removeToken(tokens: FilterToken[], i: number): FilterToken[] {
  return removeAt({ tokens, cursor: 0 }, i).tokens;
}

/** removeToken in the editor: the cursor stays between the parts it was between. */
export function removeAt({ tokens, cursor }: Edited, i: number): Edited {
  const t = tokens[i];
  if (!t) return { tokens, cursor };
  const drop = new Set<number>([i]);
  if (t.k === '(' || t.k === ')') {
    const j = matchingBracket(tokens, i);
    if (j >= 0) drop.add(j);
  } else if (t.k === 'tag' || t.k === 'bpm') {
    let s = i;
    while (tokens[s - 1]?.k === 'not') drop.add(--s);
    const before = tokens[s - 1];
    const after = tokens[i + 1];
    if (before && (before.k === 'and' || before.k === 'or')) drop.add(s - 1);
    else if (after && (after.k === 'and' || after.k === 'or')) drop.add(i + 1);
  }
  const left = tokens.map((_, j) => j).filter((j) => !drop.has(j));
  // Brackets left around nothing go too.
  for (let j = 0; j < left.length - 1; j++) {
    if (tokens[left[j]].k === '(' && tokens[left[j + 1]].k === ')') {
      left.splice(j, 2);
      j = Math.max(-1, j - 2);
    }
  }
  return { tokens: left.map((j) => tokens[j]), cursor: left.filter((j) => j < cursor).length };
}

/** Changes the part at i (AND ⇄ OR, another tag, another BPM part). */
export function replaceToken(tokens: FilterToken[], i: number, t: FilterToken): FilterToken[] {
  return tokens.map((x, j) => (j === i ? t : x));
}

/** Renames a tag in an expression (null: removes it). */
export function renameTagInExpr(tokens: FilterToken[], from: string, to: string | null): FilterToken[] {
  let out = tokens;
  for (let i = out.length - 1; i >= 0; i--) {
    const t = out[i];
    if (!t || t.k !== 'tag' || t.tag !== from) continue;
    out = to ? replaceToken(out, i, { k: 'tag', tag: to }) : removeToken(out, i);
  }
  return out;
}

/** The simple filter (tags and BPM range) written as an expression, to start from. */
export function simpleToExpr(e: Pick<RulesetEntry, 'tags' | 'tagMode' | 'bpmMin' | 'bpmMax'>): FilterToken[] {
  const out: FilterToken[] = [];
  const tags = e.tags ?? [];
  const mode = e.tagMode ?? 'any';
  const hasBpm = e.bpmMin != null || e.bpmMax != null;
  if (tags.length > 0) {
    if (mode === 'any' && tags.length > 1 && hasBpm) out.push({ k: '(' });
    tags.forEach((tag, i) => {
      if (i > 0) out.push({ k: mode === 'any' ? 'or' : 'and' });
      if (mode === 'none') out.push({ k: 'not' });
      out.push({ k: 'tag', tag });
    });
    if (mode === 'any' && tags.length > 1 && hasBpm) out.push({ k: ')' });
  }
  if (hasBpm) {
    if (out.length) out.push({ k: 'and' });
    if (e.bpmMin != null && e.bpmMax != null) out.push({ k: 'bpm', op: 'between', a: e.bpmMin, b: e.bpmMax });
    else if (e.bpmMin != null) out.push({ k: 'bpm', op: '>=', a: e.bpmMin });
    else out.push({ k: 'bpm', op: '<=', a: e.bpmMax! });
  }
  return out;
}

/** Two versions of a filter with nothing in one that the other lacks. Only looking at the other kind is no change. */
export function sameFilter(a: RulesetEntry, b: RulesetEntry): boolean {
  const text = (e: RulesetEntry) => {
    // An expression that says the same as the simple filter adds nothing.
    const own = !e.expr?.length || JSON.stringify(e.expr) === JSON.stringify(simpleToExpr(e));
    return JSON.stringify([
      [...(e.tags ?? [])].sort(),
      e.tags?.length ? (e.tagMode ?? 'any') : null,
      e.bpmMin ?? null,
      e.bpmMax ?? null,
      !!e.onlyConfirmed,
      own ? null : [e.filterMode ?? 'simple', e.expr],
    ]);
  };
  return text(a) === text(b);
}
