import {
  Box3, type Bone, BufferGeometry, Color, Float32BufferAttribute, Matrix4, MeshStandardMaterial, type Object3D, Skeleton, SkinnedMesh,
  Uint16BufferAttribute, Vector3,
} from 'three';
import { LEFT_COLOR, RIGHT_COLOR } from './bones.ts';
import { type Arm, type Humanoid, isThumb, type Leg } from './humanoid.ts';

const SHELL = new Color(0xc6cabf);
const DARK = new Color(0x33383a);
const AROUND = 28;

/** One slice of a body part: a rounded rectangle lying across the direction the part runs in. */
interface Ring {
  center: Vector3;
  /** Half the size sideways, and towards the front and the back. */
  side: number;
  front: number;
  back?: number;
}

/** Which way is sideways and which way is forwards for the slices of one part. */
interface Facing {
  left: Vector3;
  forward: Vector3;
}

/** Joints that move a slice, with how strongly each one pulls. The shares add up to 1. */
type Pull = [joint: Object3D, share: number][];

/**
 * A default body for animations that come without one. It's shaped around the skeleton in the
 * file, in its resting pose, and then moves with those same joints. So hands and feet are always
 * exactly where the animator put them, whatever the proportions of the rig.
 *
 * Sizes are fractions of the body's height unless noted.
 */
export class Mannequin {
  readonly object: SkinnedMesh;
  private body: Humanoid;
  private height: number;
  private up = new Vector3(0, 1, 0);
  private facing: Facing = { left: new Vector3(), forward: new Vector3() };
  private ground = 0;
  /** Points that stick out past the joints, such as the soles and the top of the head. */
  private tips: { joint: Object3D; local: Vector3 }[] = [];

  private joints: Object3D[] = [];
  private positions: number[] = [];
  private colors: number[] = [];
  private skinIndex: number[] = [];
  private skinWeight: number[] = [];
  private index: number[] = [];

  /** Call while the skeleton is in its resting pose, with its world matrices up to date. */
  constructor(body: Humanoid) {
    this.body = body;
    const { hips, spine, neck, head, legs } = body;

    const toHead = [hips, ...spine, ...neck, head].map(at);
    const trunk = toHead.slice(1).reduce((sum, p, i) => sum + p.distanceTo(toHead[i]), 0);
    const legLength = at(legs.left.upper).distanceTo(at(legs.left.lower)) + at(legs.left.lower).distanceTo(at(legs.left.foot));
    this.height = (trunk + legLength) * 1.18;

    const rise = toHead[toHead.length - 1].clone().sub(toHead[0]).normalize();
    // A resting pose nearly always stands upright. If it doesn't, follow the body instead.
    if (rise.y < 0.8) this.up.copy(rise);
    const { left, forward } = this.facing;
    left.subVectors(at(legs.left.upper), at(legs.right.upper)).projectOnPlane(this.up).normalize();
    forward.crossVectors(left, this.up);
    const soles = (['left', 'right'] as const).map((s) => this.level(at(legs[s].toe ?? legs[s].foot)));
    this.ground = Math.min(...soles) - this.height * (legs.left.toe ? 0.012 : 0.045);

    this.torso();
    this.neckAndHead();
    for (const side of ['left', 'right'] as const) {
      const tint = side === 'left' ? LEFT_COLOR : RIGHT_COLOR;
      this.arm(body.arms[side], tint);
      this.leg(legs[side], tint);
    }
    this.object = this.finish();
  }

  /** Grows a box so that the body's surface fits in it, not just its joints. */
  reach(box: Box3): Box3 {
    const p = new Vector3();
    for (const { joint, local } of this.tips) box.expandByPoint(p.copy(local).applyMatrix4(joint.matrixWorld));
    return box;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.object.geometry.dispose();
    this.object.skeleton.dispose();
    (this.object.material as MeshStandardMaterial).dispose();
  }

  // ---- body parts

