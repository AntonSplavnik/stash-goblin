import { Box3Helper, type Camera, Group, type Mesh, type Object3D, Raycaster, type Scene, Vector2, Vector3 } from 'three';
import { themeColor } from '../ui/dom.ts';
import { findPieces, MovingPiece, type Piece, StatePiece } from './pieces.ts';

const MOVE_SECONDS = 0.35;
const FULL_TURN_SECONDS = 1.2;
const ROTOR_SPEED = Math.PI * 2;
/** A press that travels less than this is a click. */
const CLICK_PIXELS = 4;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

interface Move {
  from: number;
  to: number;
  time: number;
  seconds: number;
}

interface Grab {
  pointer: number;
  /** What a click works. */
  clicked: Piece;
  /** What a drag moves. A light has nothing to drag, but the lamp it's on may. */
  dragged: MovingPiece | null;
  start: Vector2;
  value: number;
  dragging: boolean;
  follow: (at: Vector2) => number;
}

/** Lets the pointer work the pieces of a model: click to open or switch one, drag to move it by hand. */
export class Interact {
  pieces: Piece[] = [];
  /** The piece last clicked, or picked from the list. */
  chosen: Piece | null = null;
  /** A piece has moved, so the model needs drawing. */
  onMove: () => void = () => {};
  /** Another piece was chosen. */
  onChoose: () => void = () => {};
  private on = false;
  private root: Object3D | null = null;
  private canvas: HTMLCanvasElement;
  private camera: Camera;
  private scene: Scene;
  private moves = new Map<Piece, Move>();
  private running = new Set<MovingPiece>();
  private grab: Grab | null = null;
  private pointer: Vector2 | null = null;
  private hovered: Piece | null = null;
  private outline = new Group();
  private outlined: Object3D | null = null;

