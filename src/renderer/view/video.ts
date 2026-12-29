import { assetUrl } from '../../shared/formats.ts';
import type { Asset } from '../../shared/types.ts';
import { h } from '../ui/dom.ts';
import { Playback } from './media.ts';
import { clock } from './sound.ts';
import type { Shown, View } from './view.ts';

/** Plays a video. One the browser can't play, such as ProRes, plays from a copy that macOS converts. */
export class VideoView implements View {
  readonly tools = h('div', { class: 'tools' });
  readonly surface = h('video', { playsInline: true, disablePictureInPicture: true });
  /** The video on its way has to be converted first, which can take a while. */
  onConvert: () => void = () => {};
  // Effects and clips are mostly made to loop.
  private playback = new Playback(this.surface, 'video', 'video-', true);
  readonly options = this.playback.options;
  readonly transport = this.playback.transport;
  private opening: AbortController | null = null;

  constructor() {
    this.surface.onclick = () => this.togglePlay();
  }

  async show(asset: Asset, current: () => boolean): Promise<Shown | null> {
    this.clear();
    const { signal } = (this.opening = new AbortController());
    const { surface: video } = this;
    const plays = await openVideo(video, assetUrl(asset.path), signal);
    if (!current()) return null;
    if (!plays) {
      this.onConvert();
      const converts = await openVideo(video, assetUrl(asset.path, 'converted'), signal);
      if (!current()) return null;
      if (!converts) throw new Error('This video uses an encoding that can’t be played here');
    }
    this.playback.start();
    const details: [string, string][] = [['Dimensions', `${video.videoWidth} × ${video.videoHeight}`]];
    if (this.playback.duration) details.push(['Length', clock(this.playback.duration, true)]);
    return { details, note: plays ? '' : 'This plays from a temporary copy that macOS converted, so colours may differ slightly.' };
  }

  clear(): void {
    this.opening?.abort();
    this.opening = null;
    this.playback.stop();
  }

  nudge(x: number): void {
    this.playback.skip(x);
  }

  togglePlay(): void {
    this.playback.toggle();
  }

  resize(): void {}

  tick(): void {
    this.playback.tick();
  }
}

/** Opens a video up to its first picture. False if there's none to show: some files only give their sound. */
export function openVideo(video: HTMLVideoElement, url: string, signal?: AbortSignal): Promise<boolean> {
  return new Promise((done) => {
    if (signal?.aborted) return done(false);
    const heard = new AbortController();
    const answer = (opened: boolean) => {
      heard.abort();
      done(opened);
    };
    video.addEventListener('loadeddata', () => answer(video.videoWidth > 0), { signal: heard.signal });
    video.addEventListener('error', () => answer(false), { signal: heard.signal });
    signal?.addEventListener('abort', () => answer(false), { signal: heard.signal });
    video.preload = 'auto';
    video.src = url;
  });
}
