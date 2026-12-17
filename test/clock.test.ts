import assert from 'node:assert/strict';
import test from 'node:test';
import { clock } from '../src/renderer/view/sound.ts';

test('formats times', () => {
  assert.deepEqual([0, 0.875, 4.04, 59.96, 125.3].map((s) => clock(s, true)), ['0:00.0', '0:00.9', '0:04.0', '1:00.0', '2:05.3']);
  assert.deepEqual([9.6, 59.6, 125.3].map((s) => clock(s)), ['0:10', '1:00', '2:05']);
});
