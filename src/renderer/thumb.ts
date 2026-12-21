import { type Mesh, NoColorSpace, type Object3D, Texture, WebGLRenderer } from 'three';
import { PICTURE_ONLY } from '../shared/formats.ts';
import type { ThumbJob } from '../shared/types.ts';
import { idleClip } from './view/clips.ts';
import { ImagePlane, loadImage } from './view/image.ts';
import { disposeModel, EmptyModel, loadModel } from './view/load.ts';
import { Paint } from './view/paint.ts';
import { Rig } from './view/rig.ts';
import { clock, drawWaveform, readWaveform } from './view/sound.ts';
import { Stage } from './view/stage.ts';

const SIZE = 320;
const AUDIO_COLOR = '#e6b450';
/** A thumbnail is 320 pixels across, so a bigger texture only costs time to send to the GPU. */
const TEXTURE_LIMIT = 1024;

const renderer = new WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(SIZE, SIZE, false);
renderer.setClearColor(0, 0);
let stage: Stage | undefined;
let plane: ImagePlane | undefined;
/** Frees the last model drawn. That waits until the next one is drawn, because three deletes a shader as soon as nothing uses
 * it, and models in the same folder mostly need the same shaders. Compiling them again took more time than anything but textures. */
let leftover: (() => void) | null = null;

window.stash.onThumbJob(async (job) => {
  try {
    const { canvas, info } = await draw(job);
    const blob = await toBlob(canvas);
    window.stash.thumbDone({ id: job.id, image: await blob.arrayBuffer(), info, error: '' });
  } catch (e) {
    window.stash.thumbDone({ id: job.id, image: null, info: e instanceof EmptyModel ? 'Empty file' : '', error: e instanceof Error ? e.message : String(e) });
  }
});

function draw(job: ThumbJob): Promise<{ canvas: HTMLCanvasElement; info: string }> {
  if (job.kind === 'audio') return drawSound(job);
  return job.kind === 'texture' || PICTURE_ONLY.has(job.ext) ? drawImage(job) : drawModel(job);
}

async function drawModel(job: ThumbJob) {
  stage ??= new Stage(renderer);
  const model = await loadModel(job.url, job.ext, renderer);
  const rig = new Rig(model);
  const paint = new Paint(model.root, job.ext, renderer);
  rig.addTo(stage.holder);
  try {
    await paint.apply(job.look);
    await shrinkTextures(model.root);
    rig.setTurn(job.look?.turn ?? 0);
    // Show a moment from the motion, since mocap files otherwise all look like the same T-pose.
    const clip = model.clips.length === 1 ? 0 : idleClip(model.clips);
    if (rig.hasBones && clip >= 0) {
      rig.play(clip);
      rig.pose(rig.duration * 0.4);
    }
    stage.fit(rig.poseBounds(), 1);
    stage.showFloor(false, true);
    renderer.render(stage.scene, stage.camera);
    const clips = model.clips.length;
    const info = model.bonesOnly || clips === 1 ? clock(model.clips[0]?.duration ?? 0, true) : clips ? `${clips} clips` : '';
    return { canvas: snapshot(), info };
  } finally {
    stage.holder.clear();
    leftover?.();
    leftover = () => {
      paint.dispose();
      rig.dispose();
      disposeModel(model.root);
    };
  }
}

/** Sending full-size textures to the GPU took most of the time a thumbnail takes, so make big ones small first. */
async function shrinkTextures(root: Object3D): Promise<void> {
  const textures = new Set<Texture>();
  root.traverse((o) => {
    for (const material of [(o as Mesh).material ?? []].flat()) {
      for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    }
  });
  await Promise.all([...textures].map(async (texture) => {
    const image: unknown = texture.image;
    if (!(image instanceof ImageBitmap || image instanceof HTMLImageElement || image instanceof HTMLCanvasElement || image instanceof ImageData)) return;
    const scale = TEXTURE_LIMIT / Math.max(image.width, image.height);
    if (!(scale < 1)) return;
    // WebGL can't flip or convert an ImageBitmap as it uploads it, so the bitmap has to be made the way three would have sent the original.
    const small = await createImageBitmap(image, {
      resizeWidth: Math.max(1, Math.round(image.width * scale)),
      resizeHeight: Math.max(1, Math.round(image.height * scale)),
      resizeQuality: 'medium',
      imageOrientation: texture.flipY ? 'flipY' : 'from-image',
      premultiplyAlpha: texture.premultiplyAlpha ? 'premultiply' : 'none',
      colorSpaceConversion: image instanceof ImageBitmap || texture.colorSpace === NoColorSpace ? 'none' : 'default',
    });
    if (image instanceof ImageBitmap) image.close();
    texture.image = small;
    texture.flipY = false;
    texture.needsUpdate = true;
  }));
}

async function drawImage(job: ThumbJob) {
  plane ??= new ImagePlane(false);
  const image = await loadImage(job.url, job.ext, renderer);
  plane.show(image);
  // Keep small pixel art crisp by only enlarging it in whole steps.
  const fit = plane.fitZoom(renderer);
  plane.zoom = fit > 1 ? Math.floor(fit) : fit;
  plane.render(renderer);
  const canvas = snapshot();
  (image.texture.image as Partial<ImageBitmap>).close?.();
  image.texture.dispose();
  return { canvas, info: !PICTURE_ONLY.has(job.ext) ? `${image.width}×${image.height}` : '' };
}

async function drawSound(job: ThumbJob) {
  const { peaks, duration } = await readWaveform(job.url, 36);
  const canvas = blank();
  const pad = SIZE * 0.1;
  drawWaveform(canvas.getContext('2d')!, peaks, { x: pad, y: SIZE * 0.22, width: SIZE - pad * 2, height: SIZE * 0.56 }, () => AUDIO_COLOR);
  return { canvas, info: duration < 10 ? clock(duration, true) : clock(duration) };
}

function blank(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  return canvas;
}

/** Copies the drawing straight away, because the browser clears it after the current task. */
function snapshot(): HTMLCanvasElement {
  const canvas = blank();
  canvas.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
  return canvas;
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((done, fail) =>
    canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error('The thumbnail could not be saved'))), 'image/webp', 0.86),
  );
}
