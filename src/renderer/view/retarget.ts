import { Group, Matrix4, type Object3D, Quaternion, Vector3 } from 'three';
import { type Arm, findHumanoid, type Humanoid, type Leg } from './humanoid.ts';
import { bodyJoints, jointName } from './joints.ts';

/** A joint in each body that plays the same part: [the character's, the animation's]. */
type Pair = [target: Object3D, source: Object3D];

const FINGERS = ['thumb', 'index', 'middle', 'ring', /pinky|little/] as const;

/**
 * One of your own characters, ready to act out animations made for other skeletons. It keeps its
 * resting pose, since every animation is measured against it.
 */
export class Character {
  /** Holds the model. A Retarget places and sizes this to match the animation's body. */
  readonly object = new Group();
  readonly root: Object3D;
  readonly body: Humanoid;
  /** The joints of the visible body, for measuring how much room it takes. */
  readonly joints: Object3D[];
  /** Everything inside, parents first. */
  readonly nodes: Object3D[] = [];
  private restRotation = new Map<Object3D, Quaternion>();
  private restPosition = new Map<Object3D, Vector3>();
  /** Where each node sits in the resting pose, inside `object`. */
  private restMatrix = new Map<Object3D, Matrix4>();

  /** Null if the model isn't a person with two arms and two legs. */
  static from(root: Object3D): Character | null {
    const joints = bodyJoints(root);
    const holder = new Group();
    holder.add(root);
    holder.updateMatrixWorld(true);
    const body = joints.length ? findHumanoid(joints) : null;
    holder.remove(root);
    return body ? new Character(root, body, joints) : null;
  }

  private constructor(root: Object3D, body: Humanoid, joints: Object3D[]) {
    this.root = root;
    this.body = body;
    this.joints = joints;
    this.object.add(root);
    this.object.updateMatrixWorld(true);
    root.traverse((o) => {
      this.nodes.push(o);
      this.restRotation.set(o, o.quaternion.clone());
      this.restPosition.set(o, o.position.clone());
      this.restMatrix.set(o, o.matrixWorld.clone());
    });
  }

  rest(o: Object3D): Matrix4 {
    return this.restMatrix.get(o) ?? new Matrix4();
  }

  restingRotation(o: Object3D): Quaternion {
    return this.restRotation.get(o)!;
  }

  /** Puts every joint back where it rests. */
  relax(): void {
    for (const o of this.nodes) {
      o.quaternion.copy(this.restRotation.get(o)!);
      o.position.copy(this.restPosition.get(o)!);
    }
    this.object.updateMatrixWorld(true);
  }
}

/** One joint of the character and what it copies. */
interface Link {
  source: Object3D;
  /** The character's joint, already turned into the animation's resting posture, in the animation's space. */
  rest: Quaternion;
  /** Undoes the animation's resting rotation, so only the motion away from it is left. */
  fromRest: Quaternion;
  want: Quaternion;
}

/**
 * Plays an animation made for one skeleton on a character with another. Both are matched up by body
 * part, so joint names and bone axes don't matter. Every frame each of the character's joints takes the
 * turn its partner made away from that skeleton's own resting pose. Resting poses that differ, such as
 * an A-pose and a T-pose, are bridged by pointing each of the character's limbs the way the animation's
 * limbs pointed at rest. The hips also copy where they go, with the character sized so its legs are as
 * long as the animation's.
 *
 * Everything is measured in the space of the animation's model, so turning or moving that model, as
 * "In place" does, carries the character along. Add `character.object` to the same parent as that model.
 */
export class Retarget {
  readonly character: Character;
  private links = new Map<Object3D, Link>();
  private hips: Object3D;
  private sourceHips: Object3D;
  /** Takes a point in the animation's space into the space of the character's hips' parent. */
  private intoHipsParent = new Matrix4();
  private worlds = new Map<Object3D, Quaternion>();
  private spaceInverse = new Matrix4();
  private m = new Matrix4();
  private p = new Vector3();
  private q = new Quaternion();
  private s = new Vector3();

