import type { Mesh, Object3D } from 'three';
import { jointName } from './joints.ts';

/**
 * Names that tell a game engine to use a mesh for physics or pathfinding and never draw it. Godot reads the end of
 * the name, and ignores the number Blender adds to copies. Unreal reads the start.
 */
const GODOT = /[-_$](convcolonly|colonly|navmesh|occonly)[.\d]*$/i;
const UNREAL = /^(UCX|UBX|UCP|USP|MCDCX)_/;

export const isCollisionName = (name: string): boolean => GODOT.test(name) || UNREAL.test(name);

/**
 * Takes out the shapes that are only there for physics. They wrap closely around the model and have no material, so
 * they'd cover it in white. A file with nothing else in it keeps them.
 */
export function dropCollision(root: Object3D): void {
  const shapes: Mesh[] = [];
  let visible = 0;
  root.traverse((o) => {
    if (!(o as Mesh).isMesh) return;
    // A glTF mesh with several materials arrives as a group, and only the group has the name from the file.
    const group = (o.parent as { isGroup?: boolean } | null)?.isGroup ? o.parent : null;
    if (isCollisionName(jointName(o)) || (group && isCollisionName(jointName(group)))) shapes.push(o as Mesh);
    else visible++;
  });
  if (!visible) return;
  root.updateMatrixWorld(true);
  for (const shape of shapes) {
    const { parent } = shape;
    // Anything hanging from a shape stays where it is.
    for (const child of [...shape.children]) parent!.attach(child);
    shape.removeFromParent();
    shape.geometry.dispose();
  }
}
