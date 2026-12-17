import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Box3, Object3D, Vector3 } from 'three';
import { findHumanoid } from '../src/renderer/view/humanoid.ts';
import { bodyJoints } from '../src/renderer/view/joints.ts';
import { Mannequin } from '../src/renderer/view/mannequin.ts';

/** A 1.8 m person in a T-pose. Each entry is a joint, its parent and its position. */
const PERSON: [string, string, number, number, number][] = [
  ['Hips', '', 0, 0.95, 0], ['Spine', 'Hips', 0, 1.05, 0], ['Chest', 'Spine', 0, 1.3, 0], ['Neck', 'Chest', 0, 1.52, 0], ['Head', 'Neck', 0, 1.62, 0],
  ...([['Left', 1], ['Right', -1]] as const).flatMap(([s, x]): [string, string, number, number, number][] => [
    [`${s}Arm`, 'Chest', 0.19 * x, 1.44, 0], [`${s}ForeArm`, `${s}Arm`, 0.46 * x, 1.44, 0], [`${s}Hand`, `${s}ForeArm`, 0.72 * x, 1.44, 0],
    [`${s}UpLeg`, 'Hips', 0.1 * x, 0.93, 0], [`${s}Leg`, `${s}UpLeg`, 0.1 * x, 0.5, 0], [`${s}Foot`, `${s}Leg`, 0.1 * x, 0.08, 0], [`${s}Toe`, `${s}Foot`, 0.1 * x, 0.02, 0.14],
  ]),
];

function person(scale: number) {
  const root = new Object3D();
  const bones = new Map<string, { bone: Bone; at: Vector3 }>();
  for (const [name, parent, x, y, z] of PERSON) {
    const bone = new Bone();
    bone.name = name;
    const at = new Vector3(x, y, z).multiplyScalar(scale);
    const above = bones.get(parent);
    bone.position.copy(at).sub(above?.at ?? new Vector3());
    (above?.bone ?? root).add(bone);
    bones.set(name, { bone, at });
  }
  root.updateMatrixWorld(true);
  return { root, bone: (name: string) => bones.get(name)!.bone };
}

for (const [unit, scale] of [['metres', 1], ['centimetres', 100]] as const) {
  test(`builds a person-sized body from a skeleton in ${unit}`, () => {
    const { root } = person(scale);
    const { object } = new Mannequin(findHumanoid(bodyJoints(root))!);
    const { position, skinWeight } = object.geometry.attributes;
    for (let i = 0; i < skinWeight.count; i++) {
      const total = skinWeight.getX(i) + skinWeight.getY(i) + skinWeight.getZ(i) + skinWeight.getW(i);
      assert.ok(Math.abs(total - 1) < 1e-5, `vertex ${i} is pulled with ${total}`);
    }
    assert.ok(position.array.every(Number.isFinite));
    const box = new Box3().setFromObject(object);
    const size = box.getSize(new Vector3()).divideScalar(scale);
    assert.ok(size.y > 1.7 && size.y < 1.9, `height ${size.y}`);
    assert.ok(Math.abs(box.min.y / scale) < 0.02, `soles at ${box.min.y / scale}`);
    assert.ok(Math.abs(box.min.x + box.max.x) / scale < 0.01, 'both sides match');
  });
}

test('the surface faces outwards', () => {
  const { object } = new Mannequin(findHumanoid(bodyJoints(person(1).root))!);
  const { position, normal } = object.geometry.attributes;
  const index = object.geometry.index!;
  let volume = 0;
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (let i = 0; i < index.count; i += 3) {
    [a, b, c].forEach((v, k) => v.fromBufferAttribute(position, index.getX(i + k)));
    volume += a.dot(b.cross(c)) / 6;
  }
  assert.ok(volume > 0.03 && volume < 0.15, `volume ${volume}`);
  assert.ok(normal.array.every(Number.isFinite));
});

test('moves with the skeleton', () => {
  const { root, bone } = person(1);
  const body = new Mannequin(findHumanoid(bodyJoints(root))!);
  const reach = () => new Box3().setFromObject(body.object).max.x;
  const before = reach();
  bone('LeftArm').rotation.z = -Math.PI / 2;
  root.updateMatrixWorld(true);
  body.object.computeBoundingBox();
  assert.ok(before > 0.75 && reach() < 0.4, `${before} then ${reach()}`);
});
