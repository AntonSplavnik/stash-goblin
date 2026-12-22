import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Group, Mesh, type Object3D, Vector3 } from 'three';
import { dropCollision, isCollisionName } from '../src/renderer/view/collision.ts';

const named = <T extends Object3D>(o: T, name: string): T => Object.assign(o, { name });
const box = (name: string) => named(new Mesh(new BoxGeometry()), name);
const meshes = (root: Object3D) => {
  const names: string[] = [];
  root.traverse((o) => (o as Mesh).isMesh && names.push(o.name));
  return names;
};

test('knows the names engines use for shapes they never draw', () => {
  for (const name of ['Wall collision 1-convcolonly', 'Wall-colonly', 'Wall-colonly.001', 'Floor-navmesh', 'Wall-occonly', 'UCX_Wall_01', 'UBX_Crate']) {
    assert.ok(isCollisionName(name), name);
  }
  // Godot draws -col and -convcol meshes, and only adds a collision shape to them.
  for (const name of ['Wall', 'Wall-col', 'Wall-convcol', 'Collision course sign', 'colonly', 'Ducx_Wall']) {
    assert.ok(!isCollisionName(name), name);
  }
});

test('takes collision shapes out of a model and leaves the rest', () => {
  const root = new Group();
  const arm = box('Gate Arm');
  arm.add(box('Gate Arm collision-convcolonly'));
  const split = named(new Group(), 'Post-colonly');
  split.add(box('Post_1'), box('Post_2'));
  // three changes the names, and keeps the one in the file here.
  const renamed = box('Wall_collision');
  renamed.userData.name = 'Wall collision-colonly.001';
  root.add(arm, split, renamed);
  dropCollision(root);
  assert.deepEqual(meshes(root), ['Gate Arm']);
});

test('keeps what hangs from a collision shape in its place', () => {
  const root = new Group();
  const shape = box('Wall-colonly');
  shape.position.x = 2;
  const sign = box('Sign');
  sign.position.x = 1;
  shape.add(sign);
  root.add(shape);
  dropCollision(root);
  assert.deepEqual(meshes(root), ['Sign']);
  assert.equal(sign.getWorldPosition(new Vector3()).x, 3);
});

test('shows collision shapes when the file has nothing else', () => {
  const root = new Group();
  root.add(box('UCX_Wall'));
  dropCollision(root);
  assert.deepEqual(meshes(root), ['UCX_Wall']);
});
