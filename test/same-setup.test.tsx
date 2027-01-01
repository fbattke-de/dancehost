import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import PartiesScreen from '../src/app/(tabs)/index';
import * as P from '../src/engine/party';
import type { PartyState, Track } from '../src/engine/types';
import { KEYS } from '../src/lib/storage';
import { AuthContext } from '../src/state/auth';
import { DataProvider } from '../src/state/data';
import { PartyProvider, useParty } from '../src/state/party';
import { dismissUndo } from '../src/state/undo';
import { device, nav, resetDevice } from './stubs';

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
const now = Date.now();
/** A party in which these songs played (or a plan with them). */
const played = (id: string, tracks: Track[], more: Partial<PartyState> = {}): PartyState => {
  const p = tracks.reduce(P.addManual, { ...P.createParty(`Party ${id}`, mix), id, updatedAt: now, ...more });
  return { ...p, manual: p.manual.map((i) => ({ ...i, playedMs: 60_000 })) };
};

let ui: ReactTestRenderer;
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
async function start(...list: PartyState[]) {
  device.store.set(KEYS.parties, JSON.stringify(list));
  const Values = () => {
    party = useParty();
    return null;
  };
  await act(async () => {
    ui = create(
      <AuthContext.Provider value={auth}>
        <DataProvider>
          <PartyProvider>
            <Values />
            <PartiesScreen />
          </PartyProvider>
        </DataProvider>
      </AuthContext.Provider>,
    );
    await settle();
  });
}
const text = (n: ReactTestInstance | string): string =>
  typeof n === 'string' ? n : n.children.map((c) => text(c)).join('');
/** Also inside a closed sheet: the stand-in for Modal draws those too. */
const hidden = (n: ReactTestInstance | null): boolean =>
  !!n && (((n.type as any) === 'Modal' && !n.props.visible) || hidden(n.parent));
const pressables = () => ui.root.findAllByType('Pressable' as any).filter((n) => !hidden(n));
const press = (label: string | RegExp) => {
  const hit = pressables().filter((n) => (typeof label === 'string' ? text(n) === label : label.test(text(n))));
  assert.ok(hit.length > 0, `no button "${label}"`);
  return go(() => hit.at(-1)!.props.onPress());
};
/** The sheet with this title, if it is open. */
const sheet = (title: string) =>
  ui.root.findAllByType('Modal' as any).find((m) => m.props.visible && text(m).startsWith(title));
const title = 'New party, same setup';
const nameField = () => sheet('New p')!.findByType('TextInput' as any);
const avoidSwitch = () =>
  sheet('New p')!.findAll(
    (n) => (n.type as any) === 'Switch' && n.props.accessibilityLabel === 'Avoid songs from other parties',
  );
/** Opens the sheet with a long press on the party in the list. */
async function open(name: string, label = title) {
  const row = pressables().filter((n) => n.props.onLongPress && text(n).startsWith(name));
  await go(() => row.at(-1)!.props.onLongPress());
  await press(new RegExp(`${label}S`)); // The label, then its detail "Same structure…".
}
const picked = () => party.party.auto.map((i) => Number(i.track.id.slice(1)));

beforeEach(() => {
  resetDevice();
  device.store.set(
    KEYS.rulesets,
    JSON.stringify([{ id: 'm', name: 'Swing', entries: [{ playlistId: 'p', playlistName: 'P', percent: 100 }] }]),
  );
});
afterEach(() =>
  act(async () => {
    dismissUndo();
    ui.unmount();
  }),
);

test('the sheet starts on with the party copied, and creates only on the button', async () => {
  await start(played('a', songs.slice(0, 20), { recent: { days: 7, percent: 40 } }));
  await open('Party a');
  assert.equal(party.parties.length, 1, 'nothing created yet');
  assert.deepEqual(nav.went, []);
  const all = text(sheet(title)!);
  assert.ok(all.includes('Swing mix · new songs'), all);
  assert.ok(all.includes('20 songs played'));
  assert.ok(all.includes('20 different songs avoided. This mix has 40 others.'));
  assert.equal(nameField().props.value, 'Party a (2)');
  assert.equal(avoidSwitch()[0].props.value, true);
  await press('Start party');
  assert.equal(party.parties.length, 2);
  assert.equal(party.party.name, 'Party a (2)');
  assert.deepEqual(party.party.avoid, ['a']);
  assert.deepEqual(party.party.source, mix);
  assert.deepEqual(party.party.recent, { days: 7, percent: 40 });
  assert.ok(picked().length > 0 && picked().every((n) => n >= 20));
  assert.deepEqual(nav.went, ['/party']);
  assert.equal(sheet(title), undefined);
});

