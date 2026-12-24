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

/** Parses the tokens, or returns an error message for the person. Empty: null (no filter). */
function parse(tokens: FilterToken[]): { node: Node | null; error: string | null } {
  if (tokens.length === 0) return { node: null, error: null };
  let i = 0;
  const fail = (error: string) => ({ node: null, error });
  const last = tokens[tokens.length - 1];
  const open = openBrackets(tokens);
  if (open < 0) return fail('A ) has no ( before it. Remove it.');
  if (last.k === 'and' || last.k === 'or' || last.k === 'not' || last.k === '(')
    return fail(
      `The filter ends with ${last.k === '(' ? '(' : last.k.toUpperCase()}. Add a tag or a BPM part to finish it.`,
    );
  if (open > 0)
    return fail(
      open === 1 ? 'A bracket is still open. Add ) to finish the filter.' : `${open} brackets are still open.`,
    );
  let error: string | null = null;
  const orExpr = (): Node | null => {
    let l = andExpr();
    while (l && tokens[i]?.k === 'or') {
      i++;
      const r = andExpr();
      if (!r) return null;
      l = { k: 'or', l, r };
    }
    return l;
  };
  const andExpr = (): Node | null => {
    let l = unary();
    while (l && tokens[i]?.k === 'and') {
      i++;
      const r = unary();
      if (!r) return null;
      l = { k: 'and', l, r };
    }
    return l;
  };
  const unary = (): Node | null => {
    const t = tokens[i];
    if (!t) {
      error = 'Something is missing at the end.';
      return null;
    }
    if (t.k === 'not') {
      i++;
      const x = unary();
      return x ? { k: 'not', x } : null;
    }
    if (t.k === 'tag' || t.k === 'bpm') {
      i++;
      return t;
    }
    if (t.k === '(') {
      i++;
      if (tokens[i]?.k === ')') {
        error = 'A pair of brackets is empty.';
        return null;
      }
      const x = orExpr();
      if (!x) return null;
      if (tokens[i]?.k !== ')') {
        error = 'A bracket is still open. Add ) to finish the filter.';
        return null;
      }
      i++;
      return x;
    }
    error = `${t.k === ')' ? ')' : t.k.toUpperCase()} needs a tag or a BPM part before it.`;
    return null;
  };
  const node = orExpr();
  if (!node) return fail(error ?? 'The filter is not finished.');
  if (i < tokens.length) {
    const t = tokens[i];
    return fail(
      isStart(t) ? 'Two parts follow each other: put AND or OR between them.' : 'The filter is not finished.',
    );
  }
  return { node, error: null };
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

/**
 * Adds a part at the end. AND is put in for you between two parts; AND or OR right after AND or OR
 * replaces it.
 */
export function addToken(tokens: FilterToken[], t: FilterToken): FilterToken[] {
  const last = tokens[tokens.length - 1];
  if (t.k === 'and' || t.k === 'or') {
    if (last?.k === 'and' || last?.k === 'or') return [...tokens.slice(0, -1), t];
    return isOperand(last) ? [...tokens, t] : tokens;
  }
  if (t.k === ')') return canClose(tokens) ? [...tokens, t] : tokens;
  return isOperand(last) ? [...tokens, { k: 'and' }, t] : [...tokens, t];
}

/** AND or OR can come next. */
export function canJoin(tokens: FilterToken[]): boolean {
  const last = tokens[tokens.length - 1];
  return isOperand(last) || last?.k === 'and' || last?.k === 'or';
}

/** ) can come next: a bracket is open and the part before is finished. */
export function canClose(tokens: FilterToken[]): boolean {
  return openBrackets(tokens) > 0 && isOperand(tokens[tokens.length - 1]) && tokens[tokens.length - 1].k !== '(';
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
  const t = tokens[i];
  if (!t) return tokens;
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
  let out = tokens.filter((_, j) => !drop.has(j));
  // Brackets left around nothing go too.
  for (let j = 0; j < out.length - 1; j++) {
    if (out[j].k === '(' && out[j + 1].k === ')') {
      out = [...out.slice(0, j), ...out.slice(j + 2)];
      j = Math.max(-1, j - 2);
    }
  }
  return out;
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
