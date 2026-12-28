import {
  type Box3, CanvasTexture, DirectionalLight, GridHelper, Group, HemisphereLight, Mesh, NeutralToneMapping, PerspectiveCamera, PlaneGeometry,
  PMREMGenerator, Scene, ShadowMaterial, SRGBColorSpace, type Texture, Vector3, type WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Lighting } from '../../shared/types.ts';
import { themeColor } from '../ui/dom.ts';
import { panorama, type Setup, SETUPS } from './lighting.ts';

const VIEW = new Vector3(0.62, 0.38, 1).normalize();
/** Studio lighting: a soft room, an even glow from above and one lamp. Thumbnails are made in it, so changing it means redrawing them all. */
const STUDIO = { key: { from: new Vector3(0.5, 1.1, 0.75).normalize(), color: '#ffffff', intensity: 1.7, blur: 5, shadow: 0.28 }, room: 0.5, glow: 0.35 };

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
  private shadow: Mesh<PlaneGeometry, ShadowMaterial>;
  private sun = new DirectionalLight();
  private glow = new HemisphereLight(0xffffff, 0x6b7066, STUDIO.glow);
  private renderer: WebGLRenderer;
  private lighting: Lighting = 'Studio';
  /** Null for Studio, whose backdrop and lines are the app's own colours. */
  private setup: Setup | null = null;
  /** Surroundings and backdrops that were used before, since making them takes a moment. */
  private made = new Map<Lighting, { around: Texture; backdrop: Texture | null }>();
  /** The middle of the model and half its size across, for aiming the light. */
  private center = new Vector3();
  private own = 1;

  constructor(renderer: WebGLRenderer) {
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    this.renderer = renderer;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.shadow = new Mesh(new PlaneGeometry(1, 1), new ShadowMaterial());
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.receiveShadow = true;
    this.floor.add(this.shadow);
    this.scene.add(this.holder, this.floor, this.sun, this.sun.target, this.glow);
    this.shine();
  }

  /** Puts the model in other light, with the backdrop that belongs to it. */
  light(lighting: Lighting): void {
    if (lighting === this.lighting) return;
    this.lighting = lighting;
    this.setup = lighting === 'Studio' ? null : SETUPS[lighting];
    this.shine();
    this.aim();
    this.drawGrid(this.radius);
  }

  /** What to draw a wireframe in so it shows up against the backdrop. */
  get wireColor(): string {
    return this.setup?.lines.wire ?? themeColor('soft');
  }

  private shine(): void {
    const { scene, sun, setup } = this;
    const { color, intensity, blur, shadow } = (setup ?? STUDIO).key;
    let made = this.made.get(this.lighting);
    if (!made) this.made.set(this.lighting, (made = this.surround()));
    scene.environment = made.around;
    scene.environmentIntensity = setup ? 1 : STUDIO.room;
    scene.background = made.backdrop;
    this.glow.intensity = setup ? 0 : STUDIO.glow;
    sun.color.set(color);
    sun.intensity = intensity;
    sun.shadow.radius = blur;
    this.shadow.material.opacity = shadow;
  }

  private surround(): { around: Texture; backdrop: Texture | null } {
    const pmrem = new PMREMGenerator(this.renderer);
    try {
      if (!this.setup) return { around: pmrem.fromScene(new RoomEnvironment(), 0.04).texture, backdrop: null };
      const picture = panorama(this.setup);
      const around = pmrem.fromEquirectangular(picture).texture;
      picture.dispose();
      return { around, backdrop: paintBackdrop(this.setup.backdrop) };
    } finally {
      pmrem.dispose();
    }
  }

  private aim(): void {
    this.sun.position.copy(this.center).addScaledVector((this.setup ?? STUDIO).key.from, this.own * 4);
    this.sun.target.position.copy(this.center);
  }

  /**
   * Scales the floor and light to the model, and points the camera at it. `room` is the space to show, standing on the
   * same floor: the model's own size, or more to see it at the same scale as a bigger one. `shape` is the width to height
   * that has to fit it, if that's not the camera's own.
   */
  fit(box: Box3, aspect: number, margin = 1.12, room = box.getSize(new Vector3()), shape = aspect): void {
    const center = box.getCenter(new Vector3());
    const own = Math.max(box.getSize(new Vector3()).length() / 2, 1e-5);
    const radius = Math.max(room.length() / 2, 1e-5);

    this.center.copy(center);
    this.own = own;
    this.aim();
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
    this.distance = this.reach(room, margin, shape);
    this.camera.position.copy(this.target).addScaledVector(VIEW, this.distance);
    this.camera.lookAt(this.target);
    this.camera.updateProjectionMatrix();
  }

  showFloor(grid: boolean, shadow: boolean): void {
    if (this.grid) this.grid.visible = grid;
    this.shadow.visible = shadow;
  }

  /** The closest distance at which every corner of the box is still in view. */
  private reach(size: Vector3, margin: number, aspect: number): number {
    const back = VIEW;
    const right = new Vector3(0, 1, 0).cross(back).normalize();
    const up = back.clone().cross(right);
    const tan = Math.tan((this.camera.fov * Math.PI) / 360) / margin;
    let distance = 0;
    const corner = new Vector3();
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5).multiply(size);
      const reach = Math.max(Math.abs(corner.dot(up)) / tan, Math.abs(corner.dot(right)) / (tan * aspect));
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
    const { major, minor } = this.setup?.lines ?? { major: themeColor('floor-major', '#5b5b5b'), minor: themeColor('floor-minor', '#333333') };
    this.grid = new GridHelper(cell * cells, cells, major, minor);
    this.grid.visible = visible;
    this.floor.add(this.grid);
  }
}

/** The same soft glow as behind the other previews (.screen in style.css), in the colours of the lighting. */
function paintBackdrop([middle, edge]: [string, string]): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const paint = canvas.getContext('2d')!;
  const glow = paint.createRadialGradient(256, 180, 0, 256, 180, 440);
  glow.addColorStop(0, middle);
  glow.addColorStop(1, edge);
  paint.fillStyle = glow;
  paint.fillRect(0, 0, 512, 512);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
