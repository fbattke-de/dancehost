import { patternFor, sortedKeys } from '../engine/generator';
import type { Blend, BlendTarget, GeneratorSource, Ruleset, Structure } from '../engine/types';

/** What the helpers here need from the app's data. */
export interface RulesData {
  rulesets: Ruleset[];
  structures: Structure[];
  blends: Blend[];
}

/** A to Z by name, ignoring upper and lower case. */
export function byName<T extends { name: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
}

/** Play time as h:mm (2:00, 0:45). */
export function formatHm(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

export function targetName(d: RulesData, t: BlendTarget | GeneratorSource): string {
  if (t.kind === 'ruleset') return d.rulesets.find((r) => r.id === t.id)?.name ?? 'Deleted mix';
  if (t.kind === 'structure') return d.structures.find((s) => s.id === t.id)?.name ?? 'Deleted structure';
  return d.blends.find((b) => b.id === t.id)?.name ?? 'Deleted blend';
}

/** "Mix: X", "Structure: X", "Blend: X" or "No auto songs". */
export function sourceLabel(d: RulesData, s: GeneratorSource | null): string {
  if (!s) return 'No auto songs';
  const kind = s.kind === 'ruleset' ? 'Mix' : s.kind === 'structure' ? 'Structure' : 'Blend';
  return `${kind}: ${targetName(d, s)}`;
}

/** One line for a structure: "2× Medium · 1× Blues". */
export function structureSummary(d: RulesData, s: Structure): string {
  return s.steps.map((st) => `${st.count}× ${d.rulesets.find((r) => r.id === st.rulesetId)?.name ?? '?'}`).join(' · ');
}

/** One line for a blend, e.g. "Early until 2:00 → Late at 3:00". */
export function blendSummary(d: RulesData, b: Blend, scale = 1): string {
  const keys = sortedKeys(b);
  if (keys.length === 0) return 'No keyframes yet';
  const parts: string[] = [];
  let i = 0;
  while (i < keys.length) {
    let j = i;
    while (
      j + 1 < keys.length &&
      keys[j + 1].target.kind === keys[i].target.kind &&
      keys[j + 1].target.id === keys[i].target.id
    )
      j++;
    const name = targetName(d, keys[i].target);
    const at = formatHm(keys[i].atMs * scale);
    if (i === 0) parts.push(j > i ? `${name} until ${formatHm(keys[j].atMs * scale)}` : name);
    else parts.push(j > i ? `${name} at ${at} until ${formatHm(keys[j].atMs * scale)}` : `${name} at ${at}`);
    i = j + 1;
  }
  return parts.join(' → ');
}

/** The mixes a blend target uses, in pattern order (for colour strips). */
export function targetPattern(d: RulesData, t: BlendTarget): string[] {
  return patternFor(t, Object.fromEntries(d.structures.map((s) => [s.id, s])));
}

/** Where a mix or structure is used: e.g. ['structure "Early"', 'blend "Evening"']. */
export function whereUsed(d: RulesData, kind: 'ruleset' | 'structure' | 'blend', id: string): string[] {
  const out: string[] = [];
  if (kind === 'ruleset')
    for (const s of byName(d.structures))
      if (s.steps.some((st) => st.rulesetId === id)) out.push(`structure "${s.name}"`);
  if (kind !== 'blend')
    for (const b of byName(d.blends))
      if (b.keys.some((k) => k.target.kind === kind && k.target.id === id)) out.push(`blend "${b.name}"`);
  return out;
}

/** Text for a delete question: where the item is used and what happens there. */
export function usedNote(used: string[]): string {
  return used.length ? `\n\nIt is used in ${used.join(', ')}. Those steps and keyframes are removed too.` : '';
}
