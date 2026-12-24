import { songKeys } from './songKey';
import type { RulesetEntry, Track } from './types';

/**
 * Song tags, stored by song identity: a song's tags are kept under each of its identity keys
 * (ISRC, title + artist), so the same song under another Spotify link has the same tags.
 */
export type SongTags = Record<string, string[]>;

export type TagMode = 'any' | 'all' | 'none';

/** The tags of a song (from all of its identity keys), in the order of the tag list. */
export function tagsOf(map: SongTags, track: Track, order?: string[]): string[] {
  const found = new Set<string>();
  for (const k of songKeys(track)) for (const t of map[k] ?? []) found.add(t);
  const list = [...found];
  if (!order) return list;
  const pos = (t: string) => {
    const i = order.indexOf(t);
    return i < 0 ? order.length : i;
  };
  return list.sort((a, b) => pos(a) - pos(b) || a.localeCompare(b));
}

/** Adds (on) or removes a tag on songs. */
export function withTag(map: SongTags, tracks: Track[], tag: string, on: boolean): SongTags {
  const out = { ...map };
  for (const track of tracks) {
    for (const k of songKeys(track)) {
      const cur = out[k] ?? [];
      const next = on ? (cur.includes(tag) ? cur : [...cur, tag]) : cur.filter((t) => t !== tag);
      if (next.length) out[k] = next;
      else delete out[k];
    }
  }
  return out;
}

/** Renames a tag on all songs (null: removes it from all songs). */
export function renameTag(map: SongTags, from: string, to: string | null): SongTags {
  const out: SongTags = {};
  for (const [k, list] of Object.entries(map)) {
    const next = [...new Set(list.flatMap((t) => (t !== from ? [t] : to ? [to] : [])))];
    if (next.length) out[k] = next;
  }
  return out;
}

export function hasTagFilter(e: Pick<RulesetEntry, 'tags'>): boolean {
  return !!e.tags && e.tags.length > 0;
}

/** True if the song's tags pass the entry's tag filter. Untagged songs pass "has none of". */
export function matchesTags(e: Pick<RulesetEntry, 'tags' | 'tagMode'>, songTags: string[]): boolean {
  if (!hasTagFilter(e)) return true;
  const want = e.tags!;
  switch (e.tagMode ?? 'any') {
    case 'all':
      return want.every((t) => songTags.includes(t));
    case 'none':
      return !want.some((t) => songTags.includes(t));
    default:
      return want.some((t) => songTags.includes(t));
  }
}

/** Short description: "tagged medium or easy", "tagged fast and hard", "not tagged blues". */
export function tagFilterText(e: Pick<RulesetEntry, 'tags' | 'tagMode'>, short = false): string {
  if (!hasTagFilter(e)) return '';
  const t = e.tags!;
  const list = (word: string) => (t.length === 1 ? t[0] : `${t.slice(0, -1).join(', ')} ${word} ${t[t.length - 1]}`);
  // short (party list): "beginner", "not blues" instead of "tagged beginner", "not tagged blues".
  const tagged = short ? '' : 'tagged ';
  switch (e.tagMode ?? 'any') {
    case 'all':
      return `${tagged}${list('and')}`;
    case 'none':
      return `not ${tagged}${list('or')}`;
    default:
      return `${tagged}${list('or')}`;
  }
}
