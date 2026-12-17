import {
  type Bone, BufferGeometry, Color, Float32BufferAttribute, Group, InstancedMesh, Matrix4, MeshStandardMaterial, type Object3D,
  Quaternion, SphereGeometry, Vector3,
} from 'three';

/** Rig helpers that don't belong to the visible body: IK targets, twist and corrective bones, sockets. */
const HELPER =
  /^ik_|^VB[ _]|twist|corrective|latissimus|_(bck|fwd|in|out|scap|pec|tricep|bicep|lwr|knee|kneeBack|inner|outer)(_|$)|^(interaction|center_of_mass|attach)$|^weapon|handslot|_end$|_end_|_nub$/i;
/** A stick from here to the hips would only show how far the character has travelled. */
const ORIGIN = /^(root|armature|reference|scene|rootnode)$/i;
const LEFT = /(^|[_.\s:])l($|[_.\s])|left/i;
const RIGHT = /(^|[_.\s:])r($|[_.\s])|right/i;

const CENTER_COLOR = new Color(0xd8ddd0);
const LEFT_COLOR = new Color(0x7fc8e8);
const RIGHT_COLOR = new Color(0xf0a35e);
const UP = new Vector3(0, 1, 0);

/** Draws a skeleton as solid bones, blue on the left side of the body and orange on the right. */
export class BoneView {
  readonly object = new Group();
  /** The bones that make up the visible body. */
  readonly joints: Object3D[];
  private links: { from: Object3D; to: Object3D }[] = [];
  private sticks: InstancedMesh;
  private balls: InstancedMesh;
  private thickness = 1;
  private a = new Vector3();
  private b = new Vector3();
  private dir = new Vector3();
  private scale = new Vector3();
  private turn = new Quaternion();
  private matrix = new Matrix4();

  constructor(root: Object3D, overlay: boolean) {
    const bones: Object3D[] = [];
    root.traverse((o) => {
      if ((o as Bone).isBone) bones.push(o);
    });
    const body = bones.filter((b) => !HELPER.test(b.name) && !ORIGIN.test(b.name));
    // An unfamiliar rig might match the helper names by accident, so never hide most of it.
    this.joints = body.length >= 3 ? body : bones;
    const shown = new Set(this.joints);
    for (const to of this.joints) {
      let from = to.parent;
      while (from && !shown.has(from)) from = from.parent;
      if (from) this.links.push({ from, to });
    }

    const material = new MeshStandardMaterial({ roughness: 0.55, metalness: 0, depthTest: !overlay, transparent: overlay, opacity: overlay ? 0.9 : 1 });
    this.sticks = new InstancedMesh(stickGeometry(), material, Math.max(1, this.links.length));
    this.balls = new InstancedMesh(new SphereGeometry(1, 12, 8), material, Math.max(1, this.joints.length));
    this.sticks.count = this.links.length;
    this.links.forEach(({ to }, i) => this.sticks.setColorAt(i, colorOf(to.name)));
    this.joints.forEach((joint, i) => this.balls.setColorAt(i, colorOf(joint.name)));
    for (const mesh of [this.sticks, this.balls]) {
      mesh.frustumCulled = false;
      mesh.castShadow = !overlay;
      mesh.renderOrder = overlay ? 10 : 0;
      this.object.add(mesh);
    }
  }

  /** Bone thickness follows the size of the character, whatever units it was made in. */
  setSize(height: number): void {
    this.thickness = height * 0.011;
  }

  /** Call after the skeleton has moved. */
  update(): void {
    const { a, b, dir, scale, turn, matrix, thickness } = this;
    this.links.forEach(({ from, to }, i) => {
      a.setFromMatrixPosition(from.matrixWorld);
      b.setFromMatrixPosition(to.matrixWorld);
      dir.subVectors(b, a);
      const length = dir.length();
      turn.setFromUnitVectors(UP, length > 0 ? dir.divideScalar(length) : UP);
      const width = Math.min(thickness * 1.7, length * 0.22);
      this.sticks.setMatrixAt(i, matrix.compose(a, turn, scale.set(width, length, width)));
    });
    turn.identity();
    this.joints.forEach((joint, i) => {
      a.setFromMatrixPosition(joint.matrixWorld);
      const radius = thickness * (/^head$|[:_]head$/i.test(joint.name) ? 3.2 : isSmall(joint.name) ? 0.45 : 0.9);
      this.balls.setMatrixAt(i, matrix.compose(a, turn, scale.setScalar(radius)));
    });
    this.sticks.instanceMatrix.needsUpdate = true;
    this.balls.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.sticks.geometry.dispose();
    this.balls.geometry.dispose();
    (this.sticks.material as MeshStandardMaterial).dispose();
    this.sticks.dispose();
    this.balls.dispose();
  }
}

const isSmall = (name: string) => /thumb|index|middle|ring|pinky|finger|metacarpal|eye|jaw/i.test(name);

function colorOf(name: string): Color {
  if (LEFT.test(name)) return LEFT_COLOR;
  return RIGHT.test(name) ? RIGHT_COLOR : CENTER_COLOR;
}

/** A unit-long stretched diamond standing on the origin, the way Blender draws bones. */
function stickGeometry(): BufferGeometry {
  const ring = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([x, z]) => [x, 0.16, z]);
  const points: number[] = [];
  for (let i = 0; i < 4; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % 4];
    points.push(0, 0, 0, ...p, ...q, 0, 1, 0, ...q, ...p);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.computeVertexNormals();
  return geometry;
}
