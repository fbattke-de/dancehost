import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import BpmScreen from '../src/app/bpm/[id]';
import ChooseSong from '../src/app/choose-song';
import OverviewScreen from '../src/app/overview';
import PartyScreen from '../src/app/party';
import { SongMenu } from '../src/components/SongMenu';
import * as O from '../src/engine/overview';
import * as P from '../src/engine/party';
import type { Track } from '../src/engine/types';
import { bpmOf, setBpm } from '../src/lib/bpm';
import { KEYS } from '../src/lib/storage';
import { AuthContext } from '../src/state/auth';
import { DataProvider, useData, type DataValue } from '../src/state/data';
import { PartyProvider, useParty } from '../src/state/party';
import { dismissUndo, runUndo } from '../src/state/undo';
import { device, nav, resetDevice } from './stubs';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const song = (n: number): Track => ({
  uri: `spotify:track:s${n}`,
  id: `s${n}`,
  name: `Song ${String(n).padStart(2, '0')}`,
  artists: [`Artist ${n}`],
  durationMs: 180_000,
});
const songs = Array.from({ length: 60 }, (_, i) => song(i));

let ui: ReactTestRenderer;
let data: DataValue;
let party: ReturnType<typeof useParty>;
let played: string[] = [];
const auth: any = {
  loggedIn: true,
  user: null,
  clientId: 'x',
  client: {
    myPlaylists: async () => [],
    playlistTracks: async () => songs,
    playback: async () => null,
    play: async (uri: string) => void played.push(uri),
    pause: async () => undefined,
    upcoming: async () => [],
    devices: async () => [],
  },
};
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const go = (fn: () => unknown) =>
  act(async () => {
    await fn();
    await settle();
  });
const Values = () => {
  data = useData();
  party = useParty();
  return null;
};
const app = (screen: React.ReactNode) => (
  <AuthContext.Provider value={auth}>
    <DataProvider>
      <PartyProvider>
        <Values />
        {screen}
      </PartyProvider>
    </DataProvider>
  </AuthContext.Provider>
);
async function start(screen: React.ReactNode = null) {
  await act(async () => {
    ui = create(app(screen));
    await settle();
  });
}
const open = (screen: React.ReactNode) => go(() => ui.update(app(screen)));
const texts = (n: ReactTestInstance | string): string =>
  typeof n === 'string' ? n : n.children.map((c) => texts(c)).join('');
const page = () => texts(ui.root);
const button = (title: string, nth = 0) =>
  ui.root.findAll((n) => (n.type as any) === 'Pressable' && !!n.props.onPress && texts(n).trim() === title)[nth];
const tap = (title: string, nth = 0) => {
  const b = button(title, nth);
  assert.ok(b, `no button “${title}”`);
  return go(() => b.props.onPress());
};
/** The song in the box below the charts. */
const selected = () =>
  ui.root.find((n) => (n.type as any) === 'Pressable' && !!n.props.accessibilityHint).findAllByType('Text' as any)[0]
    .children[0];
const keys = () => P.allItems(party.party).map((i) => i.key);

beforeEach(async () => {
  resetDevice();
  // Tempos stay in memory from one test to the next.
  for (const t of songs) await setBpm(t.id, null);
  played = [];
  device.store.set(
    KEYS.rulesets,
    JSON.stringify([{ id: 'm', name: 'Main', entries: [{ playlistId: 'p', playlistName: 'P', percent: 100 }] }]),
  );
});
afterEach(() =>
  act(async () => {
    dismissUndo();
    ui.unmount();
  }),
);
const newPlan = () => go(() => party.createParty('Plan', { kind: 'ruleset', id: 'm' }, 60 * 60_000));

test('a plan: title, and the tabs without any tempo or tag', async () => {
  await start();
  await newPlan();
  await open(<OverviewScreen />);
  assert.match(page(), /Overview/);
  assert.match(page(), /Plan · 20 songs · 1:00/);
  assert.match(page(), /No tempos are known for these songs yet/);
  await tap('Tags');
  assert.match(page(), /None of these songs has tags yet/);
  await tap('Mixes');
  assert.match(page(), /Main20 songs · 60 min/);
  assert.match(page(), /In every song/);
  await tap('Check · 1');
  assert.match(page(), /Tempo missing or not confirmed: 20 songs20 without a tempo\./);
});

test('an empty party opens without trouble', async () => {
  await start();
  await go(() => party.createParty('Empty', null));
  await open(<OverviewScreen />);
  assert.match(page(), /Empty · 0 songs · 0:00/);
  assert.match(page(), /There are no songs in this party yet/);
});

