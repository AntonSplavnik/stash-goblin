import type { AnimationClip } from 'three';

/** Anything shorter is a single pose that was saved as a clip. Playing it would only flicker. */
const STILL_SECONDS = 0.1;

export const isStill = (clip: AnimationClip): boolean => clip.duration < STILL_SECONDS;

/**
 * The clip that shows a model at rest. Packs name variations such as "Idle Slide" and
 * "Idle Frame" alongside the plain one, so the shortest name that really moves wins.
 */
export function idleClip(clips: AnimationClip[]): number {
  const idle = clips.filter((c) => /idle/i.test(c.name) && !isStill(c)).sort((a, b) => a.name.length - b.name.length)[0];
  return idle ? clips.indexOf(idle) : -1;
}

/** The clip to open a model with. */
export function firstClip(clips: AnimationClip[]): number {
  const idle = idleClip(clips);
  return idle >= 0 ? idle : Math.max(0, clips.findIndex((c) => !isStill(c)));
}
