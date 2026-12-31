import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { FilterEditor } from '../src/components/FilterEditor';
import { exprText } from '../src/engine/filterExpr';
import type { Ruleset, RulesetEntry, Track } from '../src/engine/types';
import { parseBackup } from '../src/lib/backup';
import { bpmOf, exportAllBpm, importAllBpm, isManualBpm, manualBpmAt, setBpm } from '../src/lib/bpm';
import { KEYS } from '../src/lib/storage';
import { AuthContext } from '../src/state/auth';
import { DataProvider, useData, type DataValue } from '../src/state/data';
import { dismissUndo, runUndo, useUndoInfo } from '../src/state/undo';
import BlendEditor from '../src/app/blend/[id]';
import RulesetEditor from '../src/app/ruleset/[id]';
import StructureEditor from '../src/app/structure/[id]';
import { device, nav, resetDevice } from './stubs';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const track = (id: string): Track => ({
  uri: `spotify:track:${id}`,
  id,
  name: `Song ${id}`,
  artists: [`Artist ${id}`],
  durationMs: 200_000,
});
const entry = (extra: Partial<RulesetEntry> = {}): RulesetEntry => ({
  playlistId: 'p',
  playlistName: 'P',
  percent: 100,
  ...extra,
});
const mix = (id: string, extra?: Partial<RulesetEntry>): Ruleset => ({
  id,
  name: `Mix ${id}`,
  entries: [entry(extra)],
});
const step = (rulesetId: string) => ({ rulesetId, count: 1 });
const key = (kind: 'ruleset' | 'structure', id: string, atMs = 0) => ({ atMs, target: { kind, id } });

let ui: ReactTestRenderer;
let data: DataValue;
let label: string | null;
const auth: any = { client: {}, loggedIn: false, user: null };
const go = (fn: () => unknown) =>
  act(async () => {
    await fn();
  });
const undo = () => go(runUndo);

async function start(children?: React.ReactNode) {
  const Screen = () => {
    data = useData();
    label = useUndoInfo()?.label ?? null;
    return null;
  };
  await act(async () => {
    ui = create(
      <AuthContext.Provider value={auth}>
        <DataProvider>
          <Screen />
          {children}
        </DataProvider>
      </AuthContext.Provider>,
    );
    await new Promise((r) => setImmediate(r));
  });
}
const store = (k: string, v: unknown) => device.store.set(k, JSON.stringify(v));
const stored = (k: string) => JSON.parse(device.store.get(k)!);

beforeEach(() => {
  resetDevice();
  const expr = [{ k: 'tag', tag: 'slow' }, { k: 'or' }, { k: 'tag', tag: 'blues' }] as const;
  store(KEYS.rulesets, [mix('a', { filterMode: 'expr', expr: [...expr] }), mix('b', { tags: ['slow'] }), mix('c')]);
  store(KEYS.structures, [
    { id: 's', name: 'S', steps: [step('a'), step('b'), step('a')] },
    { id: 't', name: 'T', steps: [step('c')] },
  ]);
  store(KEYS.blends, [
    { id: 'e', name: 'E', keys: [key('ruleset', 'a'), key('structure', 's', 9), key('ruleset', 'c', 20)] },
  ]);
  store(KEYS.tagCatalog, ['slow', 'fast', 'blues']);
});
afterEach(async () => {
  await act(async () => {
    dismissUndo();
    ui.unmount();
  });
});
const rules = () => JSON.stringify([data.rulesets, data.structures, data.blends]);

test('deleting a mix can be undone, with the steps and keyframes that used it', async () => {
  await start();
  const before = rules();
  await go(() => data.deleteRuleset('a'));
  assert.equal(label, 'Mix “Mix a” deleted');
  assert.equal(data.structures[0].steps.length, 1);
  assert.equal(data.blends[0].keys.length, 2);
  await undo();
  assert.equal(rules(), before);
  assert.equal(label, null);
  assert.equal(stored(KEYS.rulesets).length, 3, 'saved too');
  assert.equal(stored(KEYS.structures)[0].steps.length, 3);
});

test('undo of a deleted mix keeps what was changed meanwhile', async () => {
  await start();
  await go(() => data.deleteRuleset('b'));
  const undoDelete = () => runUndo();
  // Changes that offer no undo of their own.
  await go(() => {
    data.saveRuleset(mix('new'));
    data.saveStructure({ id: 'u', name: 'U', steps: [step('c')] });
  });
  await go(undoDelete);
  assert.deepEqual(
    data.rulesets.map((r) => r.id),
    ['a', 'b', 'c', 'new'],
  );
  assert.deepEqual(
    data.structures.map((s) => s.steps.length),
    [3, 1, 1],
  );
});