  /** `sourceRest` gives where a joint of the animation's body rests, in the space of its model. */
  constructor(character: Character, source: Humanoid, sourceRest: (joint: Object3D) => Matrix4) {
    this.character = character;
    character.relax();
    const at = (o: Object3D) => new Vector3().setFromMatrixPosition(sourceRest(o));
    const turn = (o: Object3D) => new Quaternion().setFromRotationMatrix(sourceRest(o));
    const targetAt = (o: Object3D) => new Vector3().setFromMatrixPosition(character.rest(o));
    const target = character.body;

    // Stand the character where the animation's body stands, facing the same way, with legs as long.
    const from = frame(target, targetAt);
    const to = frame(source, at);
    const align = to.rotation.clone().multiply(from.rotation.clone().invert());
    const scale = to.legs / from.legs;
    const { object } = character;
    object.quaternion.copy(align);
    object.scale.setScalar(scale);
    object.position.copy(to.hips).sub(from.hips.clone().multiplyScalar(scale).applyQuaternion(align));
    object.updateMatrix();

    this.hips = target.hips;
    this.sourceHips = source.hips;
    const hipsParent = target.hips.parent === object || !target.hips.parent ? new Matrix4() : character.rest(target.hips.parent);
    this.intoHipsParent.multiplyMatrices(object.matrix, hipsParent).invert();

    /** Links a chain of joints, parents first. Returns the bridge used at each joint. */
    const link = (chain: Pair[], fallback: Quaternion): Quaternion[] => {
      let bridge = fallback;
      return chain.map(([t, s], i) => {
        const next = chain[i + 1];
        if (next) {
          const want = at(next[1]).sub(at(s));
          const have = targetAt(next[0]).sub(targetAt(t)).applyQuaternion(align);
          const tiny = (to.legs * 1e-4) ** 2;
          // Several of the character's joints may share one partner, which leaves no direction to follow.
          if (want.lengthSq() > tiny && have.lengthSq() > tiny) bridge = new Quaternion().setFromUnitVectors(have.normalize(), want.normalize());
        }
        const rest = bridge.clone().multiply(align).multiply(new Quaternion().setFromRotationMatrix(character.rest(t)));
        this.links.set(t, { source: s, rest, fromRest: turn(s).invert(), want: new Quaternion() });
        return bridge;
      });
    };

    const still = new Quaternion();
    link([[target.hips, source.hips]], still);
    const chest = source.spine[source.spine.length - 1];
    const trunk: Pair[] = [...spread(target.spine, source.spine, source.hips), ...spread(target.neck, source.neck, chest), [target.head, source.head]];
    const chestBridge = link(trunk, still)[target.spine.length - 1];
    for (const side of ['left', 'right'] as const) {
      const [arm, sourceArm] = [target.arms[side], source.arms[side]];
      const fingers = pairFingers(arm, sourceArm);
      // The middle finger shows best which way a hand points.
      const middle = fingers.find(([t]) => kindOf(t[0]) === 2) ?? fingers[0];
      const chain = armChain(arm, sourceArm, chest);
      const hand = link([...chain, ...(middle ? zip(middle) : [])], chestBridge)[chain.length - 1];
      for (const finger of fingers) if (finger !== middle) link(zip(finger), hand);
      link(legChain(target.legs[side], source.legs[side]), still);
    }

    for (const o of character.nodes) this.worlds.set(o, new Quaternion());
  }

