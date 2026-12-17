import { type AnimationAction, type AnimationClip, AnimationMixer, Box3, Group, type Object3D, PropertyBinding, Vector3 } from 'three';
import { BoneView } from './bones.ts';
import type { LoadedModel } from './load.ts';

const SAMPLES = 16;
const HIPS = /hip|pelvis|bip0*1$|cog/i;

/** A loaded model ready to be posed: plays its clips, draws its bones and can hold it in place. */
export class Rig {
  readonly object = new Group();
  readonly model: LoadedModel;
  bones: BoneView | null = null;
  clip: AnimationClip | null = null;
  private mixer: AnimationMixer;
  private action: AnimationAction | null = null;
  private traveller: Object3D | null = null;
  private start = new Vector3();
  private travel = new Vector3();
  private exact = false;
  private held = true;
  private now = 0;
  private p = new Vector3();

  constructor(model: LoadedModel) {
    this.model = model;
    this.object.add(model.root);
    this.mixer = new AnimationMixer(model.root);
    if (model.bonesOnly) this.showBones(true);
    this.pose(0);
  }

  /** Bones are drawn in world space, so they sit beside the model rather than inside it. */
  addTo(parent: Object3D): void {
    parent.add(this.object);
    if (this.bones) parent.add(this.bones.object);
  }

  get duration(): number {
    return this.clip?.duration ?? 0;
  }

  get time(): number {
    return this.now;
  }

  get hasBones(): boolean {
    let found = false;
    this.model.root.traverse((o) => {
      found ||= !!(o as { isBone?: boolean }).isBone;
    });
    return found;
  }

  /** Whether the current clip moves the whole character across the floor. */
  get travels(): boolean {
    return this.traveller !== null;
  }

  play(index: number): void {
    this.mixer.stopAllAction();
    this.clip = this.model.clips[index] ?? null;
    this.traveller = null;
    this.action = this.clip ? this.mixer.clipAction(this.clip) : null;
    this.action?.play();
    if (this.clip && this.hasBones) this.findTravel(this.clip);
    this.pose(0);
  }

  holdInPlace(held: boolean): void {
    this.held = held;
    this.pose(this.now);
  }

  showBones(shown: boolean): void {
    if (shown === !!this.bones) return;
    if (shown) {
      this.bones = new BoneView(this.model.root, !this.model.bonesOnly);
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
      if (this.exact) {
        traveller.getWorldPosition(p).sub(this.start);
        object.position.set(-p.x, 0, -p.z);
      } else {
        const done = this.duration ? time / this.duration : 0;
        object.position.set(-this.travel.x * done, 0, -this.travel.z * done);
      }
      object.updateMatrixWorld(true);
    }
    this.bones?.update();
  }

  /** The space the model takes up over the whole clip, so the camera never loses it. */
  bounds(): Box3 {
    const box = new Box3();
    const now = this.now;
    if (this.model.bonesOnly || (this.clip && this.hasBones)) {
      const joints = this.bones?.joints ?? [];
      const steps = this.duration > 0 ? SAMPLES : 1;
      for (let i = 0; i < steps; i++) {
        this.pose(steps > 1 ? (this.duration * i) / (steps - 1) : now);
        if (this.model.bonesOnly) for (const j of joints) box.expandByPoint(this.p.setFromMatrixPosition(j.matrixWorld));
        else if (i % 5 === 0) box.union(new Box3().setFromObject(this.model.root));
      }
      this.pose(now);
    } else {
      box.setFromObject(this.model.root);
    }
    return box;
  }

  dispose(): void {
    this.bones?.dispose();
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

  /**
   * Finds the bone that carries the character across the floor. If that's a separate
   * root bone, its motion can be cancelled exactly. If it's the hips, only the overall
   * drift is removed, which keeps their natural sway.
   */
  private findTravel(clip: AnimationClip): void {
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

    this.sample(0);
    const height = new Box3().setFromPoints(
      moving.map(({ node }) => node.getWorldPosition(new Vector3())),
    ).getSize(new Vector3()).length();
    for (const { node } of moving.slice(0, 4)) {
      const path: Vector3[] = [];
      for (let i = 0; i < SAMPLES; i++) {
        this.sample((clip.duration * i) / (SAMPLES - 1));
        path.push(node.getWorldPosition(new Vector3()));
      }
      const farthest = Math.max(...path.map((q) => Math.hypot(q.x - path[0].x, q.z - path[0].z)));
      if (farthest < Math.max(height * 0.08, 1e-4)) continue;
      this.traveller = node;
      this.exact = !HIPS.test(node.name);
      this.start.copy(path[0]);
      this.travel.subVectors(path[SAMPLES - 1], path[0]);
      return;
    }
  }
}
