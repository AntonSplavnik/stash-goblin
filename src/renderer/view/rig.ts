import { type AnimationAction, type AnimationClip, AnimationMixer, Box3, Group, type Mesh, type Object3D, PropertyBinding, type SkinnedMesh, Vector3 } from 'three';
import { BoneView } from './bones.ts';
import { findHumanoid } from './humanoid.ts';
import { bodyJoints, jointName } from './joints.ts';
import type { LoadedModel } from './load.ts';
import { Mannequin } from './mannequin.ts';

const SAMPLES = 16;
/** How finely to trace the route of a travelling character. */
const STEP_SECONDS = 0.2;
const MAX_STEPS = 400;
const SMOOTH_SECONDS = 1;
const HIPS = /hips|(^|[_.\s:-])hip([_.\s-]|$)|pelvis|bip0*1$|(^|[_.\s:-])cog$/i;

/** How to show a file that has motion but no model of its own. */
export const LOOKS = ['Character', 'Bones', 'Both'] as const;
export type Look = (typeof LOOKS)[number];

/** A loaded model ready to be posed: plays its clips, draws its bones and can hold it in place. */
export class Rig {
  readonly object = new Group();
  readonly model: LoadedModel;
  bones: BoneView | null = null;
  /** A default body for motion-only files. Null if the skeleton isn't a person. */
  readonly mannequin: Mannequin | null = null;
  clip: AnimationClip | null = null;
  private mixer: AnimationMixer;
  private action: AnimationAction | null = null;
  private traveller: Object3D | null = null;
  private start = new Vector3();
  /** The route of the hips without their sway, at even steps through the clip. Null if a root bone does the travelling. */
  private route: Vector3[] | null = null;
  private held = true;
  private hips: Object3D | null = null;
  private hipsStart = 0;
  private now = 0;
  private p = new Vector3();
  /** Holds the model so it can be turned without touching the model's own rotation. */
  private stand = new Group();
  private joints: Object3D[];

  constructor(model: LoadedModel, look: Look = 'Character') {
    this.model = model;
    this.object.add(this.stand);
    this.stand.add(model.root);
    this.mixer = new AnimationMixer(model.root);
    this.joints = bodyJoints(model.root);
    if (model.bonesOnly) {
      // The body is shaped around the resting pose, so this has to happen before any clip plays.
      this.object.updateMatrixWorld(true);
      const body = findHumanoid(this.joints);
      if (body) this.mannequin = new Mannequin(body);
    }
    this.setLook(look);
    this.pose(0);
  }

  /** Switches a motion-only file between its default body and its bare skeleton. */
  setLook(look: Look): void {
    if (!this.model.bonesOnly) return;
    if (this.mannequin) this.mannequin.object.visible = look !== 'Bones';
    this.showBones(false);
    if (!this.mannequin || look !== 'Character') this.showBones(true, !!this.mannequin && look === 'Both');
  }

  /** Bones are drawn in world space, so they sit beside the model rather than inside it. */
  addTo(parent: Object3D): void {
    parent.add(this.object);
    if (this.mannequin) parent.add(this.mannequin.object);
    if (this.bones) parent.add(this.bones.object);
  }

  get duration(): number {
    return this.clip?.duration ?? 0;
  }

  get time(): number {
    return this.now;
  }

  get hasBones(): boolean {
    return this.joints.length > 0;
  }

  /** Whether the current clip moves the whole character across the floor. */
  get travels(): boolean {
    return this.traveller !== null;
  }

  /** Quarter turns forwards, for models that were saved lying on their front. Restarts the clip. */
  setTurn(turns: number): void {
    this.stand.rotation.x = (-turns * Math.PI) / 2;
    if (this.clip) this.play(this.model.clips.indexOf(this.clip));
    else this.pose(0);
  }

  /** How far the character has risen or dropped, for clips such as long falls. The camera should follow it. */
  get rise(): number {
    return this.hips ? this.hips.getWorldPosition(this.p).y - this.hipsStart : 0;
  }

  play(index: number): void {
    this.mixer.stopAllAction();
    this.clip = this.model.clips[index] ?? null;
    this.traveller = null;
    this.route = null;
    this.hips = null;
    this.action = this.clip ? this.mixer.clipAction(this.clip) : null;
    this.action?.play();
    if (this.clip && this.hasBones) this.findTravel(this.clip);
    this.pose(0);
  }

  holdInPlace(held: boolean): void {
    this.held = held;
    this.pose(this.now);
  }

  showBones(shown: boolean, overlay = !this.model.bonesOnly): void {
    if (shown === !!this.bones) return;
    if (shown) {
      this.bones = new BoneView(this.model.root, overlay);
      this.object.parent?.add(this.bones.object);
      this.pose(this.now);
      this.bones.setSize(this.bounds().getSize(this.p).length() * 0.8);
    } else {
      this.bones?.dispose();
      this.bones = null;
    }
    this.pose(this.now);
  }

  pose(time: number): void {
    this.now = time;
    this.sample(time);
    const { traveller, object, p } = this;
    if (traveller && this.held) {
      if (this.route) {
        const at = this.duration ? (time / this.duration) * (this.route.length - 1) : 0;
        const i = Math.min(Math.floor(at), this.route.length - 2);
        p.lerpVectors(this.route[i], this.route[i + 1], at - i).sub(this.start);
      } else {
        traveller.getWorldPosition(p).sub(this.start);
      }
      object.position.set(-p.x, 0, -p.z);
      object.updateMatrixWorld(true);
    }
    this.bones?.update();
  }

