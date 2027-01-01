import assert from 'node:assert/strict';
import React from 'react';
import { afterEach, beforeEach, test } from 'node:test';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import PartyScreen from '../src/app/party';
import { AvoidSongs } from '../src/components/AvoidSongs';
import * as P from '../src/engine/party';
import type { PartyState, Track } from '../src/engine/types';
import { KEYS } from '../src/lib/storage';
import { AuthContext } from '../src/state/auth';
import { DataProvider, useData, type DataValue } from '../src/state/data';
import { PartyProvider, useParty } from '../src/state/party';
import { dismissUndo, runUndo } from '../src/state/undo';
import { device, resetDevice } from './stubs';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const song = (n: number): Track => ({
  uri: `spotify:track:s${n}`,
  id: `s${n}`,
  name: `Song ${n}`,
  artists: [`Artist ${n}`],
  durationMs: 200_000,
});
const songs = Array.from({ length: 60 }, (_, i) => song(i));
const mix = { kind: 'ruleset' as const, id: 'm' };

/** A party in which these songs played. */
const played = (id: string, tracks: Track[], updatedAt: number): PartyState => {
  const p = tracks.reduce(P.addManual, { ...P.createParty(`Party ${id}`, mix), id, updatedAt });
  return { ...p, manual: p.manual.map((i) => ({ ...i, playedMs: 60_000 })) };
};

let ui: ReactTestRenderer;
let data: DataValue;
let party: ReturnType<typeof useParty>;
const auth: any = {
  loggedIn: true,
  user: null,
  clientId: 'x',
  client: { myPlaylists: async () => [], playlistTracks: async () => songs, playback: async () => null },
};
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const go = (fn: () => unknown) =>
  act(async () => {
    await fn();
    await settle();
  });
async function start(screen?: React.ReactNode) {
  const Values = () => {
    data = useData();
    party = useParty();
    return null;
  };
  await act(async () => {
    ui = create(
      <AuthContext.Provider value={auth}>
        <DataProvider>
          <PartyProvider>
            <Values />
            {screen}
          </PartyProvider>
        </DataProvider>
      </AuthContext.Provider>,
    );
    await settle();
  });
}
const text = (n: ReactTestInstance | string): string =>
  typeof n === 'string' ? n : n.children.map((c) => text(c)).join('');
const all = () => text(ui.root);
const press = (label: string) => {
  const hit = ui.root.findAllByType('Pressable' as any).filter((n) => text(n) === label);
  assert.ok(hit.length > 0, `no button "${label}"`);
  return go(() => hit.at(-1)!.props.onPress());
};
const ticks = () => ui.root.findAll((n) => n.props.accessibilityRole === 'checkbox' && (n.type as any) === 'Pressable');
const toggle = (on: boolean) =>
  go(() =>
    ui.root
      .find((n) => (n.type as any) === 'Switch' && n.props.accessibilityLabel === 'Avoid songs from other parties')
      .props.onValueChange(on),
  );

beforeEach(() => {
  resetDevice();
  device.store.set(
    KEYS.rulesets,
    JSON.stringify([{ id: 'm', name: 'M', entries: [{ playlistId: 'p', playlistName: 'P', percent: 100 }] }]),
  );
  const now = Date.now();
  device.store.set(
    KEYS.parties,
    JSON.stringify([played('old', songs.slice(0, 20), now - 1000), played('older', songs.slice(10, 30), now - 2000)]),
  );
});
afterEach(() =>
  act(async () => {
    dismissUndo();
    ui.unmount();
  }),
);
const picked = () => party.party.auto.map((i) => Number(i.track.id.slice(1)));
const find = (id: string) => party.parties.find((p) => p.id === id);

test('a new party picks none of the songs of the parties it avoids', async () => {
  await start();
  await go(() => party.createParty('New', mix, null, null, ['old', 'older']));
  assert.equal(party.party.auto.length, 20);
  assert.ok(picked().every((n) => n >= 30));
  await go(() => party.replaceAuto(party.party.auto[3].key));
  await go(() => party.regenerateFrom(party.party.auto[10].key));
  const marked = party.party.auto.filter((i) => i.playedBefore);
  assert.ok(marked.every((i) => Number(i.track.id.slice(1)) < 30));
});

