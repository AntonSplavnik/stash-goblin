import { h, onOff, option, remembered, toolToggle } from '../ui/dom.ts';
import { Transport } from '../ui/transport.ts';

const volume = remembered('volume', 0.8);
/** Everything that plays, and every slider for how loud. There's one volume for all. */
const players: HTMLMediaElement[] = [];
const sliders: HTMLInputElement[] = [];

/** A slider for the volume of every sound and video. */
export function volumeSlider(): HTMLInputElement {
  const slider = h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(volume.get()), aria: { label: 'Volume' } });
  slider.oninput = () => {
    volume.set(Number(slider.value));
    for (const player of players) player.volume = volume.get();
    for (const other of sliders) other.value = slider.value;
  };
  sliders.push(slider);
  return slider;
}

interface Setting {
  get(): boolean;
  set(on: boolean): void;
}

interface Settings {
  /** What it plays, for the names of settings. */
  what: string;
  /** Whether it plays as soon as it's opened. */
  autoplay: Setting;
  loop: Setting;
  /** Moving the timeline pauses, so it stays where it was put until Play is pressed. */
  still?: boolean;
  /** More buttons next to the timeline. */
  buttons?: Node[];
}

/** Playing, seeking and volume, for sounds and videos. */
export class Playback {
  readonly transport: HTMLElement;
  readonly options = h('div', { class: 'options' });
  /** The position changed, by seeking or because the end was reached. */
  onMove: () => void = () => {};
  /** It started or stopped playing. */
  onState: () => void = () => {};
  /** The length, if something knows it better than the player does. */
  length = 0;
  private media: HTMLMediaElement;
  private player: Transport;
  private still: boolean;
  private autoplay: Setting;
  private loop: Setting;

  constructor(media: HTMLMediaElement, { what, autoplay, loop, still = false, buttons = [] }: Settings) {
    this.media = media;
    this.still = still;
    this.autoplay = autoplay;
    this.loop = loop;
    media.volume = volume.get();
    players.push(media);
    this.player = new Transport(...buttons, toolToggle('loop', 'Loop', loop.get(), (on) => {
      loop.set(on);
      media.loop = on && !media.paused;
    }));
    const { player } = this;
    this.transport = player.element;
    media.preload = 'auto';
    const tell = () => {
      player.setPlaying(this.isPlaying);
      this.onState();
    };
    media.onplay = tell;
    media.onpause = tell;
    media.onended = () => {
      tell();
      this.onMove();
    };
    player.onPlay = (on) => (on ? this.play() : this.pause());
    player.onSeek = (time) => this.seek(time);
    this.options.append(
      option('Volume', volumeSlider()),
      option('Play on select', onOff('Play on select', `Play each ${what} as soon as you select it`, autoplay.get(), (on) => autoplay.set(on))),
    );
  }

  /** Call when a file has been opened. Plays it, if that's wanted. */
  start(): void {
    if (this.autoplay.get()) this.play();
  }

  /** Lets go of the file. */
  stop(): void {
    this.media.pause();
    this.media.removeAttribute('src');
    this.media.load();
    this.length = 0;
    // Letting go also drops the news that it paused.
    this.player.setPlaying(false);
    this.onState();
  }

  get isPlaying(): boolean {
    return !this.media.paused && !this.media.ended;
  }

  get duration(): number {
    return this.length || (Number.isFinite(this.media.duration) ? this.media.duration : 0);
  }

  toggle(): void {
    this.player.toggle();
  }

  seek(time: number): void {
    if (this.still) this.pause();
    this.media.currentTime = time;
    this.onMove();
  }

  /** Stops looping too. Otherwise the browser goes back to the start from the last frame, even while it's paused. */
  pause(): void {
    this.media.pause();
    this.media.loop = false;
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
    this.media.loop = this.loop.get();
    this.media.play().catch((e) => {
      // Moving to another file interrupts this one, which is fine.
      if (src === this.media.src && e.name !== 'AbortError') this.player.setPlaying(false);
    });
  }
}
