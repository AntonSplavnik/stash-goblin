import { type AnimationAction, type AnimationClip, AnimationMixer, Box3, Group, type Mesh, type Object3D, PropertyBinding, Vector3 } from 'three';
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
  private hips: Object3D | null = null;
  private hipsStart = 0;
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

  private get hasShapes(): boolean {
    let found = false;
    this.model.root.traverse((o) => {
      found ||= !!(o as Mesh).morphTargetInfluences?.length;
    });
    return found;
  }

  /** Whether the current clip moves the whole character across the floor. */
  get travels(): boolean {
    return this.traveller !== null;
  }

  /** How far the character has risen or dropped, for clips such as long falls. The camera should follow it. */
  get rise(): number {
    return this.hips ? this.hips.getWorldPosition(this.p).y - this.hipsStart : 0;
  }

  play(index: number): void {
    this.mixer.stopAllAction();
    this.clip = this.model.clips[index] ?? null;
    this.traveller = null;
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

  /** The space the model takes up over the whole clip, not counting its rise, so the camera never loses it. */
  bounds(): Box3 {
    if (!this.clip || !this.duration || !this.hasBones) return this.poseBounds();
    const box = new Box3();
    const now = this.now;
    // Measuring a mesh means moving every vertex, so look at fewer moments.
    const steps = this.model.bonesOnly ? SAMPLES : 4;
    for (let i = 0; i < steps; i++) {
      this.pose((this.duration * i) / (steps - 1));
      const { rise } = this;
      box.union(this.poseBounds().translate(this.p.set(0, -rise, 0)));
    }
    this.pose(now);
    return box;
  }

  /** The space the model takes up right now. */
  poseBounds(): Box3 {
    // For a face with blend shapes the quick measurement covers every possible expression at once.
    if (!this.model.bonesOnly) return new Box3().setFromObject(this.model.root, this.hasShapes);
    return new Box3().setFromPoints((this.bones?.joints ?? []).map((j) => new Vector3().setFromMatrixPosition(j.matrixWorld)));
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

  private findRise(clip: AnimationClip, hips: Object3D | undefined, height: number): void {
    if (!hips) return;
    const heights: number[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      this.sample((clip.duration * i) / (SAMPLES - 1));
      heights.push(hips.getWorldPosition(this.p).y);
    }
    // Ordinary hops and crouches look better against a still floor.
    if (Math.max(...heights) - Math.min(...heights) < height * 0.75) return;
    this.hips = hips;
    this.hipsStart = heights[0];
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
    this.findRise(clip, moving.find(({ node }) => HIPS.test(node.name))?.node, height);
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
