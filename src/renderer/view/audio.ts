import { assetUrl } from '../../shared/formats.ts';
import type { Asset } from '../../shared/types.ts';
import { h, onOff, onTheme, option, remembered, themeColor, toolToggle } from '../ui/dom.ts';
import { Transport } from '../ui/transport.ts';
import { clock, drawWaveform, readWaveform, type Waveform } from './sound.ts';
import type { Shown, View } from './view.ts';

const BARS = 160;
/** Decoding a whole long track just to draw it would take too much memory. */
const MAX_DECODE = 150e6;

const autoplay = remembered('autoplay', true);
const loop = remembered('loop', false);
const volume = remembered('volume', 0.8);

/** Plays a sound and shows its waveform. Click or drag on the waveform to seek. */
export class SoundView implements View {
  readonly tools = h('div', { class: 'tools' });
  readonly options = h('div', { class: 'options' });
  readonly transport: HTMLElement;
  readonly canvas = h('canvas', { class: 'waveform' });
  private audio = new Audio();
  private player = new Transport(toolToggle('loop', 'Loop', loop.get(), (on) => {
    this.audio.loop = on;
    loop.set(on);
  }));
  private wave: Waveform | null = null;
  private url = '';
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
    const { audio, player, canvas } = this;
    this.transport = player.element;
    audio.preload = 'auto';
    audio.loop = loop.get();
    audio.volume = volume.get();
    audio.onplay = () => player.setPlaying(true);
    audio.onpause = () => player.setPlaying(false);
    audio.onended = () => {
      player.setPlaying(false);
      this.dirty = true;
    };
    player.onPlay = (on) => (on ? this.play() : audio.pause());
    player.onSeek = (time) => this.seek(time);

    const drag = (e: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      this.seek(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * this.duration);
    };
    canvas.onpointerdown = (e) => {
      canvas.setPointerCapture(e.pointerId);
      drag(e);
    };
    canvas.onpointermove = (e) => e.buttons && drag(e);

    const level = h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(volume.get()), aria: { label: 'Volume' } });
    level.oninput = () => {
      audio.volume = Number(level.value);
      volume.set(audio.volume);
    };
    this.options.append(
      option('Volume', level),
      option('Play on select', onOff('Play on select', 'Play each sound as soon as you select it', autoplay.get(), (on) => autoplay.set(on))),
    );
  }

  async show(asset: Asset, current: () => boolean): Promise<Shown | null> {
    this.clear();
    this.url = this.audio.src = assetUrl(asset.path);
    if (autoplay.get()) this.play();
    if (asset.size > MAX_DECODE) return { details: [], warning: 'This file is too long to draw a waveform for' };
    this.loading = new AbortController();
    const wave = await readWaveform(this.url, BARS, this.loading.signal);
    if (!current()) return null;
    this.wave = wave;
    this.dirty = true;
    return { details: [['Length', clock(wave.duration, true)], ['Channels', wave.channels === 1 ? 'Mono' : wave.channels === 2 ? 'Stereo' : String(wave.channels)]] };
  }

  clear(): void {
    this.loading?.abort();
    this.loading = null;
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.wave = null;
    this.url = '';
    this.dirty = true;
  }

  nudge(x: number): void {
    this.seek(Math.min(this.duration, Math.max(0, this.audio.currentTime + x * Math.max(0.1, this.duration / 20))));
  }

  togglePlay(): void {
    this.player.toggle();
  }

  resize(width: number, height: number): void {
    this.canvas.width = width * devicePixelRatio;
    this.canvas.height = height * devicePixelRatio;
    this.dirty = true;
  }

  tick(): void {
    const { audio, wave, canvas } = this;
    this.player.setTime(audio.currentTime, this.duration);
    if (!this.dirty && audio.paused) return;
    this.dirty = false;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!wave) return;
    const done = this.duration ? audio.currentTime / this.duration : 0;
    const height = Math.min(canvas.height * 0.5, 300 * devicePixelRatio);
    drawWaveform(ctx, wave.peaks, { x: 0, y: (canvas.height - height) / 2, width: canvas.width, height }, (at) =>
      at <= done ? this.colors.done : this.colors.ahead,
    );
  }

  private get duration(): number {
    return this.wave?.duration ?? (Number.isFinite(this.audio.duration) ? this.audio.duration : 0);
  }

  private play(): void {
    const { url } = this;
    this.audio.play().catch((e) => {
      // Moving to another sound interrupts this one, which is fine.
      if (url === this.url && e.name !== 'AbortError') this.player.setPlaying(false);
    });
  }

  private seek(time: number): void {
    this.audio.currentTime = time;
    this.dirty = true;
  }
}
