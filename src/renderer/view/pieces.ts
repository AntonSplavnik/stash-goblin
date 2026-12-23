import { Box3, type BufferGeometry, Matrix4, type Mesh, type Object3D, Quaternion, Vector3 } from 'three';
import { isJoint, jointName } from './joints.ts';

const DEGREE = Math.PI / 180;
const AXES = ['x', 'y', 'z'] as const;
type Axis = (typeof AXES)[number];

/** How a piece moves, in its own space at rest: around or along `axis`, by an angle or a distance. */
export interface Motion {
  kind: 'turn' | 'slide' | 'spin';
  axis: Vector3;
  min: number;
  max: number;
  /** A push button comes back up by itself. */
  springs?: boolean;
  /** Rotors keep going until they're stopped. */
  runs?: boolean;
}

/** Something in a model that a player could use: a door, a lid, a wheel, or an object with several states. */
export abstract class Piece {
  readonly name: string;
  value = 0;

  constructor(name: string) {
    this.name = name;
  }

  abstract set(value: number): void;
  /** Where a click takes it from here. */
  abstract next(): number;

  reset(): void {
    this.set(0);
  }
}

/** A piece that turns or slides around the point it's attached at. */
export class MovingPiece extends Piece {
  readonly node: Object3D;
  readonly motion: Motion;
  /** The space the piece takes up, in its own space. */
  readonly box: Box3;
  private position: Vector3;
  private quaternion: Quaternion;
  private scale: Vector3;

  constructor(name: string, node: Object3D, motion: Motion, box: Box3) {
    super(name);
    this.node = node;
    this.motion = motion;
    this.box = box;
    this.position = node.position.clone();
    this.quaternion = node.quaternion.clone();
    this.scale = node.scale.clone();
  }

  set(value: number): void {
    const { kind, axis, min, max } = this.motion;
    this.value = kind === 'spin' ? value : Math.min(max, Math.max(min, value));
    if (kind === 'slide') {
      this.node.position.copy(axis).multiplyScalar(this.value).multiply(this.scale).applyQuaternion(this.quaternion).add(this.position);
    } else {
      this.node.quaternion.copy(this.quaternion).multiply(new Quaternion().setFromAxisAngle(axis, this.value));
    }
    this.node.updateMatrixWorld(true);
  }

  /** Doors open and close. Something that turns both ways goes to one end, then the other, then back. */
  next(): number {
    const { kind, min, max } = this.motion;
    if (kind === 'spin') return this.value + Math.PI * 2;
    const close = (max - min) * 0.01;
    if (Math.abs(this.value) <= close) return max;
    return min < 0 && this.value > 0 ? min : 0;
  }
}

/** Nodes of which only one shows at a time, such as a light that's red or green. */
export class StatePiece extends Piece {
  readonly nodes: Object3D[];
  /** What sets each state apart, such as "Red" and "Green". */
  readonly states: string[];

  constructor(name: string, nodes: Object3D[], states: string[]) {
    super(name);
    this.nodes = nodes;
    this.states = states;
  }

  set(value: number): void {
    this.value = value;
    this.nodes.forEach((node, i) => (node.visible = i === value));
  }

  next(): number {
    return (this.value + 1) % this.nodes.length;
  }
}

/** Words that say which one, not what it is: "Front door L" is a door, and "Door gun L" is a gun. */
const WHICH = /^([a-z]|left|right|front|rear|back|upper|lower|top|bottom|inner|outer|main|port|starboard|mesh|geo|lod|low|high|part|node|fl|fr|rl|rr|bl|br)$/;

/** The words of a name in lower case, without numbers. */
function wordsOf(name: string): string[] {
  return name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
}

type Kind = 'door' | 'lid' | 'hood' | 'drop' | 'ramp' | 'arm' | 'drawer' | 'button' | 'lever' | 'handle' | 'spin' | 'rotor' | 'pan' | 'steer' | 'turret' | 'tilt' | 'gun';

const NOUNS: [Kind, RegExp][] = [
  ['door', /^(door|leaf|gate)$/],
  ['lid', /^(lid|hatch|cover|flap|trapdoor)$/],
  ['hood', /^(hood|bonnet)$/],
  ['drop', /^(tailgate|dropside)$/],
  ['drawer', /^drawer$/],
  ['button', /^(button|pushbutton)$/],
  ['lever', /^(lever|switch)$/],
  ['handle', /^(handle|doorhandle)$/],
  ['rotor', /^(rotor|propeller|prop|fan)$/],
  ['spin', /^(wheel|valve|dial|knob|crank|handwheel)$/],
  ['turret', /^(turret|turntable)$/],
];

