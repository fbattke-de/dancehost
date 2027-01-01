export interface Track {
  uri: string;
  id: string;
  name: string;
  artists: string[];
  durationMs: number;
  isrc?: string;
  album?: string;
  imageUrl?: string;
  /** When the song was added to the playlist it came from (ISO date), if known. */
  addedAt?: string;
}

export interface RulesetEntry {
  playlistId: string;
  playlistName: string;
  percent: number;
  /** Optional tempo filter: only songs whose known BPM lies in this range (inclusive) are used. */
  bpmMin?: number | null;
  bpmMax?: number | null;
  /** With a BPM range: only songs whose tempo you set, tapped or confirmed (not plain online ones). */
  onlyConfirmed?: boolean;
  /** Optional song tag filter: only songs with any / all / none of these tags. */
  tags?: string[];
  tagMode?: 'any' | 'all' | 'none';
  /** Which filter is used: the simple one (tags and BPM range above) or the expression. */
  filterMode?: 'simple' | 'expr';
  /** Expression filter: tags, BPM comparisons, AND, OR, NOT and brackets. */
  expr?: FilterToken[];
}

export type BpmOp = '<' | '>' | '<=' | '>=' | 'between';

/** One part of an expression filter. */
export type FilterToken =
  | { k: 'tag'; tag: string }
  | { k: 'bpm'; op: BpmOp; a: number; b?: number }
  | { k: 'and' }
  | { k: 'or' }
  | { k: 'not' }
  | { k: '(' }
  | { k: ')' };

export interface Ruleset {
  id: string;
  name: string;
  entries: RulesetEntry[];
}

export interface StructureStep {
  rulesetId: string;
  count: number;
}

/** A repeating pattern of rulesets, e.g. [{B,2},{A,1}] = "every 3rd song from A, the rest from B". */
export interface Structure {
  id: string;
  name: string;
  steps: StructureStep[];
}

/** What a blend keyframe uses: a structure or a single mix. */
export type BlendTarget = { kind: 'ruleset' | 'structure'; id: string };

/** At this play time, the blend uses this structure or mix. */
export interface BlendKey {
  atMs: number;
  target: BlendTarget;
}

/**
 * Changes from one structure (or mix) to the next over the party's play time. Before the first
 * keyframe the first one applies, after the last one the last one; in between, the share of the
 * next keyframe grows smoothly from 0 to 100%. Two keyframes with the same target hold it.
 */
export interface Blend {
  id: string;
  name: string;
  keys: BlendKey[];
}

export type GeneratorSource = { kind: 'ruleset' | 'structure' | 'blend'; id: string };

/** How an auto-generated song was found. */
export type PickSource = 'rules' | 'backup' | 'repeat';

export interface PartyItem {
  /** Unique id of this entry in the party (a song can appear more than once). */
  key: string;
  track: Track;
  /** True if the song was chosen by auto-generation. */
  auto: boolean;
  /** For auto items: the ruleset used for this slot. */
  rulesetId?: string;
  /** For auto items of a blend: the keyframe's structure or mix this slot came from. */
  via?: BlendTarget;
  /** For auto items: position in the structure pattern. */
  patternIndex?: number;
  source?: PickSource;
  /** For auto items: the playlist the song was picked from. */
  playlistId?: string;
  /** For auto items: which entry of the mix the song was picked by (a playlist can be in a mix twice). */
  entryIndex?: number;
  /** Milliseconds this entry has actually been listened to. */
  playedMs: number;
  /** A manual song placed among the auto songs ("spread"); keeps its place when auto songs change. */
  spread?: boolean;
  /** For auto items of a party that prefers recently added songs: added within its days when picked. */
  isNew?: boolean;
  /** For auto items: the song is from a party to avoid, used because the mix had no others left. */
  playedBefore?: boolean;
}

/** Prefer recently added songs: this share of the picks comes from songs added in the last `days` days. */
export interface RecentPreference {
  days: number;
  percent: number;
}

export interface PartyState {
  id: string;
  name: string;
  /** Last time this party was changed or played. */
  updatedAt?: number;
  createdAt: number;
  /**
   * Fixed part of the party: everything already played, the current song,
   * and manually curated upcoming songs. Auto songs move here once they start playing.
   */
  manual: PartyItem[];
  /** Auto-generated songs, always after the manual part. */
  auto: PartyItem[];
  currentKey: string | null;
  nextPatternIndex: number;
  /** Song keys auto-generation must not pick again in this party. */
  excludedSongKeys: string[];
  source: GeneratorSource | null;
  /** Link to the Spotify playlist this party was saved as, if any. */
  savedUrl?: string | null;
  /**
   * "End party" mode: how many more songs start after the current one before playback stops.
   * null/undefined means the party goes on normally.
   */
  endAfter?: number | null;
  /**
   * Plan-ahead mode: the party is planned, not played. Auto songs fill the list up to this
   * total play time (ms) instead of a number of songs, and saving keeps the whole list.
   */
  planMs?: number | null;
  /**
   * Plan with a blend: stretch the blend's keyframes over the plan's play time, so its last
   * keyframe falls at the plan's end. Off: keyframes are fixed play times. Unset counts as on.
   */
  blendFit?: boolean;
  /** Prefer recently added songs in this party. Missing or null: off. */
  recent?: RecentPreference | null;
  /**
   * Auto songs avoid the songs of these parties and plans (ids). Missing, null or empty: off. An id
   * whose party was deleted stays and counts for nothing, so bringing the party back is enough.
   */
  avoid?: string[] | null;
  /** What the overview's "Check" looks for. Missing in parties from before 0.91: see readChecks. */
  checks?: PlanChecks | null;
}

export type CheckId =
  'fast' | 'slow' | 'jump' | 'tempo' | 'tag' | 'artistOften' | 'artistClose' | 'leftovers' | 'twice';

/** The user's choices for the checks of one party or plan (see engine/overview). */
export interface PlanChecks {
  /** Checks switched off. */
  off: CheckId[];
  /** Faster (slower) than this counts as fast (slow). null: the suggestion, which follows the songs of the list. */
  fastBpm: number | null;
  slowBpm: number | null;
  /** More than this many fast (slow) songs in a row stand out. */
  fastRow: number;
  slowRow: number;
  /** A tempo change stands out when it is more than this share (%) of the plan's bpm span. */
  jumpShare: number;
  /** Tags that should come up at least this often. */
  tagGaps: { tag: string; minutes: number }[];
  /** More than this many songs by one artist stand out. */
  artistMax: number;
  /** Songs by one artist should be at least this far apart. null: the Artist spacing setting. */
  artistApart: number | null;
}

export const PLAYED_THRESHOLD_MS = 20_000;