test('a touch on the chart selects the nearest song, sliding goes on without scrolling the page', async () => {
  await start();
  await newPlan();
  for (const [i, x] of P.allItems(party.party).entries()) if (i !== 1) await go(() => setBpm(x.track.id, 100 + i));
  await open(<OverviewScreen />);
  const list = P.allItems(party.party).map((i) => i.track.name);
  assert.match(page(), /1 song without a known tempo is not in the chart/);
  const chart = () => ui.root.findAll((n) => (n.type as any) === 'View' && n.props.testID === 'tempo-chart')[0].props;
  await go(() => chart().onLayout({ nativeEvent: { layout: { width: 200 } } }));
  const at = (x: number, y = 0) => ({ nativeEvent: { locationX: x, pageX: x, pageY: y } });
  const scrolls = () => ui.root.findByProps({ scrollEnabled: true }) && true;
  await go(() => chart().onResponderGrant(at(195)));
  assert.equal(selected(), list[0], 'not yet: the page may be scrolled');
  await go(() => chart().onResponderRelease(at(195)));
  assert.equal(selected(), list[19]);
  await go(() => chart().onResponderGrant(at(195)));
  await go(() => chart().onResponderMove(at(105)));
  assert.equal(selected(), list[10]);
  assert.equal(chart().onResponderTerminationRequest(), false);
  assert.equal(ui.root.findAllByProps({ scrollEnabled: false }).length > 0, true);
  await go(() => chart().onResponderMove(at(14)));
  assert.equal(selected(), list[0], 'the song without a tempo is not in the chart');
  await go(() => chart().onResponderRelease(at(14)));
  assert.ok(scrolls());
  await go(() => chart().onResponderGrant(at(150)));
  await go(() => chart().onResponderMove(at(152, 60)));
  assert.equal(chart().onResponderTerminationRequest(), true, 'down: the page scrolls');
  await go(() => chart().onResponderRelease(at(152, 60)));
  assert.equal(selected(), list[0]);
  // The one without a tempo can still be reached.
  await tap('›');
  assert.equal(selected(), list[1]);
  assert.match(page(), /0:03 · no tempo · Artist/);
  await tap('›');
  await tap('Select it');
  assert.equal(selected(), list[1]);
});

test('the song menu is the one of the list, and the new song is selected after a change', async () => {
  await start();
  await newPlan();
  await open(<OverviewScreen />);
  await tap('›');
  await tap('›');
  const before = keys();
  const menu = () => ui.root.findByType(SongMenu);
  await go(() => ui.root.find((n) => (n.type as any) === 'Pressable' && !!n.props.accessibilityHint).props.onPress());
  assert.equal(menu().props.itemKey, before[2]);
  for (const entry of ['Move to manual', 'Replace this song', 'Choose from the mix…', 'Regenerate from here'])
    assert.ok(texts(menu()).includes(entry), entry);
  const replace = menu().findAll((n) => (n.type as any) === 'Pressable' && texts(n).includes('Replace this song'))[0];
  await go(() => replace.props.onPress());
  const now = P.allItems(party.party);
  assert.notEqual(now[2].key, before[2]);
  assert.equal(now[1].key, before[1]);
  assert.equal(selected(), now[2].track.name);
  await go(runUndo);
  assert.deepEqual(keys(), before);
  assert.equal(selected(), P.allItems(party.party)[2].track.name);
});

test('show in list: marks the songs of a gap until the list changes, and the tag goes along', async () => {
  await start();
  await newPlan();
  const list = P.allItems(party.party);
  await go(() => data.setSongTag([list[0].track, list[15].track], 'blues', true));
  await open(<OverviewScreen />);
  await tap('Tags');
  assert.match(page(), /blues42 min, 0:03 to 0:45/);
  assert.match(page(), /18 songs without tags/);
  // The first link is the one for songs without tags.
  await tap('Show in list', 1);
  const to = nav.went.at(-1)!;
  assert.match(to, /^\/party\?marks=\d+$/);

  nav.params = { marks: to.split('=')[1] };
  await open(<PartyScreen />);
  assert.match(page(), /Back to the overviewWithout “blues”: 42 min, 0:03 to 0:45/);
  const marked = () =>
    ui.root.findAll(
      (n) =>
        (n.type as any) === 'Pressable' &&
        typeof n.props.style === 'function' &&
        JSON.stringify(n.props.style({ pressed: false })).includes('#332A17'),
    ).length;
  assert.equal(marked(), 14);
  const menu = () => ui.root.findByType(SongMenu);
  assert.equal(menu().props.tag, 'blues');
  await go(() => party.replaceAuto(list[3].key));
  assert.equal(marked(), 0);
  assert.equal(menu().props.tag, undefined);
  assert.match(page(), /Back to the overview/, 'the way back stays');
  await tap('Back to the overview');
  assert.equal(nav.went.at(-1), 'back');
});

test('choose from the mix: filtered by the tag it was opened with, which can be cleared', async () => {
  await start();
  await newPlan();
  await go(() => data.setSongTag(songs.slice(0, 5), 'blues', true));
  nav.params = { key: party.party.auto[0].key, tag: 'blues' };
  await open(<ChooseSong />);
  const shown = () => ui.root.findByType('FlatList' as any).props.data.length;
  const header = async () => {
    let r!: ReactTestRenderer;
    await act(async () => {
      r = create(ui.root.findByType('FlatList' as any).props.ListHeaderComponent);
    });
    return r.root;
  };
  const chip = async (title: string) =>
    (await header()).findAll((n) => (n.type as any) === 'Pressable' && texts(n) === title)[0];
  assert.equal(shown(), 5);
  const all = await chip('All tags');
  await go(() => all.props.onPress());
  assert.equal(shown(), 60);
  const blues = await chip('blues');
  await go(() => blues.props.onPress());
  assert.equal(shown(), 5);
});

