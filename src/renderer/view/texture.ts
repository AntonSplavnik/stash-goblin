import { Vector2, type WebGLRenderer } from 'three';
import { assetUrl, PICTURE_ONLY } from '../../shared/formats.ts';
import type { Asset } from '../../shared/types.ts';
import { choice, divider, h, option, tool, toolToggle } from '../ui/dom.ts';
import { CHANNELS, ImagePlane, type LoadedImage, loadImage } from './image.ts';
import type { Shown, View } from './view.ts';

const MARGIN = 48;

export type Channel = (typeof CHANNELS)[number];

/** Where an image is looked at from, as shares of its size and of the zoom at which it fits, so it means the same for any image. */
export interface Spot {
  zoom: number;
  x: number;
  y: number;
}

/** Pan and zoom an image, look at one channel at a time, or see how it tiles. */
export class TextureView implements View {
  readonly tools = h('div', { class: 'tools', role: 'toolbar', aria: { label: 'View' } });
  readonly options = h('div', { class: 'options' });
  private renderer: WebGLRenderer;
  private plane = new ImagePlane(true);
  private image: LoadedImage | null = null;
  private zoomLabel = h('span', { class: 'zoom', title: 'Zoom' });
  private fitted = true;
  private dirty = true;
  private channel: Channel = 'RGBA';
  private tile = false;
  /** How many stops an HDR image is brightened. */
  private exposure = 0;
  /** In a comparison: the most it's zoomed in to fit, which at one scale is where all images fit. Null in the single preview. */
  most: number | null = null;

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer;
    const canvas = renderer.domElement;
    canvas.addEventListener('wheel', (e) => {
      if (!this.image) return;
      e.preventDefault();
      this.zoomAt(this.point(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0025)));
    }, { passive: false });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.image || !e.buttons) return;
      const scale = devicePixelRatio / this.plane.zoom;
      this.plane.center.x -= e.movementX * scale;
      this.plane.center.y -= e.movementY * scale;
      this.fitted = false;
      this.dirty = true;
    });
    canvas.addEventListener('pointerdown', (e) => this.image && canvas.setPointerCapture(e.pointerId));
    canvas.addEventListener('dblclick', () => this.image && this.frame());
  }

  async show(asset: Asset, current: () => boolean): Promise<Shown | null> {
    const image = await loadImage(assetUrl(asset.path), asset.ext, this.renderer);
    if (!current()) {
      release(image);
      return null;
    }
    this.clear();
    this.image = image;
    this.plane.show(image);
    this.exposure = 0;
    this.setChannel(image.hdr ? 'RGB' : 'RGBA');
    this.setTile(false);
    this.buildTools(image);
    this.frame();
    if (asset.ext === 'blend') return { details: [], note: 'This is the small picture Blender saved inside the file.' };
    // macOS hands us a scaled-down picture of these, so its size isn't the file's size.
    if (PICTURE_ONLY.has(asset.ext)) return { details: [], note: 'macOS drew this picture, so it may be smaller than the file.' };
    const details: [string, string][] = [['Dimensions', `${image.width} × ${image.height}`]];
    if (image.hdr) details.push(['Range', 'HDR']);
    return { details };
  }

  clear(): void {
    if (this.image) release(this.image);
    this.image = null;
  }

  frame(): void {
    if (!this.image) return;
    this.plane.zoom = this.usual;
    this.plane.center.set(this.image.width / 2, this.image.height / 2);
    this.fitted = true;
    this.changed();
  }

  /** The zoom at which the whole image fits. */
  get fits(): number {
    return this.plane.fitZoom(this.renderer, MARGIN * devicePixelRatio);
  }

  /**
   * The zoom it starts at. Small images are only enlarged by whole numbers, so their pixels stay even. Not in a comparison,
   * where the same picture in two resolutions should line up.
   */
  private get usual(): number {
    if (this.most !== null) return Math.min(this.fits, this.most);
    const fit = this.fits;
    return fit > 1 ? Math.floor(fit) : fit;
  }

  get spot(): Spot {
    const { width, height } = this.image ?? { width: 1, height: 1 };
    return { zoom: this.plane.zoom / this.usual, x: this.plane.center.x / width, y: this.plane.center.y / height };
  }

  set spot({ zoom, x, y }: Spot) {
    if (!this.image) return;
    this.plane.zoom = this.usual * zoom;
    this.plane.center.set(this.image.width * x, this.image.height * y);
    this.fitted = zoom === 1 && x === 0.5 && y === 0.5;
    this.changed();
  }

  get channelNow(): Channel {
    return this.channel;
  }

  setChannel(channel: Channel): void {
    this.channel = channel;
    this.plane.set({ channel: CHANNELS.indexOf(channel) });
    this.dirty = true;
  }

  get isTiled(): boolean {
    return this.tile;
  }

  setTile(tile: boolean): void {
    this.tile = tile;
    this.plane.set({ tile });
    this.dirty = true;
  }

  /** One image pixel per screen pixel. */
  actualSize(): void {
    this.zoomAt(this.middle(), 1 / this.plane.zoom);
  }

  /** A comparison takes this view over, or gives it back. */
  handOver(): void {
    this.most = null;
    // Its own buttons may be out of date, since a comparison has others.
    if (this.image) this.buildTools(this.image);
  }

  nudge(x: number, y: number): void {
    this.plane.center.x += (x * 60 * devicePixelRatio) / this.plane.zoom;
    this.plane.center.y += (y * 60 * devicePixelRatio) / this.plane.zoom;
    this.fitted = false;
    this.dirty = true;
  }

  zoom(factor: number): void {
    if (this.image) this.zoomAt(this.middle(), factor);
  }

  resize(): void {
    if (this.fitted) this.frame();
    this.dirty = true;
  }

  tick(): void {
    if (!this.image || !this.dirty) return;
    this.dirty = false;
    this.plane.render(this.renderer);
  }

  private buildTools(image: LoadedImage): void {
    const channels = image.hdr ? CHANNELS.slice(1) : CHANNELS;
    this.tools.replaceChildren(
      choice('Channel', channels, channels.includes(this.channel) ? this.channel : channels[0], (c) => this.setChannel(c)),
      divider(),
      tileToggle(this.tile, (tile) => this.setTile(tile)),
      divider(),
      this.zoomLabel,
      actualButton(() => this.actualSize()),
      tool('frame', 'Fit in view', () => this.frame(), 'F'),
    );
    const exposure = h('input', { type: 'range', min: '-6', max: '6', step: '0.1', value: String(this.exposure), aria: { label: 'Exposure' } });
    exposure.oninput = () => {
      this.exposure = Number(exposure.value);
      this.plane.set({ exposure: 2 ** this.exposure });
      this.dirty = true;
    };
    this.options.replaceChildren(...(image.hdr ? [option('Exposure', exposure)] : []));
  }

  private zoomAt(point: Vector2, factor: number): void {
    const { plane } = this;
    const zoom = Math.min(64, Math.max(0.01, plane.zoom * factor));
    // Keep the pixel under the cursor where it is.
    plane.center.addScaledVector(point, 1 / plane.zoom - 1 / zoom);
    plane.zoom = zoom;
    this.fitted = false;
    this.changed();
  }

  private changed(): void {
    this.zoomLabel.textContent = `${Math.round(this.plane.zoom * 100)}%`;
    this.dirty = true;
  }

  /** Cursor position in screen pixels, measured from the middle of the canvas. */
  private point(e: MouseEvent): Vector2 {
    const box = this.renderer.domElement.getBoundingClientRect();
    return new Vector2(e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2).multiplyScalar(devicePixelRatio);
  }

  private middle(): Vector2 {
    return new Vector2();
  }
}

/** These two are in the toolbar of a comparison too. */
export const tileToggle = (on: boolean, change: (on: boolean) => void) => toolToggle('tile', 'Tile: repeat the image to check its seams', on, change);
export function actualButton(run: () => void): HTMLButtonElement {
  const button = h('button', { class: 'tool', title: 'Actual size: one image pixel per screen pixel' }, '1:1');
  button.onclick = run;
  return button;
}

function release(image: LoadedImage): void {
  (image.texture.image as Partial<ImageBitmap>).close?.();
  image.texture.dispose();
}
