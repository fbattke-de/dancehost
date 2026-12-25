import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { TempoPanel } from '../src/components/TempoPanel';
import type { Track } from '../src/engine/types';
import { bpmOf, ensureBpm } from '../src/lib/bpm';
import { DataContext } from '../src/state/data';
import { device, resetDevice } from './stubs';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let n = 0;
let track: Track;
let ui: ReactTestRenderer;

const textOf = (i: ReactTestInstance | string): string => (typeof i === 'string' ? i : i.children.map(textOf).join(''));
const buttons = () => ui.root.findAll((i) => (i.type as any) === 'Pressable');
const pad = () => buttons().find((b) => /taps|at least 4/.test(textOf(b)))!;
const button = (start: string) => buttons().find((b) => textOf(b).startsWith(start));
const press = (start: string) => act(async () => button(start)!.props.onPress());
/** Taps the pad so many times, one tap every ms. */
const tap = async (times: number, ms: number) => {
  for (let i = 0; i < times; i++) {
    mock.timers.tick(ms);
    await act(async () => (pad().props.onPressIn ?? pad().props.onPress)());
  }
};
const BPM_70 = 60000 / 70;
const BPM_140 = 60000 / 140;

/** Opens the panel on a song with an online tempo of 140. */
async function open(os: typeof device.os) {
  device.os = os;
  const id = `p${++n}`;
  track = { id, uri: `spotify:track:${id}`, name: id, artists: ['A'], durationMs: 200_000 } as Track;
  await ensureBpm([track]);
  await act(async () => {
    ui = create(
      <DataContext.Provider value={{ tagCatalog: [], tagsOf: () => [] } as any}>
        <TempoPanel track={track} playing={false} next onDone={() => {}} onCancel={() => {}} />
      </DataContext.Provider>,
    );
  });
}

beforeEach(() => {
  resetDevice();
  mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  globalThis.fetch = (async (input: any) => {
    const ids = new URL(String(input)).searchParams.get('ids')!.split(',');
    return new Response(JSON.stringify({ content: ids.map((id) => ({ href: `https://x/track/${id}`, tempo: 140 })) }));
  }) as typeof fetch;
});
afterEach(async () => {
  await act(async () => ui.unmount());
  mock.timers.reset();
});

for (const os of ['android', 'ios', 'web'] as const) {
  test(`${os}: ½ on the online tempo doesn't halve the taps that follow`, async () => {
    await open(os);
    await press('½');
    assert.match(textOf(pad()), /^70 bpm/);
    assert.ok(button('Use 70'));
    await tap(1, BPM_70);
    assert.match(textOf(pad()), /^Tap here on the beat/);
    await tap(4, BPM_70);
    assert.match(textOf(pad()), /^70 bpm/);
    await press('Use 70');
    assert.equal(bpmOf(track.id), 70);
  });
}

test('½ and ×2 change the tapped tempo, also while tapping goes on', async () => {
  await open('android');
  await tap(5, BPM_140);
  assert.match(textOf(pad()), /^140 bpm/);
  await press('½');
  assert.match(textOf(pad()), /^70 bpm/);
  await tap(2, BPM_140);
  assert.match(textOf(pad()), /^70 bpm/);
  await press('×2');
  assert.match(textOf(pad()), /^280 bpm/);
});

test('tapping again after a pause starts without the ½ chosen before', async () => {
  await open('android');
  await tap(5, BPM_140);
  await press('½');
  mock.timers.tick(3000);
  await tap(5, BPM_70);
  assert.match(textOf(pad()), /^70 bpm/);
  assert.ok(button('Use 70'));
});