  private torso(): void {
    const { hips, spine, neck, head, arms, legs } = this.body;
    const h = this.height;
    const thighs = middle(at(legs.left.upper), at(legs.right.upper));
    const top = neck.length ? at(neck[0]) : at(spine[spine.length - 1]).lerp(at(head), 0.75);
    const shoulder = at(arms.left.upper).distanceTo(at(arms.right.upper)) / 2;
    // Stylised rigs set the legs far apart, which would give them enormous hips.
    const hip = Math.min(at(legs.left.upper).distanceTo(at(legs.right.upper)) / 2 + h * 0.042, shoulder * 0.95);
    const path = [hips, ...spine];
    const pull = this.along(path);

    // Height from the hip joints (0) to the base of the neck (1), then half-widths: by hip size, by shoulder size.
    const outline: [t: number, byHip: number, byShoulder: number, depth: number, colour: Color][] = [
      [-0.2, 0.16, 0, 0.03, SHELL], [-0.17, 0.42, 0, 0.047, SHELL], [-0.1, 0.78, 0, 0.06, SHELL], [0, 1, 0, 0.068, SHELL],
      [0.1, 1, 0, 0.066, SHELL], [0.2, 0.93, 0, 0.06, SHELL], [0.2, 0.86, 0, 0.056, DARK], [0.29, 0.42, 0.35, 0.052, DARK],
      [0.38, 0, 0.7, 0.052, DARK], [0.46, 0, 0.74, 0.056, DARK], [0.46, 0, 0.8, 0.061, SHELL], [0.56, 0, 0.87, 0.067, SHELL],
      [0.68, 0, 0.93, 0.071, SHELL], [0.78, 0, 0.93, 0.068, SHELL], [0.87, 0, 0.8, 0.058, SHELL], [0.94, 0, 0.56, 0.047, SHELL],
      [1, 0, 0.34, 0.036, SHELL], [1.02, 0, 0.2, 0.024, SHELL],
    ];
    const low = this.level(thighs);
    const span = this.level(top) - low;
    const spineAt = (level: number) => this.pointOnPath([thighs, ...spine.map(at), top], level);
    const rings = outline.map(([t, byHip, byShoulder, depth]) => ({
      // The spine runs along the back, so the middle of the body lies a little in front of it.
      // Below the hips, go by leg size. Stylised rigs have long bodies on short legs.
      center: spineAt(low + t * (t < 0 ? Math.min(span, h * 0.33) : span)).addScaledVector(this.facing.forward, h * (t > 0.4 ? 0.014 : 0.004)),
      side: byHip * hip + byShoulder * shoulder,
      front: depth * h,
      back: depth * h * 0.92,
    }));
    // Hard colour edges need their own slices, so the outline is drawn one colour at a time.
    for (let from = 0; from < outline.length; ) {
      let to = from;
      while (to + 1 < outline.length && outline[to + 1][4] === outline[from][4]) to++;
      this.tube(refine(rings.slice(from, to + 1)), this.facing, outline[from][4], (c) => pull(this.level(c)), 2.5);
      from = to + 1;
    }
  }

