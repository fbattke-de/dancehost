/** The keyboard must not cover what you type (Keyboard.tsx, Sheet.tsx), and a typed play time counts. */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { KeyboardSpace, scrollBy } from '../src/components/Keyboard';
import { PlanTimeInput } from '../src/components/PlanTime';
import { Sheet } from '../src/components/Sheet';
import { Keyboard } from './stubs';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let ui: ReactTestRenderer;
const show = (el: React.ReactElement) => act(() => void (ui ? ui.update(el) : (ui = create(el))));
const keyboard = (y: number | null) => act(() => void Keyboard.move(y));
afterEach(() => {
  keyboard(null);
  if (ui) act(() => ui.unmount());
  ui = undefined as never;
});

const HEIGHT = 900;
/** The space a KeyboardSpace keeps free at the bottom. */
const spaceOf = (at: ReactTestInstance) => {
  const view = at.findAll((n) => (n.type as unknown) === 'View' && !!n.props.onLayout)[0];
  return Object.assign({}, ...view.props.style.flat().filter(Boolean)).paddingBottom;
};
const layOut = () =>
  act(() => {
    for (const s of ui.root.findAllByType(KeyboardSpace))
      s.findAll((n) => (n.type as unknown) === 'View' && !!n.props.onLayout)[0].props.onLayout({
        nativeEvent: { layout: { x: 0, y: 0, width: 400, height: HEIGHT } },
      });
  });

test('screens end where the keyboard starts, and get their space back', () => {
  show(<KeyboardSpace screens>x</KeyboardSpace>);
  layOut();
  assert.equal(spaceOf(ui.root), 0);
  keyboard(580);
  assert.equal(spaceOf(ui.root), 320);
  keyboard(620); // Another keyboard, for example for numbers.
  assert.equal(spaceOf(ui.root), 280);
  keyboard(null);
  assert.equal(spaceOf(ui.root), 0);
});

test('an open sheet moves up, the screen behind it stays', () => {
  const app = (open: boolean) => (
    <KeyboardSpace screens>
      {open ? (
        <Sheet visible onClose={() => undefined}>
          x
        </Sheet>
      ) : null}
    </KeyboardSpace>
  );
  show(app(false));
  show(app(true));
  layOut();
  keyboard(580);
  const [screens, sheet] = ui.root.findAllByType(KeyboardSpace);
  assert.equal(spaceOf(sheet), 320);
  assert.equal(spaceOf(screens), 0);
  show(app(false));
  assert.equal(spaceOf(ui.root), 320, 'the screen makes room again once the sheet is closed');
});

test('scrolls only as far as the field needs', () => {
  const view = { y: 100, height: 400 };
  assert.equal(scrollBy({ y: 200, height: 40 }, view), 0);
  assert.equal(scrollBy({ y: 600, height: 40 }, view), 152);
  assert.equal(scrollBy({ y: 50, height: 40 }, view), -62);
  assert.equal(scrollBy({ y: 300, height: 900 }, view), 188, 'a field that is too tall: its start');
});

const field = () => ui.root.findAll((n) => (n.type as unknown) === 'TextInput')[0];
const type = (t: string) => act(() => field().props.onChangeText(t));

test('a typed play time counts when the sheet closes without leaving the field', () => {
  const got: number[] = [];
  const input = <PlanTimeInput value={90 * 60_000} onChange={(ms) => got.push(ms)} />;
  show(input);
  type('2:15');
  assert.deepEqual(got, [], 'not while typing: a party picks new songs for it');
  show(<></>);
  assert.deepEqual(got, [135 * 60_000]);
});

test('in the form for a new plan the play time counts while typing, and + adds to it', () => {
  let value = 90 * 60_000;
  const set = (ms: number) => void (value = ms);
  show(<PlanTimeInput live value={value} onChange={set} />);
  type('2:00');
  assert.equal(value, 120 * 60_000);
  show(<PlanTimeInput live value={value} onChange={set} />);
  assert.equal(field().props.value, '2:00');
  const plus = ui.root.findAll((n) => n.props.title === '+30m' && typeof n.props.onPress === 'function')[0];
  act(() => plus.props.onPress());
  assert.equal(value, 150 * 60_000);
});
