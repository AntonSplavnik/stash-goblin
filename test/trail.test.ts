import assert from 'node:assert/strict';
import test from 'node:test';
import { Trail } from '../src/renderer/ui/trail.ts';

const trail = (...places: string[]) => {
  const t = new Trail(places[0], (a: string, b: string) => a === b);
  for (const place of places.slice(1)) t.visit(place);
  return t;
};

test('back and forward step through the places, and stop at the ends', () => {
  const t = trail('a', 'b', 'c');
  assert.equal(t.can(1), false);
  assert.deepEqual([t.go(-1), t.go(-1), t.go(-1)], ['b', 'a', 'a']);
  assert.equal(t.can(-1), false);
  assert.deepEqual([t.go(1), t.go(1), t.go(1)], ['b', 'c', 'c']);
});

test('a new place ends the way forward, and the same place again is no step', () => {
  const t = trail('a', 'b', 'c');
  t.go(-1);
  t.visit('b');
  assert.equal(t.can(1), true);
  t.visit('d');
  assert.equal(t.can(1), false);
  assert.deepEqual([t.go(-1), t.go(-1)], ['b', 'a']);
});

test('typing is one step, and none if it’s deleted again', () => {
  const t = trail('', 's');
  t.visit('sw', true);
  t.visit('sword', true);
  assert.equal(t.go(-1), '');
  t.go(1);
  t.visit('', true);
  assert.equal(t.now, '');
  assert.equal(t.can(-1), false);
  assert.equal(t.can(1), false);
});

test('places can move or go away, but never the one you’re at', () => {
  const t = trail('a', 'x', 'a', 'b', 'c');
  t.go(-1);
  t.change((p) => (p === 'x' || p === 'b' ? null : p.toUpperCase()));
  assert.equal(t.now, 'b');
  assert.equal(t.go(1), 'C');
  assert.deepEqual([t.go(-1), t.go(-1)], ['b', 'A']);
  assert.equal(t.can(-1), false);
});

test('you stay where you are when the places around you turn out the same', () => {
  const t = trail('a', 'x', 'a', 'b');
  t.go(-1);
  t.change((p) => (p === 'x' ? null : p));
  assert.equal(t.now, 'a');
  assert.equal(t.can(-1), false);
  assert.equal(t.go(1), 'b');
});
