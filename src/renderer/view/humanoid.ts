import type { Object3D } from 'three';
import { jointName, type Side, sideOf } from './joints.ts';

export interface Arm {
  clavicle: Object3D | null;
  upper: Object3D;
  lower: Object3D;
  hand: Object3D;
  /** Each finger from its first joint outwards. Empty if the rig has no fingers. */
  fingers: Object3D[][];
}

export interface Leg {
  upper: Object3D;
  lower: Object3D;
  foot: Object3D;
  toe: Object3D | null;
}

export interface Humanoid {
  hips: Object3D;
  /** From just above the hips up to the chest, which carries the arms. */
  spine: Object3D[];
  neck: Object3D[];
  head: Object3D;
  arms: Record<'left' | 'right', Arm>;
  legs: Record<'left' | 'right', Leg>;
}

/**
 * Works out which joint is which part of a body. Every tool names joints differently, so this only
 * looks for a head, two hands and two feet by name, and follows the skeleton between them for the rest.
 * Returns null for anything that isn't a two-legged body with arms.
 */
export function findHumanoid(joints: Object3D[]): Humanoid | null {
  const known = new Set(joints);
  const parentOf = (o: Object3D): Object3D | null => {
    let up = o.parent;
    while (up && !known.has(up)) up = up.parent;
    return up;
  };
  const chain = (o: Object3D): Object3D[] => {
    const list = [o];
    for (let up = parentOf(o); up; up = parentOf(up)) list.push(up);
    return list;
  };
  const childrenOf = (o: Object3D) => joints.filter((j) => parentOf(j) === o);
  /** The match nearest the root, so "hand" wins over the finger joints that mention it. */
  const find = (pattern: RegExp, side: Side) =>
    joints
      .filter((j) => pattern.test(jointName(j)) && sideOf(j) === side)
      .sort((a, b) => chain(a).length - chain(b).length)[0] as Object3D | undefined;
  const shared = (a: Object3D, b: Object3D) => {
    const other = new Set(chain(b));
    return chain(a).find((o) => other.has(o));
  };

  const arm = (side: 'left' | 'right'): Arm | null => {
    const hand = find(/hand|wrist/i, side);
    const [, lower, upper, above] = hand ? chain(hand) : [];
    if (!hand || !lower || !upper || sideOf(upper) !== side) return null;
    const fingers: Object3D[][] = [];
    const follow = (joint: Object3D, finger: Object3D[]) => {
      const longer = /metacarpal/i.test(jointName(joint)) ? finger : [...finger, joint];
      const next = childrenOf(joint);
      if (next.length) follow(next[0], longer);
      else if (longer.length > 1) fingers.push(longer);
    };
    for (const child of childrenOf(hand)) if (FINGER.test(jointName(child))) follow(child, []);
    return { clavicle: above && sideOf(above) === side ? above : null, upper, lower, hand, fingers };
  };
  const leg = (side: 'left' | 'right'): Leg | null => {
    const foot = find(/foot|ankle/i, side);
    const [, lower, upper] = foot ? chain(foot) : [];
    if (!foot || !lower || !upper || sideOf(upper) !== side) return null;
    return { upper, lower, foot, toe: childrenOf(foot)[0] ?? null };
  };

  const [leftArm, rightArm, leftLeg, rightLeg] = [arm('left'), arm('right'), leg('left'), leg('right')];
  const head = find(/head/i, null);
  if (!leftArm || !rightArm || !leftLeg || !rightLeg || !head) return null;

  const hips = shared(leftLeg.upper, rightLeg.upper);
  const chest = shared(leftArm.clavicle ?? leftArm.upper, rightArm.clavicle ?? rightArm.upper);
  if (!hips || !chest || hips === chest) return null;
  const toHead = chain(head).reverse();
  const from = toHead.indexOf(hips);
  const to = toHead.indexOf(chest);
  if (from < 0 || to <= from) return null;
  return {
    hips,
    spine: toHead.slice(from + 1, to + 1),
    neck: toHead.slice(to + 1, -1),
    head,
    arms: { left: leftArm, right: rightArm },
    legs: { left: leftLeg, right: rightLeg },
  };
}

const FINGER = /thumb|index|middle|ring|pinky|little|finger|metacarpal/i;
export const isThumb = (finger: Object3D[]) => /thumb/i.test(jointName(finger[0]));
