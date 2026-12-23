import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Group, Mesh, Object3D, Vector3 } from 'three';
import { findPieces, MovingPiece, StatePiece } from '../src/renderer/view/pieces.ts';

type V = [number, number, number];

/** A box from corner to corner, around a pivot. */
function part(name: string, pivot: V, min: V, max: V, ...children: Object3D[]): Mesh {
  const size = max.map((v, i) => v - min[i]) as V;
  const middle = max.map((v, i) => (v + min[i]) / 2) as V;
  const mesh = new Mesh(new BoxGeometry(...size).translate(...middle));
  mesh.name = name;
  mesh.position.set(...pivot);
  if (children.length) mesh.add(...children);
  return mesh;
}

function node(name: string, pivot: V, ...children: Object3D[]): Object3D {
  const o = new Object3D();
  o.name = name;
  o.position.set(...pivot);
  return o.add(...children);
}

const model = (...children: Object3D[]) => new Group().add(...children);

/** "turn y 0 -90", in degrees or metres around or along the positive axis. */
function motions(root: Object3D): Record<string, string> {
  const found: Record<string, string> = {};
  for (const piece of findPieces(root)) {
    if (piece instanceof StatePiece) found[piece.name] = piece.states.join('/');
    if (!(piece instanceof MovingPiece)) continue;
    const { kind, axis, min, max } = piece.motion;
    const a = (['x', 'y', 'z'] as const).find((c) => axis[c])!;
    const show = (v: number) => Number((v * axis[a] * (kind === 'slide' ? 1 : 180 / Math.PI)).toFixed(kind === 'slide' ? 2 : 0)) || 0;
    found[piece.name] = `${kind} ${a} ${show(min)} ${show(max)}`;
  }
  return found;
}

test('doors open towards the side their hinge is on, and handles press down', () => {
  const handle = part('Metal Door Handle', [1.19, 1.09, -0.031], [-0.125, -0.011, -0.081], [0.012, 0.011, 0.081]);
  const leaf = part('Metal Door Leaf', [0.045, 0, 0.11], [-0.008, 0.012, -0.074], [1.305, 2.25, 0.012], handle);
  assert.deepEqual(motions(model(part('Metal Door', [0, 0, 0], [-0.05, 0, -0.112], [1.45, 2.35, 0.112], leaf))), {
    'Metal Door Leaf': 'turn y 0 -90',
    'Metal Door Handle': 'turn z 0 35',
  });
});

test('a door may have its pivot on the floor below it, with a dial of its own', () => {
  const dial = part('Safe Dial', [0.153, 0.33, -0.004], [-0.052, -0.052, 0.011], [0.052, 0.052, 0.046]);
  const door = part('Safe Door', [-0.183, 0, 0.238], [-0.009, 0.083, -0.076], [0.359, 0.497, 0.031], dial);
  assert.deepEqual(motions(model(part('Safe', [0, 0, 0], [-0.225, 0, -0.22], [0.225, 0.54, 0.22], door))), {
    'Safe Door': 'turn y 0 -90',
    'Safe Dial': 'spin z 0 360',
  });
});

test('car doors open outwards on both sides', () => {
  const doors = [
    part('Front door L', [-1.18, 1, 0.95], [-0.04, -0.15, -0.97], [0.26, 1.1, 0.03]), part('Front door R', [1.18, 1, 0.95], [-0.26, -0.15, -0.97], [0.04, 1.1, 0.03]),
    part('Rear door L', [-1.18, 1, -1.03], [-0.04, -0.15, -0.03], [0.26, 1.1, 0.94]),
  ];
  assert.deepEqual(motions(model(part('Hull', [0, 0, 0], [-1.2, 0.4, -2.6], [1.2, 2.4, 2.6]), ...doors)), {
    'Front door L': 'turn y 0 90', 'Front door R': 'turn y 0 -90', 'Rear door L': 'turn y 0 -90',
  });
});