  /** Make this before anything else that listens to the canvas, so a press on a piece doesn't also turn the model. */
  constructor(canvas: HTMLCanvasElement, camera: Camera, scene: Scene) {
    this.canvas = canvas;
    this.camera = camera;
    this.scene = scene;
    this.outline.matrixAutoUpdate = false;
    canvas.addEventListener('pointerdown', (e) => this.press(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.release(e));
    canvas.addEventListener('pointercancel', () => this.letGo());
    canvas.addEventListener('pointerleave', () => {
      this.pointer = null;
      if (!this.grab) this.hover(null);
    });
  }

  /** Finds the pieces of a model. Those that its clips move are left to the clips. */
  show(root: Object3D, animated: ReadonlySet<Object3D>): void {
    this.clear();
    this.root = root;
    this.pieces = findPieces(root, animated);
    this.chosen = this.pieces[0] ?? null;
  }

  clear(): void {
    this.letGo();
    this.hover(null);
    this.moves.clear();
    this.running.clear();
    this.pointer = null;
    this.root = null;
    this.pieces = [];
    this.chosen = null;
  }

  setOn(on: boolean): void {
    this.on = on;
    this.letGo();
    this.hover(null);
  }

  /** Puts every piece back where the file has it. */
  reset(): void {
    this.moves.clear();
    this.running.clear();
    for (const piece of this.pieces) piece.reset();
    this.onMove();
  }

  get isChanged(): boolean {
    return this.running.size > 0 || this.moves.size > 0 || this.pieces.some((p) => p.value !== 0);
  }

  choose(piece: Piece): void {
    if (piece === this.chosen) return;
    this.chosen = piece;
    this.onChoose();
  }

  /** Moves a piece straight to a value, as a slider does. */
  set(piece: Piece, value: number): void {
    this.moves.delete(piece);
    if (piece instanceof MovingPiece) this.running.delete(piece);
    piece.set(value);
    this.onMove();
  }

  /** Does what a click on the piece does. */
  use(piece: Piece): void {
    if (piece instanceof StatePiece) return this.set(piece, piece.next());
    if (!(piece instanceof MovingPiece)) return;
    const { runs, springs, max } = piece.motion;
    if (runs && !reducedMotion.matches) {
      if (!this.running.delete(piece)) this.running.add(piece);
      return this.onMove();
    }
    if (springs) piece.set(0);
    // A second click while it's still moving sends it on from where it was going.
    const now = piece.value;
    const going = this.moves.get(piece);
    if (going) piece.set(going.to);
    const to = springs ? max : piece.next();
    piece.set(now);
    if (reducedMotion.matches) return this.set(piece, springs ? 0 : to);
    this.moves.set(piece, { from: now, to, time: 0, seconds: piece.motion.kind === 'spin' ? FULL_TURN_SECONDS : MOVE_SECONDS });
    this.onMove();
  }

  /** Carries on with everything that's moving. */
  tick(step: number): void {
    if (this.pointer && this.on && !this.grab) {
      this.hover(this.pieceAt(this.pointer)?.clicked ?? null);
      this.pointer = null;
    }
    for (const [piece, move] of this.moves) {
      move.time = Math.min(move.seconds, move.time + step);
      const t = move.time / move.seconds;
      piece.set(move.from + (move.to - move.from) * (t * t * (3 - 2 * t)));
      if (t < 1) continue;
      this.moves.delete(piece);
      if (!(piece instanceof MovingPiece)) continue;
      // A full turn ends where it began.
      if (piece.motion.kind === 'spin') piece.set(settle(piece.value));
      else if (piece.motion.springs && move.to > 0) this.moves.set(piece, { from: move.to, to: 0, time: 0, seconds: move.seconds });
    }
    for (const piece of this.running) piece.set((piece.value + step * ROTOR_SPEED) % (Math.PI * 2));
    if (this.moves.size || this.running.size) this.onMove();
    if (this.outlined) this.placeOutline();
  }

  /** Draws the outline in the colours of the current theme. */
  restyle(): void {
    const { hovered } = this;
    this.hover(null);
    this.hover(hovered);
  }

  private press(e: PointerEvent): void {
    if (!this.on || this.grab || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return;
    const at = this.locate(e);
    const found = this.pieceAt(at);
    if (!found) return;
    // The controls that turn the model listen on the same canvas.
    e.stopImmediatePropagation();
    this.canvas.setPointerCapture(e.pointerId);
    const { clicked, dragged, point } = found;
    this.grab = {
      pointer: e.pointerId, clicked, dragged, start: at, value: dragged?.value ?? 0, dragging: false,
      follow: dragged ? this.follow(dragged, point, at) : () => 0,
    };
    this.hover(clicked);
  }

  private move(e: PointerEvent): void {
    const { grab } = this;
    if (!grab) {
      // Any button held means the model is being turned.
      if (this.on && this.root && !e.buttons) this.pointer = this.locate(e);
      return;
    }
    if (e.pointerId !== grab.pointer) return;
    e.stopImmediatePropagation();
    const at = this.locate(e);
    if (!grab.dragging) {
      if (!grab.dragged || at.distanceTo(grab.start) < CLICK_PIXELS) return;
      grab.dragging = true;
      this.canvas.style.cursor = 'grabbing';
      this.choose(grab.dragged);
      this.hover(grab.dragged);
    }
    this.set(grab.dragged!, grab.follow(at));
  }

  private release(e: PointerEvent): void {
    const { grab } = this;
    if (!grab || e.pointerId !== grab.pointer) return;
    e.stopImmediatePropagation();
    this.letGo();
    if (!grab.dragging && this.locate(e).distanceTo(grab.start) < CLICK_PIXELS) {
      this.choose(grab.clicked);
      this.use(grab.clicked);
    }
    this.pointer = this.locate(e);
  }

  private letGo(): void {
    const { grab } = this;
    this.grab = null;
    if (!grab) return;
    this.canvas.style.cursor = this.hovered ? 'pointer' : '';
    if (this.canvas.hasPointerCapture(grab.pointer)) this.canvas.releasePointerCapture(grab.pointer);
    // A button only stays in while it's held.
    if (grab.dragging && grab.dragged?.motion.springs) this.set(grab.dragged, 0);
  }

  /** Where the pointer is on the canvas, in pixels. */
  private locate(e: PointerEvent): Vector2 {
    const box = this.canvas.getBoundingClientRect();
    return new Vector2(e.clientX - box.left, e.clientY - box.top);
  }

  private toScreen(point: Vector3): Vector2 {
    const { clientWidth, clientHeight } = this.canvas;
    const p = point.clone().project(this.camera);
    return new Vector2(((p.x + 1) / 2) * clientWidth, ((1 - p.y) / 2) * clientHeight);
  }

  /** The nearest thing under the pointer, if it's part of a piece. */
  private pieceAt(at: Vector2): { clicked: Piece; dragged: MovingPiece | null; point: Vector3 } | null {
    const { root } = this;
    if (!root || !this.pieces.length) return null;
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((at.x / this.canvas.clientWidth) * 2 - 1, 1 - (at.y / this.canvas.clientHeight) * 2), this.camera);
    const hit = ray.intersectObject(root, true).find(({ object }) => (object as Mesh).isMesh && isShown(object));
    let clicked: Piece | null = null;
    for (let o = hit?.object ?? null; o && o !== root; o = o.parent) {
      const piece = this.pieces.find((p) => (p instanceof MovingPiece ? p.node === o : p instanceof StatePiece && p.nodes.includes(o!)));
      clicked ??= piece ?? null;
      if (piece instanceof MovingPiece) return { clicked: clicked!, dragged: piece, point: hit!.point };
    }
    return clicked && { clicked, dragged: null, point: hit!.point };
  }

  /** Works out how far a piece goes as the pointer drags it from the point where it was grabbed. */
  private follow(piece: MovingPiece, point: Vector3, start: Vector2): (at: Vector2) => number {
    const { value } = piece;
    const { kind, axis, min, max } = piece.motion;
    if (kind === 'spin') return this.followSpin(piece, start);
    // Watch where the point goes over the whole range, and let the pointer move along the straight line between the ends.
    const held = piece.node.worldToLocal(point.clone());
    const path: Vector2[] = [];
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      piece.set(min + ((max - min) * i) / steps);
      path.push(this.toScreen(piece.node.localToWorld(held.clone())));
    }
    piece.set(value);
    const line = path[steps].clone().sub(path[0]);
    const length = path.slice(1).reduce((sum, p, i) => sum + p.distanceTo(path[i]), 0);
    if (line.length() < 1) {
      // It moves straight towards the viewer, or too little to see. Up and down still work.
      const towards = axis.clone().transformDirection(piece.node.matrixWorld).y < 0 ? 1 : -1;
      return (at) => value + ((at.y - start.y) * towards * (max - min)) / 120;
    }
    // A path that comes back on itself would make the piece jump. Small ones, such as a light switch, would be too quick.
    const pixels = Math.max(line.length(), length * 0.5, 40);
    line.normalize();
    return (at) => value + (at.clone().sub(start).dot(line) / pixels) * (max - min);
  }

