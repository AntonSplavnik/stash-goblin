import type { Bone, Object3D } from 'three';

/** Rig helpers that don't belong to the visible body: IK targets, twist and corrective bones, sockets. */
const HELPER =
  /^ik_|^VB[ _]|twist|corrective|latissimus|_(bck|fwd|in|out|scap|pec|tricep|bicep|lwr|knee|kneeBack|inner|outer)(_|$)|^(interaction|center_of_mass|attach)$|^weapon|handslot|_end$|_end_|_nub$/i;
/** These mark where the character stands, not a part of it. */
const ORIGIN = /^(root|armature|reference|scene|rootnode)$/i;
const LEFT = /(^|[_.\s:-])l($|[_.\s-])|left/i;
const RIGHT = /(^|[_.\s:-])r($|[_.\s-])|right/i;

export type Side = 'left' | 'right' | null;

/** Loaders strip dots and colons from names, so "hand.l" turns into "handl". This is the name in the file. */
export function jointName(o: Object3D): string {
  return o.userData.originalName ?? o.userData.name ?? o.name;
}

export function sideOf(o: Object3D): Side {
  const name = jointName(o);
  // The second test is for names such as "lThigh", used by Poser and many BVH files.
  if (LEFT.test(name) || /^l[A-Z]/.test(name)) return 'left';
  return RIGHT.test(name) || /^r[A-Z]/.test(name) ? 'right' : null;
}

/** Some files animate plain nodes instead of bones. The loader marks those as joints. */
export const isJoint = (o: Object3D): boolean => !!(o as Bone).isBone || !!o.userData.joint;

/** The joints that make up the visible body, parents first. */
export function bodyJoints(root: Object3D): Object3D[] {
  const all: Object3D[] = [];
  root.traverse((o) => {
    if (isJoint(o)) all.push(o);
  });
  const body = all.filter((o) => !HELPER.test(jointName(o)) && !ORIGIN.test(jointName(o)));
  // An unfamiliar rig might match the helper names by accident, so never hide most of it.
  return body.length >= 3 ? body : all;
}