  private neckAndHead(): void {
    const { spine, neck, head } = this.body;
    const h = this.height;
    const base = at(head);
    const chest = spine[spine.length - 1];
    const start = neck.length ? at(neck[0]) : at(chest).lerp(base, 0.7);
    const pull = this.along([chest, ...neck, head]);
    const throat = (t: number, r: number): Ring => ({ center: start.clone().lerp(base, t), side: h * r, front: h * r, back: h * r });
    this.tube([throat(-0.5, 0.036), throat(0, 0.033), throat(0.5, 0.029), throat(1, 0.028), throat(1.5, 0.026)], this.facing, DARK, (c) => pull(this.level(c)));

    // Height above the head joint, then half-width, front and back.
    const skull: [y: number, side: number, front: number, back: number][] = [
      [-0.022, 0.012, 0.052, -0.02], [-0.018, 0.022, 0.058, -0.008], [-0.005, 0.032, 0.061, 0.02], [0.015, 0.039, 0.062, 0.042],
      [0.04, 0.043, 0.061, 0.053], [0.062, 0.0435, 0.058, 0.056], [0.082, 0.04, 0.05, 0.052], [0.098, 0.031, 0.037, 0.04],
      [0.108, 0.018, 0.021, 0.024], [0.111, 0.006, 0.007, 0.009],
    ];
    const slice = ([y, side, front, back]: (typeof skull)[number], grow = 1): Ring => ({
      center: base.clone().addScaledVector(this.up, h * y),
      side: h * side * grow,
      front: h * front * grow,
      back: h * back * grow,
    });
    const stiff = (): Pull => [[head, 1]];
    this.tube(refine(skull.map((s) => slice(s))), this.facing, SHELL, stiff, 2.15);
    // A dark visor shows at a glance which way the head is facing.
    const visor: (typeof skull)[number][] = [[0.034, 0.0425, 0.061, 0.051], [0.041, 0.043, 0.061, 0.053], [0.053, 0.0434, 0.0595, 0.055], [0.061, 0.0435, 0.058, 0.056]];
    this.tube(refine(visor.map((s) => slice(s, 1.025))), this.facing, DARK, stiff, 2.15, 0.3);
    this.tip(head, base.clone().addScaledVector(this.up, h * 0.111));
  }

  private arm({ clavicle, upper, lower, hand, fingers }: Arm, tint: Color): void {
    const h = this.height;
    const { spine } = this.body;
    const chest = spine[spine.length - 1];
    const [shoulder, elbow, wrist] = [at(upper), at(lower), at(hand)];
    const inner = shoulder.clone().lerp(at(chest).lerp(shoulder, 0.5), 0.7);
    inner.addScaledVector(this.up, this.level(shoulder) - this.level(inner) - h * 0.012);
    this.limb(inner, shoulder, clavicle ?? chest, SHELL, [[0, 0.04, 0.04], [1, 0.037, 0.037]]);
    this.ball(shoulder, 0.038, upper, tint);
    this.limb(shoulder, elbow, upper, SHELL, [[0.1, 0.029, 0.031], [0.35, 0.03, 0.033], [0.7, 0.025, 0.026], [0.94, 0.022, 0.022]]);
    this.ball(elbow, 0.0225, lower, tint);
    this.limb(elbow, wrist, lower, SHELL, [[0.06, 0.0225, 0.0225], [0.28, 0.0255, 0.025], [0.65, 0.02, 0.02], [0.95, 0.0145, 0.0165]]);
    this.ball(wrist, 0.0155, hand, tint);
    this.hand(hand, elbow, fingers);
  }

  private hand(hand: Object3D, elbow: Vector3, fingers: Object3D[][]): void {
    const h = this.height;
    const wrist = at(hand);
    const long = fingers.filter((f) => !isThumb(f));
    const along = wrist.clone().sub(elbow).normalize();
    if (long.length < 2) {
      // Without finger joints there's nothing to say which way the palm faces, so make a mitten.
      const end = wrist.clone().addScaledVector(along, h * 0.085);
      this.limb(wrist, end, hand, SHELL, [[0.1, 0.018, 0.014], [0.45, 0.024, 0.016], [0.9, 0.018, 0.012]]);
      this.tip(hand, end);
      return;
    }
    const knuckles = long.map((f) => at(f[0]));
    const center = knuckles.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(knuckles.length);
    const across = farthestPair(knuckles);
    const reach = center.clone().sub(wrist);
    const left = across.clone().projectOnPlane(reach).normalize();
    const facing: Facing = { left, forward: new Vector3().crossVectors(left, reach).normalize() };
    const palm = (t: number, side: number, thick: number): Ring => ({ center: wrist.clone().lerp(center, t), side, front: h * thick, back: h * thick });
    const half = across.length() / 2 + h * 0.007;
    this.tube(
      [palm(0.02, h * 0.01, 0.006), palm(0.08, h * 0.0145, 0.0105), palm(0.4, half * 0.85, 0.012), palm(0.85, half, 0.011), palm(1.02, half * 0.96, 0.0085), palm(1.07, half * 0.8, 0.004)],
      facing, SHELL, () => [[hand, 1]], 3,
    );
    for (const finger of fingers) {
      const radius = isThumb(finger) ? 0.0074 : 0.0062;
      const points = finger.map(at);
      // The last joint sits at the base of the fingertip, so carry on past it.
      const last = points[points.length - 1];
      points.push(last.clone().add(last.clone().sub(points[points.length - 2]).multiplyScalar(0.8)));
      finger.forEach((joint, i) => {
        const r = radius * (1 - i * 0.07);
        this.limb(points[i], points[i + 1], joint, i % 2 ? DARK : SHELL, [[0, r, r], [1, r * 0.93, r * 0.93]]);
      });
      this.tip(finger[finger.length - 1], points[points.length - 1]);
    }
  }