/** What a name says a piece is, if it's something that moves. English puts the thing itself last. */
function kindOf(name: string): Kind | null {
  const words = wordsOf(name);
  // These say how it moves, wherever they are in the name.
  if (words.includes('traverse')) return 'pan';
  if (words.includes('elevation')) return 'gun';
  if (words.includes('steer')) return 'steer';
  while (words.length > 1 && WHICH.test(words[words.length - 1])) words.pop();
  const noun = words[words.length - 1];
  const before = words[words.length - 2];
  if (!noun) return null;
  if (noun === 'pan' && before === 'camera') return 'pan';
  if (noun === 'tilt' || noun === 'reflector' || noun === 'stabilator') return 'tilt';
  if (noun === 'head' && /light$|lamp$|^camera$/.test(before ?? '')) return 'tilt';
  if (noun === 'gun' && /^main /.test(name.toLowerCase())) return 'gun';
  if (/^(arm|barrier|boom)$/.test(noun) && /^(gate|barrier|boom)$/.test(before ?? '')) return 'arm';
  if (noun === 'side' && before === 'drop') return 'drop';
  if (noun === 'ramp' && !words.includes('gun')) return 'ramp';
  return NOUNS.find(([, test]) => test.test(noun))?.[0] ?? null;
}

/** Everything about a piece's shape and place that decides how it moves, in the piece's own space. */
interface Place {
  /** The piece. Its pivot is at zero. */
  box: Box3;
  center: Vector3;
  half: Vector3;
  /** The rest of the model. */
  body: Box3;
  bodyCenter: Vector3;
  bodyHalf: Vector3;
  up: { axis: Axis; sign: number };
}

/**
 * Finds the pieces of a model a player could use. Files don't say how a piece moves. But a piece that's meant to move is a
 * node of its own with its pivot on the hinge or axle, so its name says what it is, and its shape around that pivot
 * says which way it goes. A piece whose pivot isn't where such a thing would turn is left alone.
 */
export function findPieces(root: Object3D, animated: ReadonlySet<Object3D> = new Set()): Piece[] {
  root.updateWorldMatrix(true, true);
  const everything = meshesIn(root);
  const pieces: Piece[] = [];

  const visit = (node: Object3D, above: { kind: Kind; meshes: number; box: Box3 } | null): void => {
    pieces.push(...statesIn(node));
    for (const child of node.children) {
      if (isJoint(child) || (child as { isSkinnedMesh?: boolean }).isSkinnedMesh) continue;
      const meshes = meshesIn(child);
      if (!meshes.length) continue;
      let inside = above;
      const kind = kindOf(jointName(child)) ?? (carriesGun(child, everything.length) ? 'pan' : null);
      // The whole model may be called "Metal Door" too. Only a piece of it can move.
      if (kind && !animated.has(child) && meshes.length < everything.length) {
        const mine = new Set(meshes);
        const place = measure(child, meshes, everything.filter((m) => !mine.has(m)));
        // The hub of a rotor turns with the rotor, and a gun's shield with its mount.
        // A node with nothing but another door in it is the same door.
        const again = above && (sameJob(kind, above.kind) || (kind === above.kind && meshes.length === above.meshes));
        const motion = again ? null : motionOf(kind, place, child, everything, above?.box);
        if (motion) {
          pieces.push(new MovingPiece(nameOf(child), child, motion, place.box));
          inside = { kind, meshes: meshes.length, box: place.box };
        }
      }
      visit(child, inside);
    }
  };
  visit(root, null);
  return pieces;
}

const JOBS: Kind[][] = [['spin', 'rotor'], ['pan', 'turret']];
const sameJob = (a: Kind, b: Kind) => JOBS.some((job) => job.includes(a) && job.includes(b));

const nameOf = (o: Object3D) => jointName(o).replaceAll('_', ' ').trim();

function meshesIn(root: Object3D): Mesh[] {
  const meshes: Mesh[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) meshes.push(o as Mesh);
  });
  return meshes;
}

/** A gun that can be raised sits on something that turns, whatever that's called. */
function carriesGun(node: Object3D, all: number): boolean {
  return meshesIn(node).length < all / 2 && node.children.some((c) => wordsOf(jointName(c)).includes('elevation'));
}

