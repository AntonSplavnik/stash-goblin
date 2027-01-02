import { WebGLRenderer } from 'three';
import { PICTURE_ONLY } from '../../shared/formats.ts';
import type { Asset } from '../../shared/types.ts';
import { SoundView } from './audio.ts';
import { ModelView } from './model.ts';
import { TextureView } from './texture.ts';
import { VideoView } from './video.ts';
import type { View } from './view.ts';

/** Every kind of preview, for one place on the page that shows one of them at a time. Models and images share a canvas. */
export class Previews {
  readonly renderer = makeRenderer();
  readonly models = new ModelView(this.renderer);
  readonly textures = new TextureView(this.renderer);
  readonly sounds = new SoundView();
  readonly videos = new VideoView();

  /** The one that shows this file. */
  for({ kind, ext }: Asset): View {
    if (kind === 'audio') return this.sounds;
    if (kind === 'video') return this.videos;
    return kind === 'texture' || PICTURE_ONLY.has(ext) ? this.textures : this.models;
  }

  /** Puts what they draw on in `screen`, with only this one's in sight. */
  mount(screen: HTMLElement, view: View | null): void {
    const canvas = this.renderer.domElement;
    const surfaces = [canvas, this.sounds.surface, this.videos.surface];
    if (canvas.parentElement !== screen) screen.prepend(...surfaces);
    const shown = view && (view.surface ?? canvas);
    for (const surface of surfaces) surface.hidden = surface !== shown;
  }

  /** Matches what they draw on to its place on the page, which also clears it, so it has to be drawn again before the next paint. */
  resize({ clientWidth, clientHeight }: HTMLElement, view: View | null): void {
    if (!clientWidth || !clientHeight) return;
    this.renderer.setSize(clientWidth, clientHeight);
    view?.resize(view.surface?.clientWidth ?? clientWidth, view.surface?.clientHeight ?? clientHeight);
  }

  /** A comparison takes them over, or gives them back. What's on show stays loaded. */
  handOver(): void {
    for (const view of [this.models, this.textures, this.videos]) view.handOver();
  }
}

function makeRenderer(): WebGLRenderer {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(devicePixelRatio);
  renderer.setClearColor(0, 0);
  return renderer;
}
