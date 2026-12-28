import assert from 'node:assert/strict';
import test from 'node:test';
import { Object3D } from 'three';
import { metresPerUnit } from '../src/renderer/view/load.ts';

test('FBX units are read from the file, and formats without units say so', () => {
  const fbx = new Object3D();
  assert.equal(metresPerUnit(fbx, 'fbx'), undefined);
  fbx.userData.unitScaleFactor = 1;
  assert.equal(metresPerUnit(fbx, 'fbx'), 0.01);
  fbx.userData.unitScaleFactor = 100;
  assert.equal(metresPerUnit(fbx, 'fbx'), 1);
  assert.equal(metresPerUnit(new Object3D(), 'glb'), 1);
  assert.equal(metresPerUnit(new Object3D(), 'obj'), undefined);
});