/** Nodes side by side whose names only differ in the last word, where the file hides at least one. */
function statesIn(parent: Object3D): StatePiece[] {
  const found: StatePiece[] = [];
  const done = new Set<Object3D>();
  for (const hidden of parent.children) {
    if (hidden.visible || done.has(hidden)) continue;
    const shared = nameOf(hidden).replace(/\s*\S+$/, '');
    if (!shared) continue;
    const nodes = parent.children.filter((c) => nameOf(c).replace(/\s*\S+$/, '') === shared && meshesIn(c).length);
    for (const node of nodes) done.add(node);
    // The one that shows is how the object starts.
    const shown = nodes.filter((n) => n.visible);
    if (shown.length !== 1) continue;
    const order = [...shown, ...nodes.filter((n) => !n.visible)];
    found.push(new StatePiece(shared, order, order.map((n) => nameOf(n).slice(shared.length).trim())));
  }
  return found;
}

function boxOf(meshes: Mesh[], toSpace: Matrix4): Box3 {
  const box = new Box3();
  const m = new Matrix4();
  for (const mesh of meshes) {
    const geometry = mesh.geometry as BufferGeometry;
    if (!geometry.attributes.position) continue;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    box.union(geometry.boundingBox!.clone().applyMatrix4(m.multiplyMatrices(toSpace, mesh.matrixWorld)));
  }
  return box;
}

function measure(node: Object3D, meshes: Mesh[], others: Mesh[]): Place {
  const toSpace = node.matrixWorld.clone().invert();
  const box = boxOf(meshes, toSpace);
  const body = boxOf(others, toSpace);
  const up = new Vector3(0, 1, 0).transformDirection(toSpace);
  const axis = AXES.reduce((a, b) => (Math.abs(up[b]) > Math.abs(up[a]) ? b : a));
  const half = (b: Box3) => b.getSize(new Vector3()).multiplyScalar(0.5);
  return {
    box, center: box.getCenter(new Vector3()), half: half(box),
    body, bodyCenter: body.getCenter(new Vector3()), bodyHalf: half(body),
    up: { axis, sign: Math.sign(up[axis]) },
  };
}

const along = (axis: Axis, sign = 1) => new Vector3().setComponent(AXES.indexOf(axis), sign);

/** How far the pivot is from the middle of the piece: 0 in the middle, 1 at its edge. */
const offset = ({ center, half }: Place, a: Axis) => Math.abs(center[a]) / Math.max(half[a], 1e-9);

/** Which side of the model a piece is on, seen from its middle: -1 to 1, or beyond for pieces that stick out. */
const sideOn = ({ bodyCenter, bodyHalf }: Place, a: Axis) => -bodyCenter[a] / Math.max(bodyHalf[a], 1e-9);

/** The same as only a sign, and 0 when it's about in the middle. A helicopter's blades make it look much wider than it is, so
 * being further out than the piece is thick counts too. */
function outward(place: Place, a: Axis): number {
  const clear = Math.abs(sideOn(place, a)) > 0.15 || Math.abs(place.bodyCenter[a]) > place.half[a] * 2;
  return clear ? -Math.sign(place.bodyCenter[a]) : 0;
}

/** Whether the pivot touches the piece along one axis. A pivot that floats somewhere else was never set. */
function touches({ box, half }: Place, a: Axis, reach = 0.1): boolean {
  const slack = Math.max(half.x, half.y, half.z) * reach;
  return box.min[a] <= slack && box.max[a] >= -slack;
}

/** The turn around `axis` that takes the middle of the piece towards `sign` along `towards`. */
function turnTowards({ center }: Place, axis: Axis, towards: Axis, sign: number): Vector3 {
  const moves = along(axis).cross(center)[towards];
  return along(axis, Math.sign(moves) === sign ? 1 : -1);
}

const turn = (axis: Vector3, max: number, min = 0): Motion => ({ kind: 'turn', axis, min: min * DEGREE, max: max * DEGREE });