test('deleting a structure or a blend, and saving over one, can be undone', async () => {
  await start();
  const before = rules();
  await go(() => data.deleteStructure('s'));
  assert.equal(data.blends[0].keys.length, 2);
  await undo();
  assert.equal(rules(), before);
  await go(() => data.deleteBlend('e'));
  await undo();
  assert.equal(rules(), before);
  await go(() => data.saveRuleset({ ...data.rulesets[1], entries: [] }));
  assert.equal(label, 'Mix “Mix b” changed');
  await undo();
  assert.equal(rules(), before);
  await go(() => data.saveRuleset({ ...data.rulesets[1] }));
  assert.equal(label, null, 'saved without a change');
});

test('deleting, renaming or merging a tag can be undone on songs and in filters', async () => {
  await start();
  await go(() => {
    data.setSongTag([track('1')], 'slow', true);
    data.setSongTag([track('1'), track('2')], 'blues', true);
  });
  const all = () => JSON.stringify([data.tagCatalog, data.songTags, data.rulesets]);
  const before = all();
  await go(() => data.removeTagFromCatalog('slow'));
  assert.equal(exprText(data.rulesets[0].entries[0].expr), 'blues');
  assert.equal(data.rulesets[1].entries[0].tags, undefined);
  assert.deepEqual(data.tagsOf(track('1')), ['blues']);
  await undo();
  assert.equal(all(), before);
  await go(() => data.renameTagInCatalog('slow', 'blues'));
  assert.equal(label, 'Tag “slow” merged into “blues”');
  await undo();
  assert.equal(all(), before);
  assert.deepEqual(data.tagsOf(track('1')), ['slow', 'blues']);
  assert.deepEqual(data.tagsOf(track('2')), ['blues']);
});

test('a tag taken off several songs goes back only to those that had it', async () => {
  await start();
  const songs = [track('1'), track('2'), track('3')];
  await go(() => data.setSongTag([songs[0]], 'fast', true));
  assert.equal(label, null, 'one song: tapping the tag again is enough');
  await go(() => data.setSongTag(songs, 'fast', true));
  assert.equal(label, '“fast” added to 3 songs');
  await go(() => data.setSongTag([songs[1]], 'blues', true));
  await undo();
  assert.deepEqual(songs.map(data.tagsOf), [['fast'], ['blues'], []]);
});

test('removing the backup playlist and importing a setup can be undone', async () => {
  await start();
  await go(() => data.updateSettings({ backupPlaylistId: 'p', backupPlaylistName: 'P' }));
  assert.equal(label, null, 'nothing was replaced');
  await go(() => data.updateSettings({ backupPlaylistId: null, backupPlaylistName: null }));
  await go(() => data.updateSettings({ lookahead: 50 }));
  await undo();
  assert.equal(data.settings.backupPlaylistId, 'p');
  assert.equal(data.settings.lookahead, 50);

  const setup = () => JSON.stringify([data.settings, data.rulesets, data.structures, data.blends, data.tagCatalog]);
  const before = setup();
  let back = () => {};
  await go(() => {
    back = data.importBackup({
      ...data.exportBackup(),
      settings: { lookahead: 5 },
      rulesets: [mix('a'), mix('x')],
      structures: [],
      blends: [],
      tagCatalog: ['other'],
    });
  });
  assert.equal(data.rulesets.length, 2);
  assert.equal(data.settings.backupPlaylistId, null);
  await go(back);
  assert.equal(setup(), before);
});