test('undo of a changed setting brings back the setting and the songs', async () => {
  await start();
  await go(() => party.createParty('New', mix));
  const before = picked();
  await go(() => party.setSource(mix, null, ['old']));
  assert.deepEqual(party.party.avoid, ['old']);
  assert.ok(picked().every((n) => n >= 20));
  await go(runUndo);
  assert.equal(party.party.avoid, null);
  assert.deepEqual(picked(), before);
});

test('a deleted party is avoided no more, until the delete is undone', async () => {
  await start();
  await go(() => party.createParty('New', mix, null, null, ['old']));
  const chosen = () => P.avoidedParties(party.party.avoid, party.parties, party.party.id).map((p) => p.id);
  await go(() => party.deleteParty('old'));
  assert.equal(find('old'), undefined);
  assert.deepEqual(chosen(), []);
  await go(() => party.replaceAuto(party.party.auto[0].key));
  assert.equal(party.error, null);
  await go(() => party.deleteParty('older'));
  await go(runUndo);
  assert.ok(find('older'));
  // Deleted and brought back.
  await go(() => party.setSource(mix, null, ['older']));
  await go(() => party.deleteParty('older'));
  assert.deepEqual(chosen(), []);
  await go(runUndo);
  assert.deepEqual(chosen(), ['older']);
});

test('the same setup avoids the party it comes from; the same songs do not add it', async () => {
  await start();
  await go(() => party.reuseSetup('old'));
  assert.deepEqual(party.party.avoid, ['old']);
  assert.ok(picked().every((n) => n >= 20));
  const first = party.party.id;
  await go(() => party.reuseSetup(first));
  assert.deepEqual(party.party.avoid, [first, 'old']);
  await go(() => party.playAgain(first));
  assert.deepEqual(party.party.avoid, ['old']);
  await go(() => party.useAsPlan(first));
  assert.deepEqual(party.party.avoid, ['old']);
});

test('choosing parties on the card: counts, ticks and taking one off', async () => {
  let value = null as string[] | null;
  const Card = () => {
    const [v, set] = React.useState<string[] | null>(null);
    value = v;
    return <AvoidSongs source={mix} value={v} onChange={set} self="older" />;
  };
  await start(<Card />);
  assert.ok(!all().includes('Choose parties'));
  await toggle(true);
  await press('+ Choose parties');
  assert.ok(all().includes('Avoid songs from'));
  assert.ok(all().includes('Avoid none'));
  assert.equal(ticks().length, 1, 'not the party itself');
  assert.ok(text(ticks()[0]).includes('20 songs played'));
  await go(() => ticks()[0].props.onPress());
  assert.deepEqual(value, [], 'nothing changes before the button');
  await press('Avoid 1 party');
  assert.deepEqual(value, ['old']);
  assert.equal(ticks().length, 0);
  assert.ok(all().includes('20 different songs avoided. This mix has 40 others.'), all());
  await toggle(false);
  assert.equal(value, null);
  await toggle(true);
  assert.deepEqual(value, ['old'], 'remembered while the sheet is open');
  await press('×');
  assert.deepEqual(value, []);
});

test('the sheet of a party applies the setting, and the list marks songs that come back', async () => {
  device.store.set(KEYS.parties, JSON.stringify([played('old', songs, Date.now() - 1000)]));
  await start(<PartyScreen />);
  await go(() => party.createParty('New', mix));
  assert.ok(!all().includes('PLAYED BEFORE'));
  assert.ok(!all().includes('Apply and pick new songs'));
  await toggle(true);
  await press('+ Choose parties');
  await go(() => ticks().at(-1)!.props.onPress());
  await press('Avoid 1 party');
  await press('Apply and pick new songs');
  assert.deepEqual(party.party.avoid, ['old']);
  assert.ok(party.party.auto.every((i) => i.playedBefore));
  assert.ok(all().includes('PLAYED BEFORE'));
  assert.ok(all().includes('No other songs were left'));
});