function motionOf(kind: Kind, place: Place, node: Object3D, everything: Mesh[], carrier?: Box3): Motion | null {
  // A door may have its pivot on the floor below it, so hinges check this for themselves. That of a button may be on the plate under it.
  const hinged = kind === 'door' || kind === 'lid' || kind === 'hood' || kind === 'drop' || kind === 'ramp';
  // That of a dial is on the door behind it.
  const reach = kind === 'button' ? 1 : kind === 'spin' ? 0.3 : 0.1;
  if (!hinged && !AXES.every((a) => touches(place, a, reach))) return null;
  const { up, half, center } = place;
  switch (kind) {
    case 'door': return rail(place, node, everything) ?? hinge(place, 90, true);
    case 'lid': return hinge(place, 100);
    case 'hood': return hinge(place, 60);
    case 'drop': return hinge(place, 90);
    case 'ramp': return hinge(place, 30);
    case 'arm': return arm(place);
    case 'drawer': return drawer(place);
    case 'button': return button(place);
    case 'lever': return lever(place);
    case 'handle': return carrier ? handle(place, carrier) : null;
    case 'spin': return spin(place, 0.25);
    case 'rotor': {
      // Two or three blades don't fill a circle.
      const motion = spin(place, 0.6);
      return motion && { ...motion, runs: true };
    }
    case 'steer': return turn(along(up.axis, up.sign), 35, -35);
    case 'pan': return turn(along(up.axis, up.sign), 80, -80);
    case 'turret': return turn(along(up.axis, up.sign), 180, -180);
    case 'tilt':
    case 'gun': {
      const [a, b] = flat(up.axis);
      // Something that reaches out, such as a barrel, tilts along its length. Otherwise it tilts around its width.
      const reach = Math.abs(center[a]) > Math.abs(center[b]) ? a : b;
      const reaches = Math.abs(center[reach]) > half[reach] * 0.15;
      const axis = reaches ? other(up.axis, reach) : half[a] > half[b] ? a : b;
      const raise = reaches ? turnTowards(place, axis, up.axis, up.sign) : along(axis);
      return kind === 'gun' ? turn(raise, 40, -10) : turn(raise, 30, -30);
    }
  }
}

/** The two axes that lie flat when `up` points up. */
const flat = (up: Axis) => AXES.filter((a) => a !== up) as [Axis, Axis];
const other = (a: Axis, b: Axis) => AXES.find((c) => c !== a && c !== b)!;

/** Turns a flat piece around the edge its pivot is on. */
function hinge(place: Place, angle: number, isDoor = false): Motion | null {
  const { half, center, up } = place;
  const thin = AXES.reduce((a, b) => (half[b] < half[a] ? b : a));
  const sides = AXES.filter((a) => a !== thin && offset(place, a) > 0.75 && touches(place, a));
  if (!sides.length || !touches(place, thin)) return null;
  let edge = sides[0];
  if (sides.length > 1) {
    if (thin === up.axis) {
      // The pivot is in a corner of a lid. The hinge is on the outside of the model, not where two lids meet.
      if (Math.abs(sideOn(place, sides[1])) > Math.abs(sideOn(place, edge))) edge = sides[1];
    } else {
      // A door with its pivot in a bottom corner swings around the upright edge. In a top corner, it lifts like a wing.
      const lifts = center[up.axis] * up.sign < 0;
      edge = lifts ? up.axis : sides.find((a) => a !== up.axis)!;
    }
  }
  const axis = other(thin, edge);
  // Lids lift, but a door that lies flat is folded up under a ceiling, unless it's near the ground. Everything else opens
  // away from the model, or towards the side its hinge sticks out on.
  const folded = isDoor && sideOn(place, thin) * up.sign > -0.5;
  const towards = thin === up.axis ? (folded ? -up.sign : up.sign) : outward(place, thin) || -Math.sign(center[thin]) || 1;
  return turn(turnTowards(place, axis, thin, towards), angle);
}

/** A door that touches a rail slides along it, as far as the rail goes on. */
function rail(place: Place, node: Object3D, everything: Mesh[]): Motion | null {
  const toSpace = node.matrixWorld.clone().invert();
  const near = place.box.clone().expandByScalar(Math.max(place.half.x, place.half.y, place.half.z) * 0.02);
  for (const mesh of everything) {
    if (!/\b(rail|track|runner)\b/.test(wordsOf(jointName(mesh)).join(' ')) || !wordsOf(jointName(mesh)).includes('door')) continue;
    const bar = boxOf([mesh], toSpace);
    if (!bar.intersectsBox(near)) continue;
    const size = bar.getSize(new Vector3());
    const axis = AXES.reduce((a, b) => (size[b] > size[a] ? b : a));
    const ahead = bar.max[axis] - place.box.max[axis];
    const behind = place.box.min[axis] - bar.min[axis];
    const room = Math.max(ahead, behind);
    // A rail that ends with the door has nowhere to take it.
    if (room > place.half[axis]) return { kind: 'slide', axis: along(axis, ahead > behind ? 1 : -1), min: 0, max: room };
  }
  return null;
}

/** The bar of a gate goes up around its short end. */
function arm(place: Place): Motion | null {
  const { half, up } = place;
  const [a, b] = flat(up.axis);
  const long = half[a] > half[b] ? a : b;
  if (offset(place, long) < 0.6) return null;
  return turn(turnTowards(place, other(up.axis, long), up.axis, up.sign), 85);
}