  /** The space the model takes up over the whole clip, not counting its rise, so the camera never loses it. */
  bounds(): Box3 {
    const { duration, joints } = this;
    const box = this.poseBounds();
    if (!duration || !joints.length) return box;
    // Measuring a mesh means moving every vertex. So measure how far it sticks out from its
    // joints once, and then only follow the joints.
    const margin = new Vector3();
    if (!this.model.bonesOnly) {
      const bare = this.jointBounds();
      margin.max(bare.min.clone().sub(box.min)).max(box.max.clone().sub(bare.max));
    }
    const now = this.now;
    const whole = new Box3();
    for (let i = 0; i < SAMPLES; i++) {
      this.pose(this.moment(i / (SAMPLES - 1)));
      const { rise } = this;
      const pose = this.model.bonesOnly ? this.poseBounds() : this.jointBounds().expandByVector(margin);
      whole.union(pose.translate(this.p.set(0, -rise, 0)));
    }
    this.pose(now);
    return whole;
  }

  /** The space the model takes up right now. */
  poseBounds(): Box3 {
    if (this.model.bonesOnly) {
      const box = this.jointBounds();
      return this.mannequin?.reach(box) ?? box;
    }
    let shapes = false;
    this.model.root.traverse((o) => {
      // three measures a skinned mesh once and keeps the answer, even after it has moved.
      if ((o as SkinnedMesh).isSkinnedMesh) (o as SkinnedMesh).computeBoundingBox();
      shapes ||= !!(o as Mesh).morphTargetInfluences?.length;
    });
    // For a face with blend shapes the quick measurement covers every possible expression at once.
    return new Box3().setFromObject(this.model.root, shapes);
  }

  private jointBounds(): Box3 {
    return new Box3().setFromPoints(this.joints.map((j) => new Vector3().setFromMatrixPosition(j.matrixWorld)));
  }

  /** A time in the clip from 0 to 1. Mocap often opens with one stray frame of a T-pose elsewhere, so skip that. */
  private moment(fraction: number): number {
    const first = Math.min(0.1, this.duration * 0.05);
    return first + (this.duration - first) * fraction;
  }

  dispose(): void {
    this.bones?.dispose();
    this.mannequin?.dispose();
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model.root);
    this.object.removeFromParent();
  }

  private sample(time: number): void {
    if (this.action) {
      this.action.time = Math.min(time, this.duration);
      this.mixer.update(0);
    }
    this.object.position.set(0, 0, 0);
    this.object.updateMatrixWorld(true);
  }

  private findRise(hips: Object3D | undefined, height: number): void {
    if (!hips) return;
    const levels: number[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      this.sample(this.moment(i / (SAMPLES - 1)));
      levels.push(hips.getWorldPosition(this.p).y);
    }
    // Ordinary hops and crouches look better against a still floor.
    if (Math.max(...levels) - Math.min(...levels) < height * 0.75) return;
    this.hips = hips;
    this.hipsStart = levels[0];
  }

  /**
   * Finds the joint that carries the character across the floor. If that's a separate root
   * bone, its motion can be cancelled exactly. If it's the hips, cancelling everything would
   * freeze their natural sway, so only a smoothed version of their route is removed.
   */
  private findTravel(clip: AnimationClip): void {
    // Only bodies walk. On anything else, such as a gun being reloaded, all movement matters.
    if (!this.joints.some((j) => HIPS.test(jointName(j)))) return;
    const moving: { node: Object3D; depth: number }[] = [];
    for (const track of clip.tracks) {
      if (!track.name.endsWith('.position')) continue;
      const node = PropertyBinding.findNode(this.model.root, PropertyBinding.parseTrackName(track.name).nodeName) as Object3D | null;
      if (!node) continue;
      let depth = 0;
      for (let up = node.parent; up; up = up.parent) depth++;
      moving.push({ node, depth });
    }
    moving.sort((a, b) => a.depth - b.depth);
    if (!moving.length) return;

    this.sample(this.moment(0));
    const height = this.jointBounds().getSize(new Vector3()).length();
    this.findRise(moving.find(({ node }) => HIPS.test(jointName(node)))?.node, height);
    const steps = Math.min(MAX_STEPS, Math.max(SAMPLES, Math.ceil(clip.duration / STEP_SECONDS)));
    for (const { node } of moving.slice(0, 4)) {
      const path: Vector3[] = [];
      for (let i = 0; i <= steps; i++) {
        this.sample(Math.max(this.moment(0), (clip.duration * i) / steps));
        path.push(node.getWorldPosition(new Vector3()));
      }
      const farthest = Math.max(...path.map((q) => Math.hypot(q.x - path[0].x, q.z - path[0].z)));
      if (farthest < Math.max(height * 0.08, 1e-4)) continue;
      this.traveller = node;
      this.start.copy(path[0]);
      if (HIPS.test(jointName(node))) this.route = smooth(path, Math.round((SMOOTH_SECONDS * steps) / clip.duration));
      return;
    }
  }
}

/** Averages each point with its neighbours. The window narrows towards the ends, so a straight walk stays exact. */
function smooth(path: Vector3[], reach: number): Vector3[] {
  return path.map((_, i) => {
    const window = Math.min(reach, i, path.length - 1 - i);
    const sum = new Vector3();
    for (let j = i - window; j <= i + window; j++) sum.add(path[j]);
    return sum.divideScalar(window * 2 + 1);
  });
}
