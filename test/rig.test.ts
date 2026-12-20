import assert from 'node:assert/strict';
import test from 'node:test';
import { AnimationClip, Bone, BoxGeometry, Group, Mesh, VectorKeyframeTrack } from 'three';
import { Rig } from '../src/renderer/view/rig.ts';

test('the floor stays under a model whose bones are all at the bottom', () => {
  // A tank: its only bones are the track links along the ground, and the hull and turret stand 4 m tall above them.
  const root = new Group();
  for (let i = 0; i < 4; i++) {
    const link = new Bone();
    link.name = `Link_${i}`;
    link.position.set(i - 1.5, 0.05, 0);
    root.add(link);
  }
  const hull = new Mesh(new BoxGeometry(4, 4, 8));
  hull.position.y = 2;
  root.add(hull);
  // One link rolls up over the top of the track.
  const clip = new AnimationClip('Drive', 1, [new VectorKeyframeTrack('Link_0.position', [0, 1], [-1.5, 0.05, 0, -1.5, 1.2, 0])]);
  const rig = new Rig({ root, clips: [clip], bonesOnly: false, missing: [] });
  rig.play(0);

  const box = rig.bounds();
  assert.ok(Math.abs(box.min.y) < 1e-6, `the floor is at ${box.min.y}, not under the tank at 0`);
  assert.ok(box.max.y >= 4 - 1e-6, `the top is at ${box.max.y}, below the turret at 4`);
});