test('a door hung from its top corner lifts, away from a body that long blades make look wide', () => {
  const door = part('Pilot door', [-0.419, 3.08, 0.86], [-0.211, -1.343, -0.001], [0.048, 0.002, 1.242]);
  const body = part('Fuselage', [0, 0, 0], [-7, 1, -9], [7, 4, 5]);
  assert.deepEqual(motions(model(body, door)), { 'Pilot door': 'turn z 0 -90' });
});

test('a door on a rail slides along it', () => {
  const door = part('Cabin door L', [1.2, 1.3, 0.86], [-0.106, -0.71, -1.96], [0.052, 0.704, 0]);
  const rail = part('Door rail L', [1.12, 2.03, -1.05], [-0.065, -0.02, -1.93], [0.035, 0.025, 1.93]);
  assert.deepEqual(motions(model(part('Hull', [0, 0, 0], [-1.2, 0.3, -9], [1.2, 3, 5]), rail, door)), { 'Cabin door L': 'slide z 0 -1.88' });
});

test('lids lift, also when the pivot is in the corner between two of them', () => {
  const lids = [
    part('Dumpster Lid Left', [0, 1.312, -0.62], [-0.932, -0.269, -0.012], [-0.006, 0.014, 1.305]),
    part('Dumpster Lid Right', [0, 1.312, -0.62], [0.006, -0.269, -0.012], [0.932, 0.014, 1.305]),
  ];
  assert.deepEqual(motions(model(part('Dumpster', [0, 0, 0], [-1.07, 0, -0.645], [1.07, 1.29, 0.645], ...lids))), {
    'Dumpster Lid Left': 'turn x 0 -100', 'Dumpster Lid Right': 'turn x 0 -100',
  });
});

test('drawers pull out and push buttons go in', () => {
  const drawer = part('Drawer 1', [0, 1.14, 0.33], [-0.19, -0.153, -0.46], [0.19, 0.153, 0.046]);
  assert.deepEqual(motions(model(part('Filing Cabinet', [0, 0, 0], [-0.2, 0, -0.33], [0.2, 1.325, 0.34], drawer))), { 'Drawer 1': 'slide z 0 0.33' });
  const button = part('Alarm Push Button', [0, -0.018, 0.055], [-0.03, -0.03, 0.013], [0.03, 0.03, 0.037]);
  const alarm = model(part('Alarm Button', [0, 0, 0], [-0.11, -0.18, -0.007], [0.11, 0.322, 0.067], button));
  assert.deepEqual(motions(alarm), { 'Alarm Push Button': 'slide z 0 -0.01' });
  assert.equal((findPieces(alarm)[0] as MovingPiece).motion.springs, true);
});

test('levers are thrown over to the other side', () => {
  const lever = part('Switch Lever', [0, 0, 0.055], [-0.006, -0.027, -0.003], [0.006, 0.004, 0.034]);
  const small = part('Light Switch', [0, 0, 0], [-0.055, -0.08, -0.008], [0.055, 0.28, 0.05], lever);
  assert.deepEqual(motions(model(small)), { 'Switch Lever': 'turn x 0 -73' });
  const main = part('Main Lever', [0.241, 0.06, 0.065], [-0.006, -0.012, -0.013], [0.04, 0.155, 0.021]);
  assert.deepEqual(motions(model(part('Fuse Box', [0, 0, 0], [-0.22, -0.34, -0.005], [0.24, 0.547, 0.168], main))), { 'Main Lever': 'turn x 0 155' });
});

test('wheels steer and roll, and the parts of a rotor turn as one', () => {
  const body = part('Hull', [0, 0, 0], [-1, 0.5, -3], [1, 2, 3]);
  const wheel = part('Front wheel L', [0, 0, 0], [-0.25, -0.57, -0.57], [0.17, 0.57, 0.57]);
  const blades = part('Rotor blades', [0, 0, 0], [-4, -0.1, -4], [4, 0.1, 4]);
  const rotor = node('Main rotor', [0, 2.7, 0], part('Rotor', [0, 0, 0], [-0.6, -0.3, -0.6], [0.6, 0.15, 0.6]), blades);
  assert.deepEqual(motions(model(body, node('Steer L', [-1, 0.57, 1.8], wheel), rotor)), {
    'Steer L': 'turn y -35 35', 'Front wheel L': 'spin x 0 360', 'Main rotor': 'spin y 0 360',
  });
});