test('parties the original avoids are in the list too', async () => {
  await start(played('a', songs.slice(0, 10), { avoid: ['b'] }), played('b', songs.slice(10, 20)));
  await open('Party a');
  assert.ok(text(sheet(title)!).includes('20 different songs avoided'));
  await press('Start party');
  assert.deepEqual(party.party.avoid, ['a', 'b']);
});

test('switched off, the copy avoids nothing', async () => {
  await start(played('a', songs.slice(0, 20), { avoid: ['b'] }), played('b', songs.slice(20, 30)));
  await open('Party a');
  await go(() => avoidSwitch()[0].props.onValueChange(false));
  await press('Start party');
  assert.equal(party.party.avoid, null);
  assert.ok(party.party.auto.every((i) => !i.playedBefore));
});

test('a changed list and name are used', async () => {
  await start(played('a', songs.slice(0, 10)), played('b', songs.slice(10, 20)));
  await open('Party a');
  await press('+ Choose parties');
  const box = ui.root.findAll((n) => n.props.accessibilityRole === 'checkbox' && (n.type as any) === 'Pressable');
  assert.deepEqual(
    box.map((n) => n.props.accessibilityState.checked),
    box.map((n) => text(n).includes('Party a')),
  );
  for (const b of box) await go(() => b.props.onPress()); // a off, b on
  await press('Avoid 1 party');
  await go(() => nameField().props.onChangeText('  New Year  '));
  await press('Start party');
  assert.equal(party.party.name, 'New Year');
  assert.deepEqual(party.party.avoid, ['b']);
  assert.ok(picked().every((n) => n < 10 || n >= 20));
});

test('closing the sheet creates nothing, and it opens fresh the next time', async () => {
  await start(played('a', songs.slice(0, 20)));
  await open('Party a');
  await go(() => avoidSwitch()[0].props.onValueChange(false));
  await go(() => nameField().props.onChangeText('Other'));
  await go(() => sheet(title)!.props.onRequestClose());
  assert.equal(sheet(title), undefined);
  assert.equal(party.parties.length, 1);
  assert.deepEqual(nav.went, []);
  await open('Party a');
  assert.equal(avoidSwitch()[0].props.value, true);
  assert.equal(nameField().props.value, 'Party a (2)');
});

test('a party without a name cannot be started', async () => {
  await start(played('a', []));
  await open('Party a');
  await go(() => nameField().props.onChangeText('  '));
  assert.equal(pressables().find((n) => text(n) === 'Start party')!.props.disabled, true);
});

test('a plan keeps its play time and blend setting', async () => {
  await start(played('p', songs.slice(0, 9), { planMs: 30 * 60_000, blendFit: false }));
  await open('Party p', 'New plan, same setup');
  const all = text(sheet('New plan, same setup')!);
  assert.ok(all.includes('Swing mix · 0:30 · new songs'), all);
  assert.ok(all.includes('· 9 songs') && !all.includes('songs played'));
  await press('Create plan');
  assert.ok(P.isPlan(party.party));
  assert.equal(party.party.planMs, 30 * 60_000);
  assert.equal(party.party.blendFit, false);
  assert.deepEqual(party.party.avoid, ['p']);
  assert.ok(picked().every((n) => n >= 9));
});

test('without auto songs there is nothing to avoid', async () => {
  await start(played('a', songs.slice(0, 5), { source: null }));
  await open('Party a');
  assert.equal(avoidSwitch().length, 0);
  assert.ok(text(sheet(title)!).includes('Manual only'));
  await press('Start party');
  assert.equal(party.party.avoid, null);
  assert.equal(party.party.source, null);
});

test('the button ⋯ of the banner opens the same sheet', async () => {
  await start(played('a', songs.slice(0, 5)));
  await press('⋯');
  await press(new RegExp(`${title}S`));
  assert.ok(sheet(title));
  assert.equal(party.parties.length, 1);
});
