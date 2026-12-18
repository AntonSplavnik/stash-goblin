import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Group, Matrix4, type Object3D, Quaternion, Vector3 } from 'three';
import { findHumanoid } from '../src/renderer/view/humanoid.ts';
import { bodyJoints } from '../src/renderer/view/joints.ts';
import { Character, Retarget } from '../src/renderer/view/retarget.ts';

type Joint = [name: string, parent: string, x: number, y: number, z: number];

/** An animation's skeleton: a T-pose in centimetres, three spine joints, bones with no turn of their own. */
const MOCAP: Joint[] = [
  ['Hips', '', 0, 95, 0], ['Spine', 'Hips', 0, 105, 0], ['Spine1', 'Spine', 0, 118, 0], ['Spine2', 'Spine1', 0, 132, 0],
  ['Neck', 'Spine2', 0, 152, 0], ['Head', 'Neck', 0, 162, 0],
  ...([['Left', 1], ['Right', -1]] as const).flatMap(([s, x]): Joint[] => [
    [`${s}Shoulder`, 'Spine2', 5 * x, 145, 0], [`${s}Arm`, `${s}Shoulder`, 19 * x, 144, 0], [`${s}ForeArm`, `${s}Arm`, 46 * x, 144, 0],
    [`${s}Hand`, `${s}ForeArm`, 72 * x, 144, 0],
    [`${s}UpLeg`, 'Hips', 10 * x, 93, 0], [`${s}Leg`, `${s}UpLeg`, 10 * x, 50, 0], [`${s}Foot`, `${s}Leg`, 10 * x, 8, 0], [`${s}Toe`, `${s}Foot`, 10 * x, 2, 14],
  ]),
];

/** One of your own characters: an A-pose in metres, short and stocky, named the way Blender does, with one spine joint. */
const OWN: Joint[] = [
  ['hips', 'root', 0, 0.5, 0], ['chest', 'hips', 0, 0.75, 0], ['neck', 'chest', 0, 1.0, 0.02], ['head', 'neck', 0, 1.1, 0.02],
  ...([['L', 1], ['R', -1]] as const).flatMap(([s, x]): Joint[] => [
    [`upper_arm.${s}`, 'chest', 0.2 * x, 0.95, 0], [`forearm.${s}`, `upper_arm.${s}`, 0.35 * x, 0.8, 0], [`hand.${s}`, `forearm.${s}`, 0.48 * x, 0.66, 0.03],
    [`thigh.${s}`, 'hips', 0.12 * x, 0.48, 0], [`shin.${s}`, `thigh.${s}`, 0.13 * x, 0.26, 0.01], [`foot.${s}`, `shin.${s}`, 0.13 * x, 0.05, 0],
  ]),
];

/** Builds a skeleton. With `aimed`, each bone's own Y axis points at its first child, as in Blender, with a little roll. */
function skeleton(joints: Joint[], aimed: boolean) {
  const root = new Group();
  const bones = new Map<string, Bone>();
  const at = new Map(joints.map(([name, , x, y, z]) => [name, new Vector3(x, y, z)]));
  const worlds = new Map<string, Matrix4>();
  for (const [name, parent] of joints) {
    const bone = new Bone();
    bone.name = name;
    const child = joints.find((j) => j[1] === name);
    const turn = new Quaternion();
    if (aimed && child) {
      turn.setFromUnitVectors(new Vector3(0, 1, 0), at.get(child[0])!.clone().sub(at.get(name)!).normalize());
      turn.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.3));
    } else if (aimed) turn.copy(new Quaternion().setFromRotationMatrix(worlds.get(parent)!));
    const world = new Matrix4().compose(at.get(name)!, turn, new Vector3(1, 1, 1));
    worlds.set(name, world);
    const above = worlds.get(parent);
    new Matrix4().multiplyMatrices(above ? above.clone().invert() : new Matrix4(), world).decompose(bone.position, bone.quaternion, bone.scale);
    (bones.get(parent) ?? root).add(bone);
    bones.set(name, bone);
  }
  root.updateMatrixWorld(true);
  return { root, bone: (name: string) => bones.get(name)! };
}

