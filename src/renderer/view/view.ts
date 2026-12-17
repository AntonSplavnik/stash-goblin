import type { Asset } from '../../shared/types.ts';

export interface Shown {
  /** Short facts for the line under the preview. */
  facts: string[];
  warning?: string;
}

/** One kind of preview. The viewer panel owns the canvas and decides which view uses it. */
export interface View {
  /** Buttons shown under the preview. */
  readonly tools: HTMLElement;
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
  /** Arrow keys: turn a model, move an image, skip through a sound. Each step is -1, 0 or 1. */
  nudge?(x: number, y: number): void;
  /** Plus and minus keys. Above 1 moves closer. */
  zoom?(factor: number): void;
}
