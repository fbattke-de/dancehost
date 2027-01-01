import { MIN_TEMPOS, type Finding, type Gap, type TempoQuarters } from '../engine/overview';
import type { CheckId, PlanChecks } from '../engine/types';
import { formatHm } from './rules';

const songs = (n: number) => `${n} song${n === 1 ? '' : 's'}`;

/** "22 min, 0:27 to 0:48" */
export function gapText(g: Pick<Gap, 'fromMs' | 'toMs'>): string {
  return `${minutesOf(g.toMs - g.fromMs)}, ${formatHm(g.fromMs)} to ${formatHm(g.toMs)}`;
}

export function minutesOf(ms: number): string {
  return `${Math.round(ms / 60_000)} min`;
}

/** What a finding says: a title and a short explanation. titleOf: a song's title by its key. */
export function findingText(
  f: Finding,
  songOf: (key: string) => { title: string; startMs: number } | undefined,
): { title: string; text: string } {
  const when = `${formatHm(f.fromMs)} to ${formatHm(f.toMs)}`;
  const title = (i: number) => songOf(f.keys[i])?.title ?? '';
  const times = () => {
    const at = f.keys.map((k) => formatHm(songOf(k)?.startMs ?? 0));
    return at.length > 5 ? `${at.slice(0, 5).join(', ')} and ${at.length - 5} more` : at.join(', ');
  };
  switch (f.id) {
    case 'fast':
      return { title: `${f.keys.length} fast songs in a row`, text: `${when}, all above ${f.limit} bpm.` };
    case 'slow':
      return { title: `${f.keys.length} slow songs in a row`, text: `${when}, all below ${f.limit} bpm.` };
    case 'jump':
      return {
        title: `Big tempo change: ${f.from} to ${f.to} bpm`,
        text: `At ${formatHm(songOf(f.keys[1])?.startMs ?? f.fromMs)}, from “${title(0)}” to “${title(1)}”.`,
      };
    case 'tempo': {
      const parts = [
        f.missing ? `${f.missing} without a tempo` : '',
        f.unconfirmed ? `${f.unconfirmed} with a tempo you haven’t confirmed` : '',
      ].filter(Boolean);
      return { title: `Tempo missing or not confirmed: ${songs(f.keys.length)}`, text: `${parts.join(', ')}.` };
    }
    case 'tag':
      return { title: `Long time without “${f.tag}”`, text: `${gapText(f)}. Your limit is ${f.minutes} min.` };
    case 'artistOften':
      return { title: `${f.artist}: ${songs(f.keys.length)}`, text: `At ${times()}. Your limit is ${f.limit}.` };
    case 'artistClose':
      return {
        title: `${f.artist}: songs close together`,
        text: `At ${times()}. They should be at least ${f.apart} songs apart.`,
      };
    case 'leftovers':
      return f.kind === 'backup'
        ? {
            title: `${songs(f.keys.length)} from the backup playlist`,
            text: 'The mixes had no other songs left for these spots.',
          }
        : f.kind === 'repeat'
          ? {
              title: `${f.keys.length} repeated song${f.keys.length === 1 ? '' : 's'}`,
              text: 'The mixes and the backup playlist were used up.',
            }
          : {
              title: `${songs(f.keys.length)} played before`,
              text: 'From parties this one avoids, because no others were left.',
            };
    case 'twice':
      return {
        title: `“${title(0)}” ${f.keys.length === 2 ? 'twice' : `${f.keys.length} times`}`,
        text: `At ${times()}${f.otherVersion ? ', in different versions' : ''}.`,
      };
  }
}

export const CHECK_NAMES: Record<CheckId, string> = {
  fast: 'Fast songs in a row',
  slow: 'Slow songs in a row',
  jump: 'Big tempo change',
  tempo: 'Tempo missing or not confirmed',
  tag: 'Long time without a tag',
  artistOften: 'Same artist too often',
  artistClose: 'Same artist too close',
  leftovers: 'Backup, repeated or played before',
  twice: 'Same song twice',
};

/** One line under a check's name in "What to check": what it reports with the limits now. */
export function checkDetail(
  id: CheckId,
  c: PlanChecks,
  now: { fast: number | null; slow: number | null; artistSpacing: number },
): string {
  const inARow = (most: number, side: string, bpm: number | null) =>
    bpm === null ? 'No limit yet: too few songs with a known tempo' : `More than ${most} ${side} ${bpm} bpm`;
  switch (id) {
    case 'fast':
      return inARow(c.fastRow, 'above', now.fast);
    case 'slow':
      return inARow(c.slowRow, 'below', now.slow);
    case 'jump':
      return `More than ${c.jumpShare}% of the plan’s bpm span, and at least 30 bpm`;
    case 'tempo':
      return 'One entry for all these songs';
    case 'tag':
      return c.tagGaps.length
        ? c.tagGaps.map((g) => `${g.tag}: ${g.minutes} min`).join(' · ')
        : 'No tag chosen yet, so nothing is reported';
    case 'artistOften':
      return `More than ${songs(c.artistMax)}`;
    case 'artistClose': {
      const apart = c.artistApart ?? now.artistSpacing;
      const from = c.artistApart === null ? ' (Artist spacing in Settings)' : '';
      return apart > 1 ? `Less than ${apart} songs apart${from}` : `Off${from}`;
    }
    case 'leftovers':
      return 'Songs used because the mixes ran out';
    case 'twice':
      return 'Also as another version';
  }
}

/** "A quarter of the 24 songs with a known tempo in this plan are faster than 185 bpm." */
export function quarterText(
  id: 'fast' | 'slow',
  limit: number,
  beyond: number,
  q: TempoQuarters,
  where: string,
): string {
  const share = q.count ? beyond / q.count : 0;
  const word = id === 'fast' ? 'faster' : 'slower';
  const all = `${songs(q.count)} with a known tempo in ${where}`;
  if (q.count >= MIN_TEMPOS && share >= 0.2 && share <= 0.3)
    return `A quarter of the ${all} are ${word} than ${limit} bpm.`;
  return `${beyond} of the ${all} ${beyond === 1 ? 'is' : 'are'} ${word} than ${limit} bpm.`;
}