  /** Copies the animation's current pose. `space` is the parent of the animation's model and of the character. */
  update(space: Object3D): void {
    const { m, p, q, s, character } = this;
    this.spaceInverse.copy(space.matrixWorld).invert();
    for (const link of this.links.values()) {
      m.multiplyMatrices(this.spaceInverse, link.source.matrixWorld).decompose(p, q, s);
      link.want.copy(q).multiply(link.fromRest).multiply(link.rest);
    }
    const { object } = character;
    for (const o of character.nodes) {
      const above = o.parent === object ? object.quaternion : this.worlds.get(o.parent!) ?? object.quaternion;
      const world = this.worlds.get(o)!;
      const link = this.links.get(o);
      if (link) {
        o.quaternion.copy(above).invert().multiply(link.want);
        world.copy(link.want);
      } else {
        o.quaternion.copy(character.restingRotation(o));
        world.copy(above).multiply(o.quaternion);
      }
    }
    m.multiplyMatrices(this.spaceInverse, this.sourceHips.matrixWorld);
    this.hips.position.setFromMatrixPosition(m).applyMatrix4(this.intoHipsParent);
    object.updateMatrixWorld(true);
  }

  /** Takes the character away from the animation and back to its resting pose. */
  detach(): void {
    this.character.object.removeFromParent();
    this.character.relax();
  }
}

/** Which way a body faces, where its hips are and how long its legs are, in its resting pose. */
function frame(body: Humanoid, at: (o: Object3D) => Vector3): { rotation: Quaternion; hips: Vector3; legs: number } {
  const hips = at(body.hips);
  const rise = at(body.head).sub(hips).normalize();
  // A resting pose nearly always stands upright. If it doesn't, follow the body instead.
  const up = rise.y < 0.8 ? rise : new Vector3(0, 1, 0);
  const left = at(body.legs.left.upper).sub(at(body.legs.right.upper)).projectOnPlane(up).normalize();
  const forward = new Vector3().crossVectors(left, up);
  const leg = (l: Leg) => at(l.upper).distanceTo(at(l.lower)) + at(l.lower).distanceTo(at(l.foot));
  return {
    rotation: new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(left, up, forward)),
    hips,
    legs: (leg(body.legs.left) + leg(body.legs.right)) / 2,
  };
}

/** Shares out a chain of joints over another chain that may be longer or shorter. The tops always match. */
function spread(target: Object3D[], source: Object3D[], instead: Object3D): Pair[] {
  return target.map((t, i) => [t, source.length ? source[Math.max(0, Math.round(((i + 1) * source.length) / target.length) - 1)] : instead]);
}

function armChain(arm: Arm, source: Arm, chest: Object3D): Pair[] {
  return [
    // A collarbone with no partner moves with the chest.
    ...(arm.clavicle ? [[arm.clavicle, source.clavicle ?? chest] as Pair] : []),
    [arm.upper, source.upper], [arm.lower, source.lower], [arm.hand, source.hand],
  ];
}

function legChain(leg: Leg, source: Leg): Pair[] {
  return [[leg.upper, source.upper], [leg.lower, source.lower], [leg.foot, source.foot], ...(leg.toe && source.toe ? [[leg.toe, source.toe] as Pair] : [])];
}

/** Which finger this is, by name, or -1. */
function kindOf(joint: Object3D): number {
  const name = jointName(joint);
  return FINGERS.findIndex((f) => (typeof f === 'string' ? name.toLowerCase().includes(f) : f.test(name)));
}

/** Fingers that both hands have, matched by name, or by order when the names don't say. */
function pairFingers(arm: Arm, source: Arm): [Object3D[], Object3D[]][] {
  const pairs: [Object3D[], Object3D[]][] = [];
  arm.fingers.forEach((finger, i) => {
    const kind = kindOf(finger[0]);
    const partner = kind >= 0 ? source.fingers.find((f) => kindOf(f[0]) === kind) : arm.fingers.length === source.fingers.length ? source.fingers[i] : undefined;
    if (partner) pairs.push([finger, partner]);
  });
  return pairs;
}

function zip([a, b]: [Object3D[], Object3D[]]): Pair[] {
  return a.slice(0, b.length).map((t, i) => [t, b[i]]);
}