test('everything the user made is in the export, and comes back on a new phone', async () => {
  const source = { id: 's', name: 'S', ownerId: 'o', ownerName: 'O', trackCount: 3 };
  const open = {
    at: 5,
    done: 1,
    place: null,
    putBack: [],
    open: [{ what: 'copy' as const, track: track('n') }],
    carried: [],
  };
  await start();
  await go(() => {
    data.saveRuleset(mix('a'));
    data.saveStructure({ id: 's', name: 'S', steps: [step('a')] });
    data.saveBlend({ id: 'b', name: 'B', keys: [key('structure', 's')] });
    data.setSongTag([track('t')], 'slow', true);
    data.addTagToCatalog('mine');
    data.updateSettings({ lookahead: 7 });
    data.updateNewSongs(() => ({ skips: { t: ['k'] }, pairs: { 's>t': open } }));
    data.updateNewSongsLast(() => ({ source, targetId: 't', fromStart: true }));
    data.updateDupAnswers(() => ({ 'a|b': 'different' }));
    data.updateDupSkip(() => ['p']);
  });
  await setBpm('dated', 120);
  const set = manualBpmAt('dated')!;
  const file = JSON.stringify({ ...data.exportBackup(), tempos: { dated2: (await exportAllBpm()).dated } });
  // Each stored value is in the file, or is known to stay out of it.
  const notExported = [
    KEYS.token,
    KEYS.activeParty,
    KEYS.liveParty,
    KEYS.dupSummary,
    KEYS.playlistCache,
    KEYS.parties,
    KEYS.ownQueue,
  ];
  const exported: string[] = [
    KEYS.clientId,
    KEYS.tagCatalog,
    KEYS.songTags,
    KEYS.rulesets,
    KEYS.structures,
    KEYS.blends,
  ];
  exported.push(KEYS.settings, KEYS.newSongs, KEYS.newSongsLast, KEYS.dupAnswers, KEYS.dupSkip);
  assert.deepEqual(new Set([...notExported, ...exported]), new Set(Object.values(KEYS)), 'a new stored value');
  const all = () => ({ ...data.exportBackup(), exportedAt: '' });
  const before = all();

  await act(async () => ui.unmount());
  resetDevice();
  await start();
  const empty = all();
  let back = () => {};
  await go(async () => {
    const b = parseBackup(file);
    back = data.importBackup(b);
    await importAllBpm(b.tempos!);
  });
  assert.deepEqual(all(), before);
  assert.equal(manualBpmAt('dated2'), set, 'with its date');
  await go(back);
  assert.deepEqual(all(), empty);

  // Answers given and playlists chosen here win.
  await go(() => {
    data.updateDupAnswers(() => ({ 'a|b': 'same', 'x|y': 'same' }));
    data.updateDupSkip(() => ['q']);
    data.updateNewSongsLast(() => ({ source: null, targetId: 'here' }));
  });
  await go(() => {
    back = data.importBackup(parseBackup(file));
  });
  assert.deepEqual(data.dupAnswers, { 'a|b': 'same', 'x|y': 'same' });
  assert.deepEqual(data.dupSkip, ['q', 'p']);
  assert.deepEqual(data.newSongsLast, { source, targetId: 'here', fromStart: true });
  await go(back);
  assert.deepEqual([data.dupSkip, data.newSongsLast.source], [['q'], null]);
});

test('a tempo goes back to the one before, unless it was set again', async () => {
  await start();
  await setBpm('t', 100);
  const first = await setBpm('t', 200);
  first();
  assert.equal(bpmOf('t'), 100);
  const second = await setBpm('t', 150);
  await setBpm('t', 160);
  second();
  assert.equal(bpmOf('t'), 160);
  const r = await importAllBpm({ t: { bpm: 90 }, u: { bpm: 91 }, v: { bpm: 92, online: true } });
  assert.deepEqual([r.added, r.kept, bpmOf('u'), bpmOf('v')], [2, 1, 91, 92]);
  r.undo();
  assert.deepEqual([bpmOf('t'), bpmOf('u'), bpmOf('v'), isManualBpm('t')], [160, undefined, undefined, true]);
});

// ---- The filter editor ----

const textOf = (i: ReactTestInstance | string): string => {
  if (typeof i === 'string') return i;
  return (i.type as any) === 'Modal' && !i.props.visible ? '' : i.children.map(textOf).join('');
};
const buttons = () => ui.root.findAll((i) => (i.type as any) === 'Pressable');
const press = (name: string, nth = 0) => {
  const b = buttons().filter((x) => x.props.accessibilityLabel === name || textOf(x) === name)[nth];
  assert.ok(b && !b.props.disabled, `button ${name}`);
  return go(b.props.onPress);
};
const cursorAt = () =>
  buttons().find((b) => b.props.accessibilityState?.selected && /^Cursor/.test(b.props.accessibilityLabel))!.props
    .accessibilityLabel;