test('a node around a piece of the same kind is the same piece', () => {
  const door = node('Door', [-0.5, 0, 0.5], part('Door_mesh', [0, 0, 0], [0, 0, -0.05], [1, 2, 0]));
  assert.deepEqual(motions(model(part('Frame', [0, 0, 0], [-0.6, 0, -0.5], [0.6, 2.1, 0.5]), door)), { Door: 'turn y 0 -90' });
});

test('names that only mention a piece are left alone', () => {
  const others = ['Door gun L', 'Door frame', 'Hatchet', 'Gunner window L', 'Steering column', 'Turret shell'];
  const parts = others.map((name) => part(name, [0, 0, 1], [0, 0, -0.05], [1, 2, 0.05]));
  assert.deepEqual(motions(model(part('Hull', [0, 0, 0], [-1, 0, -1], [1, 2, 1]), ...parts)), {});
});

test('a door without a pivot on its hinge, and a model that is only a door, stay still', () => {
  const baked = part('Door', [0, 0, 0], [3, 0, 2], [4, 2, 2.1]);
  assert.deepEqual(motions(model(part('House', [0, 0, 0], [-5, 0, -2], [5, 4, 2]), baked)), {});
  assert.deepEqual(motions(model(part('Door', [0, 0, 0], [0, 0, -0.05], [1, 2, 0.05]))), {});
});

test('of two states, the one the file shows comes first', () => {
  const red = part('Light Red', [-0.03, 0.07, 0.05], [-0.02, -0.01, 0], [0.02, 0.01, 0.01]);
  const green = part('Light Green', [0.03, 0.07, 0.05], [-0.02, -0.01, 0], [0.02, 0.01, 0.01]);
  green.visible = false;
  const reader = model(part('Card Reader', [0, 0, 0], [-0.08, -0.12, 0], [0.12, 0.25, 0.06], green, red));
  const [light] = findPieces(reader);
  assert.deepEqual(motions(reader), { Light: 'Red/Green' });
  light.set(light.next());
  assert.deepEqual([red.visible, green.visible], [false, true]);
  light.reset();
  assert.deepEqual([red.visible, green.visible], [true, false]);
});

test('pieces go back exactly to where they were, whatever their own turn and size', () => {
  const drawer = part('Drawer', [0, 1, 0.33], [-0.19, -0.15, -0.46], [0.19, 0.15, 0.046]);
  drawer.scale.setScalar(2);
  const [piece] = findPieces(model(part('Cabinet', [0, 0, 0], [-0.4, 0, -0.66], [0.4, 2, 0.4], drawer))) as MovingPiece[];
  const front = () => drawer.localToWorld(new Vector3());
  piece.set(piece.next());
  assert.ok(Math.abs(front().z - (0.33 + piece.motion.max * 2)) < 1e-9, 'the distance is in the size of the piece');
  piece.set(99);
  assert.equal(piece.value, piece.motion.max);
  piece.set(piece.next());
  assert.ok(front().distanceTo(new Vector3(0, 1, 0.33)) < 1e-12);
});

test('pieces that clips move are left to the clips', () => {
  const lid = part('Lid', [0, 1, -0.5], [-0.5, 0, 0], [0.5, 0.05, 1]);
  const chest = model(part('Chest', [0, 0, 0], [-0.5, 0, -0.5], [0.5, 1, 0.5], lid));
  assert.equal(findPieces(chest).length, 1);
  assert.equal(findPieces(chest, new Set([lid])).length, 0);
});
