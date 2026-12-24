import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numberedName } from './names';

test('copies get the next free number', () => {
  assert.equal(numberedName('Party', ['Party']), 'Party (2)');
  assert.equal(numberedName('Party', ['Party', 'Party (2)']), 'Party (3)');
  assert.equal(numberedName('Party (2)', ['Party', 'Party (2)']), 'Party (3)');
  assert.equal(numberedName('Party', ['Party', 'Party (3)']), 'Party (2)');
  assert.equal(numberedName('Party', ['party (2)']), 'Party (3)');
  assert.equal(numberedName('(2)', []), '(2) (2)');
});
