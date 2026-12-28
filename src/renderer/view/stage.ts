import {
  type Box3, DirectionalLight, GridHelper, Group, HemisphereLight, Mesh, NeutralToneMapping, PerspectiveCamera, PlaneGeometry,
  PMREMGenerator, Scene, ShadowMaterial, Vector3, type WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { themeColor } from '../ui/dom.ts';

const VIEW = new Vector3(0.62, 0.38, 1).normalize();

/** The studio a model stands in: light, floor and camera, scaled to fit whatever is placed there. */
export class Stage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(32, 1, 0.1, 100);
  readonly holder = new Group();
  /** Where the camera looks when the model is fitted in view, and from how far. */
  readonly target = new Vector3();
  distance = 1;
  private floor = new Group();
  private grid: GridHelper | null = null;
  private radius = 1;
  private shadow: Mesh;
  private sun = new DirectionalLight(0xffffff, 1.7);

  constructor(renderer: WebGLRenderer) {
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    const pmrem = new PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5;
    pmrem.dispose();
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.radius = 5;
    this.shadow = new Mesh(new PlaneGeometry(1, 1), new ShadowMaterial({ opacity: 0.28 }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.receiveShadow = true;
    this.floor.add(this.shadow);
    this.scene.add(this.holder, this.floor, this.sun, this.sun.target, new HemisphereLight(0xffffff, 0x6b7066, 0.35));
  }

  /**
   * Scales the floor and light to the model, and points the camera at it. `room` is the space to show, standing on the
   * same floor: the model's own size, or more to see it at the same scale as a bigger one.
   */
  fit(box: Box3, aspect: number, margin = 1.12, room = box.getSize(new Vector3())): void {
    const center = box.getCenter(new Vector3());
    const own = Math.max(box.getSize(new Vector3()).length() / 2, 1e-5);
    const radius = Math.max(room.length() / 2, 1e-5);

    this.sun.position.copy(center).add(new Vector3(0.5, 1.1, 0.75).normalize().multiplyScalar(own * 4));
    this.sun.target.position.copy(center);
    const lens = this.sun.shadow.camera;
    lens.left = lens.bottom = -own * 1.5;
    lens.right = lens.top = own * 1.5;
    lens.near = own * 0.5;
    lens.far = own * 8;
    lens.updateProjectionMatrix();
    this.sun.shadow.normalBias = own * 0.004;

    this.floor.position.set(center.x, box.min.y - own * 0.001, center.z);
    this.shadow.scale.setScalar(own * 8);
    this.drawGrid(radius);

    this.camera.aspect = aspect;
    this.camera.near = radius / 100;
    this.camera.far = radius * 60;
    this.target.set(center.x, box.min.y + room.y / 2, center.z);
    this.distance = this.reach(room, margin);
    this.camera.position.copy(this.target).addScaledVector(VIEW, this.distance);
    this.camera.lookAt(this.target);
    this.camera.updateProjectionMatrix();
  }

  showFloor(grid: boolean, shadow: boolean): void {
    if (this.grid) this.grid.visible = grid;
    this.shadow.visible = shadow;
  }

  /** The closest distance at which every corner of the box is still in view. */
  private reach(size: Vector3, margin: number): number {
    const back = VIEW;
    const right = new Vector3(0, 1, 0).cross(back).normalize();
    const up = back.clone().cross(right);
    const tan = Math.tan((this.camera.fov * Math.PI) / 360) / margin;
    let distance = 0;
    const corner = new Vector3();
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5).multiply(size);
      const reach = Math.max(Math.abs(corner.dot(up)) / tan, Math.abs(corner.dot(right)) / (tan * this.camera.aspect));
      distance = Math.max(distance, reach + corner.dot(back));
    }
    return Math.max(distance, size.length() * 0.3, 1e-4);
  }

  /** Draws the floor again in the colours of the current look, light or dark. */
  restyle(): void {
    this.drawGrid(this.radius);
  }

  private drawGrid(radius: number): void {
    this.radius = radius;
    const visible = this.grid?.visible ?? true;
    if (this.grid) {
      this.grid.geometry.dispose();
      this.grid.removeFromParent();
    }
    const cell = 10 ** Math.floor(Math.log10(radius * 1.2));
    const cells = Math.ceil((radius * 5) / cell) * 2;
    this.grid = new GridHelper(cell * cells, cells, themeColor('floor-major', '#5b5b5b'), themeColor('floor-minor', '#333333'));
    this.grid.visible = visible;
    this.floor.add(this.grid);
  }
}