  /** A wheel seen from the front follows the pointer around its middle. From the side, it rolls. */
  private followSpin(piece: MovingPiece, start: Vector2): (at: Vector2) => number {
    const { value } = piece;
    const pivot = piece.node.getWorldPosition(new Vector3());
    const axis = piece.motion.axis.clone().transformDirection(piece.node.matrixWorld);
    const toViewer = this.camera.position.clone().sub(pivot).normalize();
    const facing = axis.dot(toViewer);
    const middle = this.toScreen(pivot);
    if (Math.abs(facing) > 0.35) {
      let last = start.clone().sub(middle).angle();
      let turned = 0;
      return (at) => {
        const angle = at.clone().sub(middle).angle();
        turned += Math.atan2(Math.sin(angle - last), Math.cos(angle - last));
        last = angle;
        // Angles on screen go clockwise, because y points down.
        return value - turned * Math.sign(facing);
      };
    }
    const size = piece.box.getSize(new Vector3()).multiply(piece.node.getWorldScale(new Vector3()));
    const radius = Math.max(size.x, size.y, size.z) / 2;
    const rolls = axis.clone().cross(toViewer).normalize().multiplyScalar(radius);
    const line = this.toScreen(pivot.clone().add(rolls)).sub(middle);
    const pixels = Math.max(line.length(), 1);
    line.normalize();
    return (at) => value + at.clone().sub(start).dot(line) / pixels;
  }

  private hover(piece: Piece | null): void {
    if (piece === this.hovered && piece) return;
    if (!this.grab?.dragging) this.canvas.style.cursor = piece ? 'pointer' : '';
    this.canvas.title = piece?.name ?? '';
    if (!piece && !this.hovered) return;
    this.hovered = piece;
    for (const child of [...this.outline.children]) {
      (child as Box3Helper).dispose();
      child.removeFromParent();
    }
    this.outline.removeFromParent();
    this.outlined = piece instanceof MovingPiece ? piece.node : null;
    if (piece instanceof MovingPiece) {
      this.outline.add(new Box3Helper(piece.box, themeColor('select-line')));
      this.scene.add(this.outline);
      this.placeOutline();
    }
    this.onMove();
  }

  private placeOutline(): void {
    this.outline.matrix.copy(this.outlined!.matrixWorld);
    this.outline.matrixWorldNeedsUpdate = true;
  }
}

function isShown(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** Full turns look the same as none, so don't count them. */
function settle(angle: number): number {
  const rest = angle % (Math.PI * 2);
  return Math.abs(rest) < 1e-6 || Math.abs(Math.abs(rest) - Math.PI * 2) < 1e-6 ? 0 : rest;
}
