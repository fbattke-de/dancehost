import type { CheckId, PlanChecks } from './types';

/** The checks of the overview, in the order they are listed. */
export const CHECK_IDS: readonly CheckId[] = [
  'fast',
  'slow',
  'jump',
  'tempo',
  'tag',
  'artistOften',
  'artistClose',
  'leftovers',
  'twice',
];

export const DEFAULT_CHECKS: PlanChecks = {
  off: [],
  fastBpm: null,
  slowBpm: null,
  fastRow: 3,
  slowRow: 3,
  jumpShare: 50,
  tagGaps: [],
  artistMax: 3,
  artistApart: null,
};

/** The lowest and highest value of each limit. */
export const CHECK_LIMITS = {
  bpm: [20, 400],
  row: [1, 50],
  jumpShare: [10, 100],
  minutes: [5, 600],
  artistMax: [1, 50],
  artistApart: [1, 20],
} as const;

/** Choices as stored or read from a file, with what is missing or damaged filled in. */
export function readChecks(stored: unknown): PlanChecks {
  const v = (stored && typeof stored === 'object' ? stored : {}) as Partial<Record<keyof PlanChecks, unknown>>;
  const within = <T>(x: unknown, [min, max]: readonly [number, number], otherwise: T) =>
    typeof x === 'number' && Number.isFinite(x) ? Math.round(Math.min(max, Math.max(min, x))) : otherwise;
  const d = DEFAULT_CHECKS;
  const L = CHECK_LIMITS;
  const tags = new Map<string, number>();
  for (const g of Array.isArray(v.tagGaps) ? v.tagGaps : [])
    if (g && typeof g.tag === 'string' && g.tag) tags.set(g.tag, within(g.minutes, L.minutes, 30));
  return {
    off: Array.isArray(v.off) ? CHECK_IDS.filter((id) => (v.off as unknown[]).includes(id)) : [],
    fastBpm: within(v.fastBpm, L.bpm, null),
    slowBpm: within(v.slowBpm, L.bpm, null),
    fastRow: within(v.fastRow, L.row, d.fastRow),
    slowRow: within(v.slowRow, L.row, d.slowRow),
    jumpShare: within(v.jumpShare, L.jumpShare, d.jumpShare),
    tagGaps: [...tags].map(([tag, minutes]) => ({ tag, minutes })),
    artistMax: within(v.artistMax, L.artistMax, d.artistMax),
    artistApart: within(v.artistApart, L.artistApart, null),
  };
}

/** For a new plan: the last choices, but the two bpm limits are worked out again from its songs. */
export function newChecks(last: unknown): PlanChecks {
  return { ...readChecks(last), fastBpm: null, slowBpm: null };
}
