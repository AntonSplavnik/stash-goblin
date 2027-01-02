import type { Asset } from '../../shared/types.ts';

export interface Shown {
  /** Label and value pairs for the details under the preview. */
  details: [string, string][];
  /** Something worth knowing about how the preview was made. */
  note?: string;
  warning?: string;
  /** Width, height and depth of a model, in metres, or in its own units if the file doesn't say what they are. Not for motion without a model. */
  size?: { sides: [number, number, number]; known: boolean };
}

/** One kind of preview. The viewer panel owns the canvas and decides which view uses it. */
export interface View {
  /** What it draws on, if that's not the 3D canvas that most views share. */
  readonly surface?: HTMLElement;
  /** Icon buttons that float over the preview, for how it's shown. */
  readonly tools: HTMLElement;
  /** Settings under the preview, one labelled line each (see `option()`). */
  readonly options?: HTMLElement;
  /** Playback controls, if this kind of asset has any. */
  readonly transport?: HTMLElement;
  /** A panel that opens over the side of the preview. */
  readonly panel?: HTMLElement;
  /** Loads and shows an asset. Returns null if `current` says the user has already moved on. */
  show(asset: Asset, current: () => boolean): Promise<Shown | null>;
  clear(): void;
  resize(width: number, height: number): void;
  /** Called on every frame while this view is on screen. */
  tick(now: number): void;
  /** Resets pan and zoom. */
  frame?(): void;
  togglePlay?(): void;
  /** Whether the file on show has anything to play. */
  readonly canPlay?: boolean;
  readonly isPlaying?: boolean;
  /** Moves a video by whole frames. */
  step?(frames: number): void;
  /** Arrow keys: turn a model, move an image, skip through a sound, step through a video. Each step is -1, 0 or 1. */
  nudge?(x: number, y: number): void;
  /** Plus and minus keys. Above 1 moves closer. */
  zoom?(factor: number): void;
}
