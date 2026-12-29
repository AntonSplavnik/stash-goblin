import { clock } from '../view/sound.ts';
import { h, icon } from './dom.ts';

/** Play button, scrubber and time, shared by animations, sounds and videos. */
export class Transport {
  readonly element: HTMLElement;
  onPlay: (playing: boolean) => void = () => {};
  onSeek: (time: number) => void = () => {};
  private button = h('button', { class: 'play' });
  private slider = h('input', { type: 'range', min: '0', max: '1', step: 'any', value: '0', aria: { label: 'Position' } });
  private time = h('span', { class: 'time' });
  private playing = false;
  private duration = 0;

  constructor(...extras: Node[]) {
    this.button.onclick = () => this.setPlaying(!this.playing, true);
    this.slider.oninput = () => this.onSeek(Number(this.slider.value) * this.duration);
    this.element = h('div', { class: 'transport' }, this.button, this.slider, this.time, ...extras);
    this.setPlaying(false);
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  toggle(): void {
    this.button.click();
  }

  setPlaying(playing: boolean, tell = false): void {
    this.playing = playing;
    this.button.replaceChildren(icon(playing ? 'pause' : 'play'));
    this.button.title = playing ? 'Pause (Space)' : 'Play (Space)';
    this.button.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    if (tell) this.onPlay(playing);
  }

  setTime(time: number, duration: number): void {
    this.duration = duration;
    const fraction = duration ? Math.min(1, time / duration) : 0;
    this.slider.value = String(fraction);
    this.slider.style.setProperty('--done', `${fraction * 100}%`);
    this.time.textContent = `${clock(time, true)} / ${clock(duration, true)}`;
  }
}
