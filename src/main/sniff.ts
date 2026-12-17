import { open, readFile } from 'node:fs/promises';

export interface ModelContents {
  mesh: boolean;
  anim: boolean;
}

const MESH_ONLY: ModelContents = { mesh: true, anim: false };
const FBX_HEAD = 64 * 1024;
const FBX_HEAD_MAX = 1024 * 1024;
const JSON_MAX = 64 * 1024 * 1024;

/**
 * Finds out whether a model file holds geometry, animation or both while reading
 * as little of it as possible. Anything unreadable is treated as a plain model.
 */
export async function sniffModel(path: string, ext: string, size: number): Promise<ModelContents> {
  try {
    switch (ext) {
      case 'fbx':
        return sniffFbx(await readFbxHead(path, size));
      case 'glb':
      case 'vrm':
        return sniffGltfJson(await readGlbJson(path));
      case 'gltf':
        return size > JSON_MAX ? MESH_ONLY : sniffGltfJson(await readFile(path, 'utf8'));
      case 'dae': {
        if (size > JSON_MAX) return MESH_ONLY;
        const xml = await readFile(path, 'utf8');
        return settle(/<geometry[\s>]/.test(xml), /<animation[\s>]/.test(xml));
      }
      case 'bvh':
        return { mesh: false, anim: true };
      default:
        return MESH_ONLY;
    }
  } catch {
    return MESH_ONLY;
  }
}

/** A file with neither is still listed as a model, so it doesn't vanish from every category. */
function settle(mesh: boolean, anim: boolean): ModelContents {
  return { mesh: mesh || !anim, anim };
}

/** The "Definitions" block near the top of an FBX lists every object type in the file. */
export function sniffFbx(head: string): ModelContents {
  const start = head.indexOf('Definitions');
  if (start < 0) return MESH_ONLY;
  const end = definitionsEnd(head, start);
  const block = head.slice(start, end < 0 ? undefined : end);
  const types = new Set<string>();
  for (const m of block.matchAll(/ObjectType(?:S([\s\S])\0\0\0|:\s*")(\w+)/g)) {
    // Binary strings carry their length, and the byte after one can look like a letter.
    types.add(m[1] ? m[2].slice(0, m[1].charCodeAt(0)) : m[2]);
  }
  return settle(types.has('Geometry'), types.has('AnimationCurveNode') || types.has('AnimationCurve'));
}

function definitionsEnd(head: string, start: number): number {
  const m = /\x07Objects|\nObjects:/.exec(head.slice(start));
  return m ? start + m.index : -1;
}

async function readFbxHead(path: string, size: number): Promise<string> {
  const head = await readHead(path, FBX_HEAD);
  const start = head.indexOf('Definitions');
  const complete = start >= 0 && definitionsEnd(head, start) >= 0;
  return complete || size <= FBX_HEAD ? head : readHead(path, FBX_HEAD_MAX);
}

async function readHead(path: string, length: number): Promise<string> {
  const file = await open(path);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, 0);
    return buffer.toString('latin1', 0, bytesRead);
  } finally {
    await file.close();
  }
}

async function readGlbJson(path: string): Promise<string> {
  const file = await open(path);
  try {
    const head = Buffer.alloc(20);
    await file.read(head, 0, 20, 0);
    const length = head.readUInt32LE(12);
    if (head.toString('latin1', 0, 4) !== 'glTF' || length > JSON_MAX) throw new Error('not a GLB');
    const json = Buffer.alloc(length);
    await file.read(json, 0, length, 20);
    return json.toString('utf8');
  } finally {
    await file.close();
  }
}

function sniffGltfJson(text: string): ModelContents {
  const doc = JSON.parse(text);
  return settle((doc.meshes?.length ?? 0) > 0, (doc.animations?.length ?? 0) > 0);
}
