import { h, onOff, option, remembered, toolToggle } from '../ui/dom.ts';
import { Transport } from '../ui/transport.ts';

const volume = remembered('volume', 0.8);

/** Playing, seeking and volume, for sounds and videos. They share one volume, and each remember the rest themselves. */
export class Playback {
  readonly transport: HTMLElement;
  readonly options = h('div', { class: 'options' });
  /** The position changed, by seeking or because the end was reached. */
  onMove: () => void = () => {};
  /** The length, if something knows it better than the player does. */
  length = 0;
  private media: HTMLMediaElement;
  private player: Transport;
  private level = h('input', { type: 'range', min: '0', max: '1', step: '0.01', aria: { label: 'Volume' } });
  private autoplay: { get(): boolean; set(on: boolean): void };

  /** `prefix` goes before the names of the remembered settings. */
  constructor(media: HTMLMediaElement, what: string, prefix = '', loops = false) {
    this.media = media;
    this.autoplay = remembered(`${prefix}autoplay`, true);
    const loop = remembered(`${prefix}loop`, loops);
    this.player = new Transport(toolToggle('loop', 'Loop', loop.get(), (on) => {
      media.loop = on;
      loop.set(on);
    }));
    const { player, level, autoplay } = this;
    this.transport = player.element;
    media.preload = 'auto';
    media.loop = loop.get();
    media.onplay = () => player.setPlaying(true);
    media.onpause = () => player.setPlaying(false);
    media.onended = () => {
      player.setPlaying(false);
      this.onMove();
    };
    player.onPlay = (on) => (on ? this.play() : media.pause());
    player.onSeek = (time) => this.seek(time);
    level.oninput = () => {
      media.volume = Number(level.value);
      volume.set(media.volume);
    };
    this.options.append(
      option('Volume', level),
      option('Play on select', onOff('Play on select', `Play each ${what} as soon as you select it`, autoplay.get(), (on) => autoplay.set(on))),
    );
  }

  /** Call when a file has been opened. Plays it, if that's wanted. */
  start(): void {
    this.media.volume = volume.get();
    this.level.value = String(volume.get());
    if (this.autoplay.get()) this.play();
  }

  /** Lets go of the file. */
  stop(): void {
    this.media.pause();
    this.media.removeAttribute('src');
    this.media.load();
    this.length = 0;
  }

  get duration(): number {
    return this.length || (Number.isFinite(this.media.duration) ? this.media.duration : 0);
  }

  toggle(): void {
    this.player.toggle();
  }

  seek(time: number): void {
    this.media.currentTime = time;
    this.onMove();
  }

  /** Skips a twentieth of the way, forwards or back. */
  skip(steps: number): void {
    this.seek(Math.min(this.duration, Math.max(0, this.media.currentTime + steps * Math.max(0.1, this.duration / 20))));
  }

  tick(): void {
    this.player.setTime(this.media.currentTime, this.duration);
  }

  private play(): void {
    const { src } = this.media;
    this.media.play().catch((e) => {
      // Moving to another file interrupts this one, which is fine.
      if (src === this.media.src && e.name !== 'AbortError') this.player.setPlaying(false);
    });
  }
}
