import { WebGLRenderer } from 'three';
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

const renderer = new WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(SIZE, SIZE, false);
renderer.setClearColor(0, 0);
let stage: Stage | undefined;
let plane: ImagePlane | undefined;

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
    paint.dispose();
    rig.dispose();
    disposeModel(model.root);
  }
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