  private leg({ upper, lower, foot, toe }: Leg, tint: Color): void {
    const h = this.height;
    const [hip, knee, ankle] = [at(upper), at(lower), at(foot)];
    this.limb(hip, knee, upper, SHELL, [[0, 0.046, 0.054], [0.18, 0.05, 0.056], [0.5, 0.044, 0.048], [0.8, 0.035, 0.038], [0.95, 0.032, 0.034]]);
    this.ball(knee, 0.0335, lower, tint);
    this.limb(knee, ankle, lower, SHELL, [[0.05, 0.031, 0.031], [0.25, 0.034, 0.031, 0.043], [0.5, 0.029, 0.026, 0.036], [0.8, 0.021, 0.021, 0.023], [0.96, 0.019, 0.02]]);
    this.ball(ankle, 0.021, foot, tint);

    // Build the foot on the ground, whatever height its joints sit at.
    const ahead = (toe ? at(toe).sub(ankle) : this.facing.forward.clone()).projectOnPlane(this.up).normalize();
    const reach = toe ? at(toe).sub(ankle).projectOnPlane(this.up).length() : h * 0.08;
    const facing: Facing = { left: new Vector3().crossVectors(this.up, ahead), forward: this.up };
    const ankleHeight = this.level(ankle) - this.ground;
    const slice = (forwards: number, side: number, top: number): Ring => {
      const center = ankle.clone().addScaledVector(ahead, forwards);
      center.addScaledVector(this.up, this.ground + top / 2 - this.level(center));
      return { center, side: h * side, front: top / 2, back: top / 2 };
    };
    const ballTop = Math.min(ankleHeight * 0.75, h * 0.032);
    this.tube(
      [
        slice(-h * 0.034, 0.008, ankleHeight * 0.45), slice(-h * 0.03, 0.016, ankleHeight * 0.72), slice(-h * 0.015, 0.021, ankleHeight * 0.98),
        slice(h * 0.008, 0.022, ankleHeight * 1.05), slice(reach * 0.5, 0.023, (ankleHeight + ballTop) / 2), slice(reach * 0.98, 0.027, ballTop),
      ],
      facing, SHELL, () => [[foot, 1]], 2.8,
    );
    const front = toe ?? foot;
    const toes = h * 0.042;
    this.tube(
      [slice(reach * 0.96, 0.0265, ballTop * 0.98), slice(reach + toes * 0.45, 0.027, ballTop * 0.82), slice(reach + toes * 0.85, 0.021, ballTop * 0.6), slice(reach + toes, 0.012, ballTop * 0.4)],
      facing, DARK, () => [[front, 1]], 2.8,
    );
    this.tip(foot, ankle.clone().addScaledVector(ahead, -h * 0.034).addScaledVector(this.up, -ankleHeight));
    this.tip(front, ankle.clone().addScaledVector(ahead, reach + toes).addScaledVector(this.up, -ankleHeight));
  }

  // ---- shapes

