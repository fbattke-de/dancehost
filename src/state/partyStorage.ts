import type { PartyState } from '../engine/types';
import { getJSON, KEYS, readJSON, removeKey, setJSON } from '../lib/storage';

/**
 * Parties on the device. Each party has its own storage entry, so a change writes only that
 * party, and no entry grows with the number of parties (Android limits the size of one entry).
 * The index lists the ids, newest first.
 */
const INDEX = 'spotifyparty.partyIds.v2';
const partyKey = (id: string) => `spotifyparty.party.v2.${id}`;

export interface LoadedParties {
  parties: PartyState[];
  /** The party shown, and the one that plays, when the app was closed. */
  activeId: string | null;
  liveId: string | null;
  /** Saves changes from here on. */
  saver: PartySaver;
}

export async function loadParties(): Promise<LoadedParties> {
  const activeId = await getJSON<string | null>(KEYS.activeParty, null);
  const liveId = await getJSON<string | null>(KEYS.liveParty, null);
  const index = await readJSON<string[] | null>(INDEX, null);
  const ids = index.value;
  // The list couldn't be read: the parties are still there, so never write a new list over it.
  if (!index.ok) return { parties: [], activeId, liveId, saver: new PartySaver([], [], true) };
  if (ids === null) {
    // Older versions kept all parties in one entry: move them over once.
    const { ok: readable, value: old } = await readJSON<PartyState[]>(KEYS.parties, []);
    if (!readable) return { parties: [], activeId, liveId, saver: new PartySaver([], [], true) };
    if (old.length > 0) {
      const ok = await Promise.all(old.map((p) => setJSON(partyKey(p.id), p)));
      // Remove the old entry only once everything was written (and the index last).
      if (
        ok.every(Boolean) &&
        (await setJSON(
          INDEX,
          old.map((p) => p.id),
        ))
      )
        await removeKey(KEYS.parties);
    }
    return { parties: old, activeId, liveId, saver: new PartySaver(old) };
  }
  const list = await Promise.all(ids.map((id) => readJSON<PartyState | null>(partyKey(id), null)));
  const parties = list.map((r) => r.value).filter((p): p is PartyState => !!p);
  const unread = ids.filter((_, i) => !list[i].ok);
  return { parties, activeId, liveId, saver: new PartySaver(parties, unread) };
}

/** Writes the parties that changed since the last save, and removes deleted ones. */
export class PartySaver {
  private saved = new Map<string, PartyState>();
  private savedIndex = '';

  /**
   * loaded: the parties as loaded; they don't need writing again. unread: parties that are stored but
   * could not be read this time; they stay in the index. off: the index could not be read, so
   * nothing is saved until the next start.
   */
  constructor(
    loaded: PartyState[],
    private unread: string[] = [],
    private off = false,
  ) {
    for (const p of loaded) this.saved.set(p.id, p);
    this.savedIndex = JSON.stringify([...loaded.map((p) => p.id), ...unread]);
  }

  async save(parties: PartyState[]): Promise<void> {
    if (this.off) return;
    const writes: Promise<unknown>[] = [];
    const ids = new Set(parties.map((p) => p.id));
    for (const p of parties) {
      if (this.saved.get(p.id) === p) continue;
      // Only a party that was written is taken as saved: a failed write is tried again next time.
      writes.push(setJSON(partyKey(p.id), p).then((ok) => ok && this.saved.set(p.id, p)));
    }
    for (const id of [...this.saved.keys()]) {
      if (ids.has(id)) continue;
      this.saved.delete(id);
      writes.push(removeKey(partyKey(id)));
    }
    const list = [...parties.map((p) => p.id), ...this.unread];
    const index = JSON.stringify(list);
    if (index !== this.savedIndex) writes.push(setJSON(INDEX, list).then((ok) => ok && (this.savedIndex = index)));
    await Promise.all(writes);
  }
}
