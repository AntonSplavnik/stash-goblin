import { assetUrl } from '../../shared/formats.ts';
import type { Asset } from '../../shared/types.ts';
import { h, onTheme, remembered, themeColor } from '../ui/dom.ts';
import { Playback } from './media.ts';
import { clock, drawWaveform, readWaveform, type Waveform } from './sound.ts';
import type { Shown, View } from './view.ts';

const BARS = 160;
/** Decoding a whole long track just to draw it would take too much memory. */
const MAX_DECODE = 150e6;
const autoplay = remembered('autoplay', true);
const loop = remembered('loop', false);

/** Plays a sound and shows its waveform. Click or drag on the waveform to seek. */
export class SoundView implements View {
  readonly tools = h('div', { class: 'tools' });
  readonly surface = h('canvas', { class: 'waveform' });
  private audio = new Audio();
  readonly playback = new Playback(this.audio, { what: 'sound', autoplay, loop });
  readonly options = this.playback.options;
  readonly transport = this.playback.transport;
  private wave: Waveform | null = null;
  private loading: AbortController | null = null;
  private dirty = true;
  /** The waveform's colours, played and still to play. */
  private colors = { done: '', ahead: '' };

  constructor() {
    const restyle = () => {
      this.colors = { done: themeColor('audio'), ahead: themeColor('track') };
      this.dirty = true;
    };
    restyle();
    onTheme(restyle);
    this.playback.onMove = () => (this.dirty = true);

    const { surface: canvas } = this;
    const drag = (e: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      this.playback.seek(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * this.playback.duration);
    };
    canvas.onpointerdown = (e) => {
      canvas.setPointerCapture(e.pointerId);
      drag(e);
    };
    canvas.onpointermove = (e) => e.buttons && drag(e);
  }

  async show(asset: Asset, current: () => boolean): Promise<Shown | null> {
    this.clear();
    const url = (this.audio.src = assetUrl(asset.path));
    this.playback.start();
    if (asset.size > MAX_DECODE) return { details: [], warning: 'This file is too long to draw a waveform for' };
    this.loading = new AbortController();
    const wave = await readWaveform(url, BARS, this.loading.signal);
    if (!current()) return null;
    this.wave = wave;
    this.playback.length = wave.duration;
    this.dirty = true;
    return { details: [['Length', clock(wave.duration, true)], ['Channels', wave.channels === 1 ? 'Mono' : wave.channels === 2 ? 'Stereo' : String(wave.channels)]] };
  }

  clear(): void {
    this.loading?.abort();
    this.loading = null;
    this.playback.stop();
    this.wave = null;
    this.dirty = true;
  }

  nudge(x: number): void {
    this.playback.skip(x);
  }

  readonly canPlay = true;

  get isPlaying(): boolean {
    return this.playback.isPlaying;
  }

  togglePlay(): void {
    this.playback.toggle();
  }

  resize(width: number, height: number): void {
    this.surface.width = width * devicePixelRatio;
    this.surface.height = height * devicePixelRatio;
    this.dirty = true;
  }

  tick(): void {
    const { audio, wave, surface: canvas } = this;
    this.playback.tick();
    if (!this.dirty && audio.paused) return;
    this.dirty = false;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!wave) return;
    const { duration } = this.playback;
    const done = duration ? audio.currentTime / duration : 0;
    const height = Math.min(canvas.height * 0.5, 300 * devicePixelRatio);
    drawWaveform(ctx, wave.peaks, { x: 0, y: (canvas.height - height) / 2, width: canvas.width, height }, (at) =>
      at <= done ? this.colors.done : this.colors.ahead,
    );
  }
}