  /** A rounded tube between two points, moved by one joint. Widths are [position, side, front, back]. */
  private limb(from: Vector3, to: Vector3, joint: Object3D, color: Color, widths: [number, number, number, number?][]): void {
    const h = this.height;
    const axis = to.clone().sub(from);
    const length = axis.length() || 1e-6;
    axis.divideScalar(length);
    // Keep the front of the limb facing forwards, or upwards where the limb itself points forwards.
    const hint = Math.abs(axis.dot(this.facing.forward)) > 0.9 ? this.up : this.facing.forward;
    const forward = hint.clone().projectOnPlane(axis).normalize();
    const facing: Facing = { left: new Vector3().crossVectors(forward, axis).normalize(), forward };
    const rings = refine(widths.map(([t, side, front, back = front]) => ({
      center: from.clone().addScaledVector(axis, t * length), side: side * h, front: front * h, back: back * h,
    })));
    const cap = (ring: Ring, direction: number): Ring[] =>
      [0.35, 0.7, 0.94].map((s) => {
        const shrink = Math.sqrt(1 - s * s);
        const depth = Math.min(ring.side, ring.front) * 0.7 * s * direction;
        return { center: ring.center.clone().addScaledVector(axis, depth), side: ring.side * shrink, front: ring.front * shrink, back: (ring.back ?? ring.front) * shrink };
      });
    this.tube([...cap(rings[0], -1).reverse(), ...rings, ...cap(rings[rings.length - 1], 1)], facing, color, () => [[joint, 1]]);
  }

  private ball(center: Vector3, radius: number, joint: Object3D, color: Color): void {
    const r = radius * this.height;
    const rings = Array.from({ length: 9 }, (_, i) => {
      const angle = ((i + 0.5) / 9) * Math.PI;
      const size = Math.sin(angle) * r;
      return { center: center.clone().addScaledVector(this.up, -Math.cos(angle) * r), side: size, front: size };
    });
    this.tube(rings, this.facing, color, () => [[joint, 1]]);
  }