test('the filter editor: brackets around part of a finished expression', async () => {
  let done: RulesetEntry | null = null;
  const e = entry({
    filterMode: 'expr',
    expr: [
      { k: 'tag', tag: 'slow' },
      { k: 'or' },
      { k: 'tag', tag: 'blues' },
      { k: 'and' },
      { k: 'not' },
      { k: 'tag', tag: 'fast' },
    ],
  });
  auth.client = { playlistTracks: async () => [track('1')] };
  await start(<FilterEditor entry={e} title="F" backTitle="Mix" onDone={(x) => (done = x)} onClose={() => {}} />);
  assert.equal(cursorAt(), 'Cursor behind fast');
  await press('Cursor to the start');
  await press('(');
  assert.equal(cursorAt(), 'Cursor behind (');
  // Tapping a part puts the cursor behind it. The tag is also a button further down.
  await press('blues');
  await press(')');
  assert.equal(cursorAt(), 'Cursor behind )');
  await press('Cursor right');
  await press('Change to OR');
  await press('Done');
  assert.equal(exprText(done!.expr), '(slow OR blues) OR NOT fast');
  // ⌫ in the middle, and undo of several at once.
  await press('blues');
  await press('⌫');
  await press('⌫');
  assert.equal(label, '2 parts removed');
  assert.equal(cursorAt(), 'Cursor behind slow');
  await undo();
  assert.equal(cursorAt(), 'Cursor behind blues');
  await press('Done');
  assert.equal(exprText(done!.expr), '(slow OR blues) OR NOT fast');
  // A bracket goes with its partner.
  await press('Cursor behind (');
  await press('Remove this pair ( )');
  await press('Done');
  assert.equal(exprText(done!.expr), 'slow OR blues OR NOT fast');
});

// ---- Leaving an editor with unsaved changes ----

const shown = () => {
  const modal = ui.root.findAll((i) => (i.type as any) === 'Modal' && i.props.visible);
  return modal.map(textOf).join(' ');
};
const type = (placeholder: string, text: string) =>
  go(() => ui.root.findAll((i) => i.props.placeholder === placeholder)[0].props.onChangeText(text));
const back = () => go(() => nav.leave('back'));

async function open(id: string, screen: React.ReactNode) {
  nav.id = id;
  auth.client = { playlistTracks: async () => [track('1')] };
  await start(screen);
}

test('leaving a changed mix asks: keep editing, discard or save', async () => {
  await open('c', <RulesetEditor />);
  await back();
  assert.deepEqual(nav.went, ['back'], 'nothing changed: no question');
  nav.went = [];
  await type('Mix name', 'New name');
  await back();
  assert.match(shown(), /Save your changes/);
  assert.deepEqual(nav.went, []);
  await press('Keep editing');
  assert.equal(shown(), '');
  await type('Mix name', 'Mix c ');
  await back();
  assert.deepEqual(nav.went, ['back'], 'changed back again: no question');
  nav.went = [];
  await type('Mix name', 'New name');
  await back();
  await press('Discard changes');
  assert.deepEqual(nav.went, ['back']);
  assert.equal(data.rulesets[2].name, 'Mix c');
});

test('saving from the question, with Save and by deleting asks no more', async () => {
  await open('c', <RulesetEditor />);
  await type('Mix name', 'One');
  await back();
  await press('Save and go back');
  assert.deepEqual(nav.went, ['back']);
  assert.equal(data.rulesets[2].name, 'One');
  await go(() => ui.unmount());
  nav.went = [];
  await open('c', <RulesetEditor />);
  await type('Mix name', 'Two');
  await press('Save');
  assert.deepEqual(nav.went, ['back']);
  assert.equal(data.rulesets[2].name, 'Two');
  await go(() => ui.unmount());
  nav.went = [];
  await open('c', <RulesetEditor />);
  await type('Mix name', 'Three');
  device.os = 'web';
  (globalThis as any).window = { confirm: () => true };
  await press('Delete mix');
  delete (globalThis as any).window;
  assert.deepEqual(nav.went, ['back']);
  assert.equal(data.rulesets.length, 2);
});