const position = (o: Object3D) => new Vector3().setFromMatrixPosition(o.matrixWorld);
const direction = (from: Object3D, to: Object3D) => position(to).sub(position(from)).normalize();

/** The animation in a model space, and the character added next to it, as the preview does. */
function scene() {
  const mocap = skeleton(MOCAP, false);
  const space = new Group();
  space.add(mocap.root);
  space.updateMatrixWorld(true);
  const rest = new Map(bodyJoints(mocap.root).map((j) => [j, j.matrixWorld.clone()]));
  const source = findHumanoid(bodyJoints(mocap.root))!;

  // The character is saved facing sideways, inside a root that's turned, as glTF files from Blender often are.
  const own = skeleton(OWN, true);
  const turned = new Group();
  turned.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
  turned.add(own.root);
  const character = Character.from(turned)!;
  const retarget = new Retarget(character, source, (j) => rest.get(j)!);
  space.add(character.object);
  return { mocap, own, space, retarget, character };
}

const LIMBS: [string, string, string, string][] = [
  ['LeftArm', 'LeftForeArm', 'upper_arm.L', 'forearm.L'], ['LeftForeArm', 'LeftHand', 'forearm.L', 'hand.L'],
  ['RightArm', 'RightForeArm', 'upper_arm.R', 'forearm.R'], ['RightForeArm', 'RightHand', 'forearm.R', 'hand.R'],
  ['LeftUpLeg', 'LeftLeg', 'thigh.L', 'shin.L'], ['LeftLeg', 'LeftFoot', 'shin.L', 'foot.L'],
  ['RightUpLeg', 'RightLeg', 'thigh.R', 'shin.R'], ['Spine2', 'Neck', 'chest', 'neck'], ['Neck', 'Head', 'neck', 'head'],
];

function assertSamePose({ mocap, own }: ReturnType<typeof scene>) {
  for (const [a, b, c, d] of LIMBS) {
    const angle = direction(mocap.bone(a), mocap.bone(b)).angleTo(direction(own.bone(c), own.bone(d)));
    assert.ok(angle < 0.02, `${c} is ${((angle * 180) / Math.PI).toFixed(1)}° away from ${a}`);
  }
  assert.ok(position(own.bone('hips')).distanceTo(position(mocap.bone('Hips'))) < 0.01, 'the hips are where the animation puts them');
}

test('finds the body in a character, and nothing in a prop', () => {
  assert.ok(Character.from(skeleton(OWN, true).root));
  assert.equal(Character.from(new Group()), null);
});

test('stands the character in the resting pose of the animation, at its size and facing its way', () => {
  const s = scene();
  s.retarget.update(s.space);
  assertSamePose(s);
  // Legs as long as the animation's, so the feet reach the same floor.
  const sole = position(s.own.bone('foot.L')).y;
  assert.ok(Math.abs(sole - 8) < 3, `the foot is at ${sole.toFixed(1)}, not 8`);
});

test('follows the animation as it moves, including where the hips go', () => {
  const s = scene();
  const { bone } = s.mocap;
  const turn = (name: string, x: number, y: number, z: number) => bone(name).quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(x, y, z).normalize(), 1));
  turn('Hips', 0, 1, 0.2);
  bone('Hips').position.add(new Vector3(30, -20, 45));
  turn('Spine1', 1, 0, 0);
  turn('LeftArm', 0, 0.3, -1);
  turn('LeftForeArm', 0, 1, 0);
  turn('RightArm', 1, 0, 1);
  turn('LeftUpLeg', 1, 0, 0);
  turn('LeftLeg', -1, 0, 0);
  turn('Neck', 0, 1, 0);
  s.space.rotation.y = 0.7;
  s.space.position.set(5, 0, 3);
  s.space.updateMatrixWorld(true);
  s.retarget.update(s.space);
  assertSamePose(s);
});

test('lets go of the character in its own resting pose', () => {
  const s = scene();
  const before = s.own.bone('forearm.L').quaternion.clone();
  s.retarget.update(s.space);
  assert.ok(s.own.bone('forearm.L').quaternion.angleTo(before) > 0.1);
  s.retarget.detach();
  assert.ok(s.own.bone('forearm.L').quaternion.angleTo(before) < 1e-6);
  assert.equal(s.character.object.parent, null);
});