  /**
   * Stretches a skin over a row of slices and closes both ends. A higher `square` gives
   * boxier slices. `arc` below 1 only covers that share of each slice, centred on the front.
   */
  private tube(rings: Ring[], { left, forward }: Facing, color: Color, pullAt: (center: Vector3) => Pull, square = 2, arc = 1): void {
    const start = this.positions.length / 3;
    const add = (p: Vector3, pull: Pull) => {
      this.positions.push(p.x, p.y, p.z);
      this.colors.push(color.r, color.g, color.b);
      for (let i = 0; i < 4; i++) {
        this.skinIndex.push(pull[i] ? this.slot(pull[i][0]) : 0);
        this.skinWeight.push(pull[i]?.[1] ?? 0);
      }
    };
    const closed = arc >= 1;
    const columns = closed ? AROUND : AROUND + 1;
    const p = new Vector3();
    for (const { center, side, front, back = front } of rings) {
      const pull = pullAt(center);
      for (let i = 0; i < columns; i++) {
        const angle = (i / AROUND - (closed ? 0 : 0.5)) * Math.PI * 2 * arc;
        const [x, z] = [Math.sin(angle), Math.cos(angle)];
        const round = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / square);
        add(p.copy(center).addScaledVector(left, round(x) * side).addScaledVector(forward, round(z) * (z > 0 ? front : back)), pull);
      }
    }
    const quad = (a: number, b: number, c: number, d: number) => this.index.push(a, b, c, b, d, c);
    // The slices may run either way along the part, so check which side of the skin is the outside.
    const run = rings[rings.length - 1].center.clone().sub(rings[0].center);
    const outward = new Vector3().crossVectors(forward, left).dot(run) > 0;
    for (let r = 0; r + 1 < rings.length; r++) {
      for (let i = 0; i < (closed ? columns : columns - 1); i++) {
        const j = (i + 1) % columns;
        const [a, b, c, d] = [r * columns + i, r * columns + j, (r + 1) * columns + i, (r + 1) * columns + j].map((v) => v + start);
        if (outward) quad(a, b, c, d);
        else quad(b, a, d, c);
      }
    }
    if (!closed) return;
    for (const r of [0, rings.length - 1]) {
      const hub = this.positions.length / 3;
      add(rings[r].center, pullAt(rings[r].center));
      for (let i = 0; i < columns; i++) {
        const [a, b] = [start + r * columns + i, start + r * columns + ((i + 1) % columns)];
        if ((r === 0) === outward) this.index.push(hub, b, a);
        else this.index.push(hub, a, b);
      }
    }
  }

  // ---- measuring and binding

  private level(p: Vector3): number {
    return p.dot(this.up);
  }

  /** The point at a given height on a path that climbs the body. It carries straight on past either end. */
  private pointOnPath(path: Vector3[], level: number): Vector3 {
    let i = 0;
    while (i + 2 < path.length && this.level(path[i + 1]) < level) i++;
    const [a, b] = [path[i], path[i + 1]];
    const t = (level - this.level(a)) / (this.level(b) - this.level(a) || 1e-6);
    if (t >= 0 && t <= 1) return a.clone().lerp(b, t);
    const end = t < 0 ? a : b;
    return end.clone().addScaledVector(this.up, level - this.level(end));
  }

  /** Shares each height between the joints of a chain, blending around every joint so the skin bends smoothly. */
  private along(chain: Object3D[]): (level: number) => Pull {
    const levels = chain.map((j) => this.level(at(j)));
    return (level) => {
      const shares = new Map<Object3D, number>([[chain[0], 1]]);
      for (let i = 1; i < chain.length; i++) {
        const before = levels[i] - levels[i - 1];
        const after = (levels[i + 1] ?? levels[i] + before) - levels[i];
        const blend = Math.max(Math.min(before, after) * 0.5, 1e-6);
        const t = Math.min(1, Math.max(0, (level - levels[i] + blend) / (blend * 2)));
        const share = t * t * (3 - 2 * t);
        for (const [joint, s] of shares) shares.set(joint, s * (1 - share));
        shares.set(chain[i], share);
      }
      const top = [...shares].filter(([, s]) => s > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
      const total = top.reduce((sum, [, s]) => sum + s, 0);
      return top.map(([joint, s]) => [joint, s / total]);
    };
  }

  private slot(joint: Object3D): number {
    const known = this.joints.indexOf(joint);
    return known >= 0 ? known : this.joints.push(joint) - 1;
  }

  private tip(joint: Object3D, world: Vector3): void {
    this.tips.push({ joint, local: world.clone().applyMatrix4(new Matrix4().copy(joint.matrixWorld).invert()) });
  }

  private finish(): SkinnedMesh {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(this.skinIndex, 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(this.skinWeight, 4));
    geometry.setIndex(this.index);
    geometry.computeVertexNormals();
    const mesh = new SkinnedMesh(geometry, new MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 }));
    // The skeleton only needs each joint's world matrix, which any node has.
    const inverses = this.joints.map((j) => new Matrix4().copy(j.matrixWorld).invert());
    mesh.bind(new Skeleton(this.joints as Bone[], inverses), new Matrix4());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }
}

const at = (o: Object3D) => new Vector3().setFromMatrixPosition(o.matrixWorld);
const middle = (a: Vector3, b: Vector3) => a.clone().lerp(b, 0.5);

/** Adds slices in between along a smooth curve, so outlines look round rather than faceted. */
function refine(rings: Ring[], steps = 3): Ring[] {
  if (rings.length < 3) return rings;
  const result: Ring[] = [];
  for (let i = 0; i + 1 < rings.length; i++) {
    const near = [rings[Math.max(0, i - 1)], rings[i], rings[i + 1], rings[Math.min(rings.length - 1, i + 2)]];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const curve = (get: (r: Ring) => number) => {
        const [a, b, c, d] = near.map(get);
        return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
      };
      result.push({
        center: new Vector3(curve((r) => r.center.x), curve((r) => r.center.y), curve((r) => r.center.z)),
        side: Math.max(0, curve((r) => r.side)),
        front: curve((r) => r.front),
        back: curve((r) => r.back ?? r.front),
      });
    }
  }
  result.push(rings[rings.length - 1]);
  return result;
}

function farthestPair(points: Vector3[]): Vector3 {
  let best = new Vector3();
  for (const a of points) {
    for (const b of points) {
      const gap = b.clone().sub(a);
      if (gap.length() > best.length()) best = gap;
    }
  }
  return best;
}
