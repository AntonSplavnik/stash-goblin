/** Shorter than the frames of almost any video, to find the next one before it's known how long they are. */
const GUESS = 1 / 120;
/** Enough of those to get past a frame that stays for a third of a second. */
const TRIES = 40;
/** How long to wait for a picture after a seek. None comes if it's the one that's already on show. */
const PICTURE_MS = 80;
/** How far to scroll for a frame, in pixels. */
const SCROLL = 24;
/** Scrolling that starts again after this long moves a frame at once, so every notch of a mouse wheel counts. */
const PAUSE_MS = 150;

/**
 * Moves a video by whole frames. Browsers can only seek to a time, and don't say what the frame rate is. They do say
 * when the frame on show starts, so this aims for the middle of another one, and learns how long frames are on the way.
 */
export class Frames {
  private video: HTMLVideoElement;
  /** When the frame on show starts. */
  private shown = 0;
  /** The shortest frame so far, or 0 before there were two. */
  private length = 0;
  /** Frames still to move by. */
  private due = 0;
  private busy = false;
  private turn = 0;
  private arrived: () => void = () => {};

  constructor(video: HTMLVideoElement) {
    this.video = video;
    const see = (_now: number, { mediaTime }: { mediaTime: number }) => {
      const gap = Math.abs(mediaTime - this.shown);
      if (gap > 0.001) this.length = this.length ? Math.min(this.length, gap) : gap;
      this.shown = mediaTime;
      this.arrived();
      video.requestVideoFrameCallback(see);
    };
    video.requestVideoFrameCallback(see);
  }

  /** Call when another video is opened. */
  reset(): void {
    this.turn++;
    this.shown = this.length = this.due = 0;
  }

  /** Moves this many frames on, or back if it's negative. The video has to be paused. */
  step(count: number): void {
    this.due += count;
    if (!this.busy) void this.run();
  }

  private async run(): Promise<void> {
    this.busy = true;
    const { video } = this;
    let { turn } = this;
    // The timeline may just have been moved, and its picture not be there yet.
    if (video.seeking) await this.settle();
    while (this.due) {
      if (turn !== this.turn) ({ turn } = this);
      const { shown: from, length } = this;
      // Until it's known how long frames are, only the next one can be found.
      const count = length ? this.due : Math.sign(this.due);
      this.due -= count;
      const end = Math.max(0, video.duration - 0.001);
      for (let i = 0; i < TRIES && turn === this.turn && this.shown === from; i++) {
        const wanted = from + (count + 0.5 + (count > 0 ? i : 0)) * (length || GUESS);
        video.currentTime = Math.min(end, Math.max(0, wanted));
        await this.settle();
        if (wanted <= 0 || wanted >= end) break;
      }
    }
    this.busy = false;
  }

  /** Waits for a seek to finish and show its picture. */
  private settle(): Promise<void> {
    return new Promise((done) => {
      const finish = () => {
        clearTimeout(timer);
        this.arrived = () => {};
        done();
      };
      let timer = setTimeout(finish, 2000);
      this.arrived = finish;
      this.video.addEventListener('seeked', () => {
        clearTimeout(timer);
        timer = setTimeout(finish, PICTURE_MS);
      }, { once: true });
    });
  }
}

/** Turns scrolling into frames: down or right is forwards. */
export class Scroll {
  private left = 0;
  private last = -Infinity;

  frames({ deltaX, deltaY, timeStamp }: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'timeStamp'>): number {
    const delta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
    if (!delta) return 0;
    const fresh = timeStamp - this.last > PAUSE_MS;
    this.last = timeStamp;
    if (fresh) {
      this.left = 0;
      return Math.sign(delta);
    }
    if (delta * this.left < 0) this.left = 0;
    this.left += delta;
    const frames = Math.trunc(this.left / SCROLL) || 0;
    this.left -= frames * SCROLL;
    return frames;
  }
}
