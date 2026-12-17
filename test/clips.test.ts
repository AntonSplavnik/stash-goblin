import assert from 'node:assert/strict';
import test from 'node:test';
import { AnimationClip } from 'three';
import { firstClip, idleClip } from '../src/renderer/view/clips.ts';

const clips = (...list: [string, number][]) => list.map(([name, seconds]) => new AnimationClip(name, seconds, []));

test('opens with the plain idle, not a still pose or a variation', () => {
  const akm = clips(['AKM Fire', 0.417], ['AKM Idle Slide', 0.042], ['NAKM Idle Long Look', 2], ['NAKM Idle', 0.875]);
  assert.equal(firstClip(akm), 3);
});

test('without an idle, opens with the first clip that moves', () => {
  const door = clips(['Frame', 0.02], ['Open', 1], ['Close', 1]);
  assert.equal(firstClip(door), 1);
  assert.equal(idleClip(door), -1);
});

test('copes with nothing but still poses', () => {
  assert.equal(firstClip(clips(['Pose A', 0], ['Pose B', 0])), 0);
});
