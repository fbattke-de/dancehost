import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { Track } from '../src/engine/types';
import { bpmOf, ensureBpm, isManualBpm, setBpm, useBpm } from '../src/lib/bpm';
import { device, resetDevice } from './stubs';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

/** Tempo of a song by id; anything else is unknown to that service. */
let recco: (id: string) => number | undefined;
let deezer: (isrc: string) => number | undefined;
/** ReccoBeats answers the next n requests with an error. */
let down = 0;
let sent: string[] = [];
let now = 1_800_000_000_000;
let n = 0;

const songs = (count: number): Track[] =>
  Array.from({ length: count }, () => {
    const id = `t${++n}`;
    return { id, uri: `spotify:track:${id}`, name: id, artists: ['A'], durationMs: 200_000, isrc: `I${id}` } as Track;
  });
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
/** Lets ms pass in small steps, so waits that start meanwhile also end. */
const pass = async (ms: number) => {
  await settle();
  for (let t = 0; t < ms; t += 50) {
    mock.timers.tick(50);
    await settle();
  }
};
const asked = () => sent.filter((s) => s.startsWith('recco')).map((s) => s.slice(6).split(',').length);

beforeEach(() => {
  mock.timers.reset();
  now += 3600_000; // past any wait after a failure in the test before
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  resetDevice();
  sent = [];
  down = 0;
  recco = () => 120;
  deezer = () => undefined;
  globalThis.fetch = (async (input: any) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.deezer.com') {
      const isrc = url.pathname.split(':')[1];
      sent.push(`deezer ${isrc}`);
      return new Response(JSON.stringify({ bpm: deezer(isrc) ?? 0 }));
    }
    const ids = url.searchParams.get('ids')!.split(',');
    sent.push(`recco ${ids.join(',')}`);
    if (down > 0) {
      down--;
      return new Response('', { status: 503 });
    }
    const content = ids.flatMap((id) => (recco(id) ? [{ href: `https://x/track/${id}`, tempo: recco(id) }] : []));
    return new Response(JSON.stringify({ content }));
  }) as typeof fetch;
});

/** Shows the songs' tempos on a screen, as the party list does. */
async function show(tracks: Track[]) {
  const seen: Record<string, number | null> = {};
  const Row = ({ t }: { t: Track }) => {
    seen[t.id] = useBpm(t, true);
    return null;
  };
  let r!: ReactTestRenderer;
  await act(async () => {
    r = create(
      <>
        {tracks.map((t) => (
          <Row key={t.id} t={t} />
        ))}
      </>,
    );
  });
  return { seen, wait: (ms: number) => act(() => pass(ms)), close: () => act(async () => r.unmount()) };
}

test('songs on screen: looked up together, 20 at a time, and shown rounded', async () => {
  recco = () => 119.6;
  const list = songs(45);
  const ui = await show(list);
  await ui.wait(100);
  assert.deepEqual(asked(), []);
  await ui.wait(1500);
  assert.deepEqual(asked(), [20, 20, 5]);
  assert.ok(list.every((t) => ui.seen[t.id] === 120));
  await ui.close();
  await (await show(list)).close();
  await pass(1000);
  assert.equal(asked().length, 3, 'known songs are not asked for again');
});

test('songs on screen: one failed request, then nothing for five minutes', async () => {
  down = 1;
  const ui = await show(songs(3));
  await ui.wait(10_000);
  assert.deepEqual(asked(), [3]);
  await ui.close();
  const second = await show(songs(2));
  await second.wait(1000);
  assert.equal(asked().length, 1);
  await second.close();
  await pass(5 * 60_000);
  const third = await show(songs(2));
  await third.wait(1000);
  assert.deepEqual(asked(), [3, 2]);
  await third.close();
});

test('songs of a mix: up to three attempts, with progress', async () => {
  down = 2;
  const list = songs(25);
  const progress: string[] = [];
  const done = ensureBpm([...list, list[0]], (d, t) => progress.push(`${d}/${t}`));
  await pass(6000);
  await done;
  assert.deepEqual(asked(), [20, 20, 20, 5]);
  assert.deepEqual(progress, ['0/25', '20/25', '25/25']);
  assert.ok(list.every((t) => bpmOf(t.id) === 120));
});

test('songs of a mix: gives up after three attempts, and nothing is stored as unknown', async () => {
  down = 99;
  const list = songs(25);
  const done = ensureBpm(list);
  await pass(6000);
  await done;
  assert.deepEqual(asked(), [20, 20, 20]);
  assert.equal(bpmOf(list[0].id), undefined);
  await ensureBpm(list);
  assert.equal(asked().length, 3);
});

for (const way of ['screen', 'mix'] as const) {
  const lookUp = async (list: Track[]) => {
    if (way === 'mix') {
      const done = ensureBpm(list);
      await pass(3000);
      await done;
    } else {
      const ui = await show(list);
      await ui.wait(3000);
      await ui.close();
    }
  };

  test(`${way}: phones ask Deezer for the rest, and unknown songs are asked again after two weeks`, async () => {
    const [a, b, c] = songs(3);
    recco = (id) => (id === a.id ? 100 : undefined);
    deezer = (isrc) => (isrc === b.isrc ? 90 : undefined);
    await lookUp([a, b, c]);
    assert.deepEqual(
      [a, b, c].map((t) => bpmOf(t.id)),
      [100, 90, null],
    );
    assert.deepEqual(sent.slice(1), [`deezer ${b.isrc}`, `deezer ${c.isrc}`]);
    sent = [];
    await lookUp([a, b, c]);
    assert.deepEqual(sent, []);
    now += 15 * 24 * 3600_000;
    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
    await lookUp([a, b, c]);
    assert.equal(sent[0], `recco ${c.id}`);
  });

  test(`${way}: the web version doesn't ask Deezer`, async () => {
    device.os = 'web';
    recco = () => undefined;
    const [a] = songs(1);
    await lookUp([a]);
    assert.equal(bpmOf(a.id), null);
    assert.deepEqual(asked(), [1]);
    assert.equal(sent.length, 1);
  });

  test(`${way}: a tempo set by hand stays`, async () => {
    const [a] = songs(1);
    await setBpm(a.id, 77);
    await lookUp([a]);
    assert.equal(bpmOf(a.id), 77);
    assert.ok(isManualBpm(a.id));
    assert.deepEqual(sent, []);
  });
}