test('a mix that is not finished offers no save, and undo ends the question', async () => {
  await open('c', <RulesetEditor />);
  await press('✕');
  await back();
  assert.match(shown(), /can't be saved yet: Add at least one playlist/);
  assert.throws(() => press('Save and go back'));
  await undo();
  assert.equal(shown(), '');
  await back();
  assert.deepEqual(nav.went, ['back']);
});

test('a filter with unsaved changes asks instead of its mix', async () => {
  await open('a', <RulesetEditor />);
  await type('Mix name', 'New name');
  await press('Edit');
  await press('‹ New name');
  assert.equal(shown(), '', 'closed: the filter itself is unchanged');
  await press('Edit');
  await press('⌫');
  await back();
  assert.match(shown(), /this filter\..*can't be saved yet/);
  assert.doesNotMatch(shown(), /You changed “/, 'only the filter asks');
  await press('Discard changes');
  assert.deepEqual(nav.went, [], 'back in the mix');
  await press('Edit');
  await press('fast');
  await press('‹ New name');
  await press('Keep changes and go back');
  await back();
  assert.match(shown(), /You changed “New name”/);
  await press('Save and go back');
  assert.equal(exprText(data.rulesets[0].entries[0].expr), 'slow OR blues AND fast');
  assert.deepEqual(nav.went, ['back']);
});

test('structures and blends ask too, new ones only once something was changed', async () => {
  await open('new', <StructureEditor />);
  await back();
  assert.deepEqual(nav.went, ['back']);
  nav.went = [];
  await type('Structure name', ' ');
  await back();
  assert.match(shown(), /It needs a name/);
  await press('Keep editing');
  await type('Structure name', 'Mine');
  await back();
  await press('Save and go back');
  assert.deepEqual(nav.went, ['back']);
  assert.equal(data.structures.length, 3);
  await go(() => ui.unmount());
  nav.went = [];
  await open('e', <BlendEditor />);
  await press('+', 2);
  await back();
  assert.match(shown(), /You changed “E”/);
  await press('Keep editing');
  await press('−', 2);
  await back();
  assert.deepEqual(nav.went, ['back'], 'moved there and back');
});

test('Tag songs and Set missing tempos show the playlist, and the filter is there again after', async (t) => {
  // No tempo known online.
  t.mock.method(globalThis, 'fetch', async () => new Response('{"content":[]}'));
  await open('b', <RulesetEditor />);
  await type('Mix name', 'New name');
  await press('Edit');
  await press('blues');
  await press('+ BPM range');
  await type('min', '100');
  assert.match(shown(), /0 of 1 songs fit \(before the bpm range\)/);
  assert.match(shown(), /0 of 1 songs fit\. 1 have no known tempo/);
  for (const name of ['Tag songs', 'Set missing tempos']) {
    await press(name);
    assert.deepEqual(nav.went, ['/bpm/p']);
    nav.went = [];
    await go(() => nav.focus(false));
    assert.equal(shown(), '', 'nothing covers the playlist screen');
    if (name === 'Tag songs') await go(() => data.setSongTag([track('1')], 'blues', true));
    else await go(() => setBpm('1', 120));
    await go(() => nav.focus(true));
    assert.match(shown(), /1 of 1 songs fit \(before the bpm range\)/);
    assert.doesNotMatch(shown(), /Save your changes/);
  }
  assert.match(shown(), /1 of 1 songs fit\./, 'the new tempo counts');
  assert.doesNotMatch(shown(), /no known tempo/);
  await back();
  assert.match(shown(), /You changed this filter/, 'still unsaved, also after the visit');
  await press('Keep changes and go back');
  await back();
  await press('Save and go back');
  assert.equal(data.rulesets[1].name, 'New name');
  assert.deepEqual(data.rulesets[1].entries[0].tags, ['slow', 'blues']);
  assert.equal(data.rulesets[1].entries[0].bpmMin, 100);
});

test('the song count of a filter in a mix follows tempos set on the playlist screen', async () => {
  store(KEYS.rulesets, [mix('a', { bpmMin: 100 })]);
  await setBpm('1', 90);
  await open('a', <RulesetEditor />);
  assert.match(textOf(ui.root), /0 of 1 songs fit/);
  await go(() => nav.focus(false));
  await go(() => setBpm('1', 120));
  await go(() => nav.focus(true));
  assert.match(textOf(ui.root), /1 of 1 songs fit/);
});

test('an editor opened by its web address waits for what is stored', async () => {
  for (const [id, screen, stock, field, name] of [
    ['a', <RulesetEditor key="r" />, KEYS.rulesets, 'Mix name', 'Mix a'],
    ['s', <StructureEditor key="s" />, KEYS.structures, 'Structure name', 'S'],
    ['e', <BlendEditor key="b" />, KEYS.blends, 'Blend name', 'E'],
  ] as const) {
    const before = device.store.get(stock);
    nav.id = id;
    nav.went = [];
    auth.client = { playlistTracks: async () => [track('1')] };
    let free = () => {};
    device.slowRead = { key: stock, until: new Promise<void>((r) => (free = r)) };
    await start(screen);
    const fields = () => ui.root.findAll((i) => (i.type as any) === 'TextInput' && i.props.placeholder === field);
    assert.equal(fields().length, 0, 'nothing to edit or save yet');
    await go(free);
    await go(() => new Promise((r) => setImmediate(r)));
    assert.equal(fields()[0].props.value, name);
    await back();
    assert.deepEqual(nav.went, ['back'], 'no question');
    assert.equal(device.store.get(stock), before);
    await go(() => ui.unmount());
  }
  await start();
});
