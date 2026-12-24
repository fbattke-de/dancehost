import {
  entryTracks,
  filterText,
  hasFilter,
  playlistsNeeded,
  rulesetIdsOf,
  usesBpm,
  type GeneratorContext,
} from '../engine/generator';
import type { GeneratorSource, Track } from '../engine/types';
import { bpmOf, ensureBpm, isManualBpm } from '../lib/bpm';
import { describe } from '../lib/errors';
import type { DataValue } from './data';

type Progress = { done: number; total: number } | null;

/**
 * Everything needed to pick auto songs for a source: its mixes and structures, the songs of every
 * playlist they use (and the backup), and the tempos of songs in mixes with a BPM range.
 * warnings: playlists that could not be read or have no matching songs.
 */
export async function buildContext(
  d: DataValue,
  source: GeneratorSource | null,
  onLoadProgress: (p: Progress) => void,
  onBpmProgress: (p: Progress) => void,
): Promise<{ ctx: GeneratorContext; warnings: string[] }> {
  const rulesets = Object.fromEntries(d.rulesets.map((r) => [r.id, r]));
  const structures = Object.fromEntries(d.structures.map((s) => [s.id, s]));
  const blends = Object.fromEntries(d.blends.map((b) => [b.id, b]));
  const ids = playlistsNeeded(source, rulesets, structures, d.settings.backupPlaylistId, blends);
  const pools: Record<string, Track[]> = {};
  const warnings: string[] = [];
  let loaded = 0;
  onLoadProgress(ids.length > 0 ? { done: 0, total: ids.length } : null);
  await Promise.all(
    ids.map(async (id) => {
      try {
        pools[id] = await d.getPool(id);
        loaded++;
        onLoadProgress({ done: loaded, total: ids.length });
        if (pools[id].length === 0) warnings.push(`"${d.playlistName(id)}" has no songs Spotify lets this app read.`);
      } catch (e) {
        pools[id] = [];
        warnings.push(`Could not read "${d.playlistName(id)}": ${describe(e)}`);
      }
    }),
  );
  const ctx: GeneratorContext = {
    rulesets,
    structures,
    blends,
    pools,
    backupPlaylistId: d.settings.backupPlaylistId,
    rng: Math.random,
    bpmOf: (t) => bpmOf(t.id),
    bpmConfirmed: (t) => isManualBpm(t.id),
    tagsOf: (t) => d.tagsOf(t),
    artistSpacing: d.settings.artistSpacing,
  };
  // Mix entries whose filter uses BPM need the tempo of every song in those playlists (cached on the device).
  const entries = rulesetIdsOf(source, structures, blends).flatMap((rid) => rulesets[rid]?.entries ?? []);
  const filtered = entries.filter(usesBpm);
  const needBpm = [...new Set(filtered.map((e) => e.playlistId))].flatMap((id) => pools[id] ?? []);
  if (needBpm.length > 0) {
    await ensureBpm(needBpm, (done, total) => onBpmProgress(total > 0 && done < total ? { done, total } : null));
    onBpmProgress(null);
  }
  // Mix entries whose filter no song passes.
  for (const e of entries.filter(hasFilter)) {
    if (entryTracks(ctx, e).length === 0 && (pools[e.playlistId] ?? []).length > 0)
      warnings.push(
        `No song in "${d.playlistName(e.playlistId)}" fits its filter (${filterText(e)})${usesBpm(e) ? `; songs need a ${e.onlyConfirmed ? 'confirmed' : 'known'} tempo` : ''}.`,
      );
  }
  onLoadProgress(null);
  return { ctx, warnings };
}