test('what to check is kept with the plan; a new plan starts with it but not with the bpm limits', async () => {
  await start();
  await newPlan();
  const first = party.party.id;
  const checks = party.party.checks!;
  assert.deepEqual(checks.off, []);
  await go(() => party.replaceAuto(party.party.auto[0].key));
  await go(() => party.setChecks({ ...checks, off: ['tempo'], fastBpm: 200, artistMax: 2 }));
  await go(runUndo);
  assert.equal(party.party.checks!.artistMax, 2, 'undo of a song leaves the checks alone');
  await open(<OverviewScreen />);
  await tap('Check');
  assert.match(page(), /Nothing stands out/);
  await newPlan();
  assert.notEqual(party.party.id, first);
  assert.deepEqual(party.party.checks, { ...checks, off: ['tempo'], artistMax: 2 });
  await go(() => party.copyPlan(first));
  assert.equal(party.party.checks!.fastBpm, 200, 'a copy keeps the limit');
  assert.equal(JSON.stringify(data.exportBackup().settings).includes('"artistMax":2'), true);
});

test('the fast and slow limits come from the songs in the list and follow it until they are set by hand', async () => {
  await start();
  await newPlan();
  const list = () => P.allItems(party.party);
  // The songs in the plan from 101 bpm up; the other songs of the mix are far faster.
  const inPlan = list().map((i) => i.track.id);
  await go(async () => {
    for (const t of songs) await setBpm(t.id, inPlan.includes(t.id) ? 101 + inPlan.indexOf(t.id) : 300);
  });
  const n = inPlan.length;
  await open(<OverviewScreen />);
  await tap(texts(ui.root.findAll((n) => (n.type as any) === 'Pressable' && /^Check/.test(texts(n)))[0]));
  await tap('What to check');
  const detail = (side: string) => Number(new RegExp(`More than 3 ${side} (\\d+) bpm`).exec(page())![1]);
  const quarter = (bpms: number[]) => O.tempoQuarters(bpms);
  const now = () => quarter(list().map((i) => bpmOf(i.track.id)!));
  assert.deepEqual([detail('above'), detail('below')], [now().fast, now().slow]);
  assert.ok(detail('above') < 101 + n);

  // A changed tempo and a manual song count at once.
  const before = detail('below');
  await go(async () => {
    for (const id of inPlan.slice(0, 8)) await setBpm(id, 250);
  });
  assert.notEqual(detail('below'), before);
  assert.deepEqual([detail('above'), detail('below')], [now().fast, now().slow]);
  await go(() => party.addSong(songs.find((t) => !inPlan.includes(t.id))!));
  assert.deepEqual([detail('above'), detail('below')], [now().fast, now().slow]);

  // Fast by hand: it stays, slow goes on following.
  await go(() => party.setChecks({ ...party.party.checks!, fastBpm: 140 }));
  await go(async () => {
    for (const id of inPlan) await setBpm(id, 60 + inPlan.indexOf(id));
  });
  assert.deepEqual([detail('above'), detail('below')], [140, now().slow]);

  // Too few tempos: no suggestion, but the one set by hand stays.
  await go(async () => {
    for (const t of songs) await setBpm(t.id, null);
  });
  assert.equal(detail('above'), 140);
  assert.match(page(), /Slow songs in a rowNo limit yet: too few songs with a known tempo/);
});

test('a party from an older version has the usual checks', async () => {
  const { checks: _, ...old } = P.addManual(P.createParty('Old', null, 60_000), song(1));
  device.store.set(KEYS.parties, JSON.stringify([old]));
  await start(<OverviewScreen />);
  assert.match(page(), /Old · 1 song · 0:03/);
  await tap('Check · 1');
  assert.match(page(), /Tempo missing/);
});

test('tap through from the check: the songs without a confirmed tempo, in the order of the plan', async () => {
  await start();
  await newPlan();
  const list = P.allItems(party.party).map((i) => i.track);
  await go(() => setBpm(list[0].id, 120));
  await open(<OverviewScreen />);
  await tap('Check · 1');
  await tap('▶ Tap through these songs');
  assert.equal(nav.went.at(-1), '/bpm/plan');
  nav.id = 'plan';
  await open(<BpmScreen />);
  await go(settle);
  assert.match(page(), /Song 1\/19/);
  assert.deepEqual(played, [list[1].uri]);
  await tap('Stop');
  assert.equal(nav.went.at(-1), 'back');
});

test('live party: the overview is in the sheet of its name', async () => {
  await start();
  await go(() => party.createParty('Live', { kind: 'ruleset', id: 'm' }));
  await open(<PartyScreen />);
  const entry = () =>
    ui.root.findAll((n) => (n.type as any) === 'Pressable' && texts(n).includes('Tempo, tags and mixes over'))[0];
  assert.ok(entry());
  await go(() => entry().props.onPress());
  assert.equal(nav.went.at(-1), '/overview');
});
