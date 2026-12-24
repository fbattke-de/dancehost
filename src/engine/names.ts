/**
 * A name for a copy: "Name (2)", or the next free number. A copy of a copy counts on from the
 * original name ("Name (2)" → "Name (3)"). Works in any language, unlike "(copy)".
 */
export function numberedName(name: string, taken: Iterable<string>): string {
  const root = name.trim().replace(/\s*\(\d+\)$/, '') || name.trim();
  const used = new Set([...taken].map((n) => n.trim().toLowerCase()));
  let n = 2;
  while (used.has(`${root} (${n})`.toLowerCase())) n++;
  return `${root} (${n})`;
}