/** Drawers have their pivot on the front and pull out towards it. */
function drawer(place: Place): Motion | null {
  const { up, center, half, bodyCenter, box } = place;
  const [a, b] = flat(up.axis);
  let axis = offset(place, a) > offset(place, b) ? a : b;
  if (offset(place, axis) > 0.5) {
    const sign = -Math.sign(center[axis]);
    return { kind: 'slide', axis: along(axis, sign), min: 0, max: (sign > 0 ? -box.min[axis] : box.max[axis]) * 0.72 };
  }
  // The pivot is in the middle, so go by which side of the furniture it's on.
  const lean = (c: Axis) => (center[c] - bodyCenter[c]) / Math.max(place.bodyHalf[c], 1e-9);
  axis = Math.abs(lean(a)) > Math.abs(lean(b)) ? a : b;
  return { kind: 'slide', axis: along(axis, Math.sign(lean(axis)) || 1), min: 0, max: half[axis] * 1.4 };
}

/** Pushes a button into what it sits on. */
function button(place: Place): Motion | null {
  const { half, center, bodyHalf } = place;
  if (Math.max(half.x, half.y, half.z) > Math.max(bodyHalf.x, bodyHalf.y, bodyHalf.z) * 0.35) return null;
  const axis = AXES.reduce((a, b) => (half[b] < half[a] ? b : a));
  const sign = -Math.sign(center[axis]) || -outward(place, axis);
  return sign ? { kind: 'slide', axis: along(axis, sign), min: 0, max: half[axis] * 0.8, springs: true } : null;
}

/** Throws a lever over to lean as far the other way as it leans now. */
function lever(place: Place): Motion | null {
  const { up, center, bodyHalf, bodyCenter, body } = place;
  const [a, b] = flat(up.axis);
  // Switches are on flat boxes, and they swing up and down on the wide side.
  const facing = bodyHalf[a] < bodyHalf[b] ? a : b;
  const axis = other(up.axis, facing);
  // Models face forwards along the positive axis, so that's the front unless the lever is clearly at the back.
  // On top of something, such as a floor plate, it swings from side to side instead.
  const top = up.sign > 0 ? body.max[up.axis] : -body.min[up.axis];
  const middle = top <= bodyHalf[up.axis] * 0.2 ? up.axis : facing;
  const out = middle === up.axis ? up.sign : (sideOn(place, facing) < -0.5 ? -1 : 1);
  const across = middle === up.axis ? facing : up.axis;
  const lean = Math.atan2(center[across], center[middle] * out) / DEGREE;
  if (!Number.isFinite(lean) || bodyCenter.lengthSq() === 0) return null;
  if (Math.abs(lean) < 10) return turn(along(axis), 35, -35);
  return turn(turnTowardsLean(axis, across, middle, out, lean), Math.min(155, Math.abs(lean) * 2));
}

function turnTowardsLean(axis: Axis, across: Axis, middle: Axis, out: number, lean: number): Vector3 {
  // At the middle of its swing it points straight out, moving away from the side it leans to now.
  const straight = along(middle, out);
  const moves = along(axis).cross(straight)[across];
  return along(axis, Math.sign(moves) === -Math.sign(lean) ? 1 : -1);
}

/** Presses the free end of a door handle down, flat against its door. */
function handle(place: Place, door: Box3): Motion | null {
  const { up } = place;
  const size = door.getSize(new Vector3());
  const thin = AXES.reduce((a, b) => (size[b] < size[a] ? b : a));
  if (thin === up.axis) return null;
  const long = other(thin, up.axis);
  if (offset(place, long) < 0.5) return null;
  return turn(turnTowards(place, thin, up.axis, -up.sign), 35);
}

/** Turns something round around its axle. */
function spin(place: Place, uneven: number): Motion | null {
  const { half, up } = place;
  const round = AXES.map((axis) => {
    const [a, b] = flat(axis);
    const wide = Math.max(half[a], half[b]);
    return { axis, wide, uneven: Math.abs(half[a] - half[b]) / Math.max(wide, 1e-9), off: Math.max(offset(place, a), offset(place, b)) };
  }).filter((r) => r.uneven < uneven && r.off < 0.4);
  if (!round.length) return null;
  const evenest = round.reduce((a, b) => (b.uneven < a.uneven ? b : a));
  // A flat disc is clear. When it's as wide as it's round, such as twin wheels, the axle points out of the side of the model.
  const disc = round.find((r) => half[r.axis] < r.wide * 0.6);
  const level = round.filter((r) => r.axis !== up.axis);
  const twins = round.length > 1 && level.length > 1 ? level.reduce((a, b) => (Math.abs(sideOn(place, b.axis)) > Math.abs(sideOn(place, a.axis)) ? b : a)) : null;
  return { kind: 'spin', axis: along((disc ?? twins ?? evenest).axis), min: 0, max: Math.PI * 2 };
}
