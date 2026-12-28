import {
  type AnimationClip, Box3, BufferGeometry, Color, type Group, type Light, Loader, LoaderUtils, LoadingManager, type Material, Mesh, MeshBasicMaterial,
  type MeshPhongMaterial, MeshStandardMaterial, Object3D, PropertyBinding, SRGBColorSpace, Texture, Vector3, type WebGLRenderer,
} from 'three';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import { ColladaLoader } from 'three/addons/loaders/ColladaLoader.js';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { type GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { TDSLoader } from 'three/addons/loaders/TDSLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { TIFFLoader } from 'three/addons/loaders/TIFFLoader.js';
import { USDLoader } from 'three/addons/loaders/USDLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { extOf, PICTURE_ONLY } from '../../shared/formats.ts';
import { dropCollision } from './collision.ts';
import { fixFbxIndentation } from './fbxtext.ts';
import { applyGodotMaterials } from './godot.ts';
import { isJoint } from './joints.ts';

export interface LoadedModel {
  root: Object3D;
  clips: AnimationClip[];
  /** There is nothing to draw but a skeleton. */
  bonesOnly: boolean;
  /** Names of textures the model asks for that aren't in the library. */
  missing: string[];
  /** How many metres one of its units is. Undefined if the file doesn't say. */
  metres?: number;
}

/** The file is fine but has nothing in it. Exporters leave these behind for objects that only held settings. */
export class EmptyModel extends Error {}

const TEXTURE_WAIT_MS = 10_000;
const PLAIN = 0xb9bdb6;

/** Loads any supported model and waits for its textures. */
export async function loadModel(url: string, ext: string, renderer: WebGLRenderer): Promise<LoadedModel> {
  const textures = new TextureTracker();
  const { root, clips } = await parse(url, ext, textures.manager, renderer);
  await textures.settled();
  dropCollision(root);
  const lost = await applyGodotMaterials(root, url, ext, renderer);

  let meshes = 0;
  let joints = 0;
  const extras: Object3D[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) {
      meshes++;
      tidyMesh(o as Mesh);
    } else if (isJoint(o)) joints++;
    else if ((o as Light).isLight || (o as { isCamera?: boolean }).isCamera) extras.push(o);
  });
  // Lights from the artist's scene would fight with ours.
  for (const o of extras) if (!o.children.length) o.removeFromParent();
  if (!meshes && !joints) joints = markJoints(root, clips);
  if (!meshes && !joints) throw new EmptyModel('It holds a name, but no model, bones or animation.');
  return {
    root,
    clips: clips.filter((c) => c.tracks.length),
    bonesOnly: !meshes,
    missing: [...textures.missing, ...lost],
    metres: metresPerUnit(root, ext),
  };
}

/** FBX files name their unit in centimetres. glTF is always in metres, and three turns DAE and USDZ into metres. */
export function metresPerUnit(root: Object3D, ext: string): number | undefined {
  if (ext === 'fbx') return root.userData.unitScaleFactor > 0 ? root.userData.unitScaleFactor / 100 : undefined;
  return ['glb', 'gltf', 'vrm', 'dae', 'usdz'].includes(ext) ? 1 : undefined;
}

/** Some motion capture files animate a tree of plain nodes. Treat those as the skeleton. */
function markJoints(root: Object3D, clips: AnimationClip[]): number {
  const animated = new Set<Object3D>();
  for (const clip of clips) {
    for (const track of clip.tracks) {
      const node = PropertyBinding.findNode(root, PropertyBinding.parseTrackName(track.name).nodeName) as Object3D | null;
      if (node && node !== root) animated.add(node);
    }
  }
  if (animated.size < 3) return 0;
  for (const node of animated) node.userData.joint = true;
  return animated.size;
}

async function parse(
  url: string,
  ext: string,
  manager: LoadingManager,
  renderer: WebGLRenderer,
): Promise<{ root: Object3D; clips: AnimationClip[] }> {
  const still = (root: Object3D) => ({ root, clips: root.animations ?? [] });
  switch (ext) {
    case 'fbx':
      return still(new FBXLoader(manager).parse(fixFbxIndentation(await fetchData(url)), LoaderUtils.extractUrlBase(url)));
    case 'glb':
    case 'gltf':
    case 'vrm': {
      const gltf = await gltfLoader(manager, renderer).loadAsync(url);
      hideHidden(gltf);
      return { root: gltf.scene, clips: gltf.animations };
    }
    case 'obj':
      return still(await loadObj(url, manager));
    case 'dae': {
      const dae = await new ColladaLoader(manager).loadAsync(url);
      if (!dae) throw new Error('The file could not be read');
      return { root: dae.scene, clips: dae.scene.animations ?? [] };
    }
    case 'stl':
      return still(zUp(plainMesh(await new STLLoader(manager).loadAsync(url))));
    case 'ply':
      return still(plainMesh(await new PLYLoader(manager).loadAsync(url)));
    case '3ds':
      return still(zUp(await new TDSLoader(manager).loadAsync(url)));
    case '3mf':
      return still(zUp(await new ThreeMFLoader(manager).loadAsync(url)));
    case 'usdz':
      return still(await new USDLoader(manager).loadAsync(url));
    case 'bvh': {
      const { skeleton, clip } = await new BVHLoader(manager).loadAsync(url);
      const root = new Object3D();
      root.add(skeleton.bones[0]);
      return { root, clips: [clip] };
    }
    default:
      throw new Error(`No 3D viewer for .${ext} files yet`);
  }
}

let draco: DRACOLoader | undefined;
let ktx2: KTX2Loader | undefined;

function gltfLoader(manager: LoadingManager, renderer: WebGLRenderer): GLTFLoader {
  draco ??= new DRACOLoader();
  ktx2 ??= new KTX2Loader().detectSupport(renderer);
  return new GLTFLoader(manager).setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
}

/** A file can hold both states of an object, such as a chain and the same chain cut, with one hidden. three's loader draws both. */
function hideHidden({ scene, parser }: GLTF): void {
  const nodes: { extensions?: { KHR_node_visibility?: { visible?: boolean } } }[] = parser.json.nodes ?? [];
  scene.traverse((o) => {
    const index = parser.associations.get(o)?.nodes;
    if (index !== undefined && nodes[index]?.extensions?.KHR_node_visibility?.visible === false) o.visible = false;
  });
}

async function loadObj(url: string, manager: LoadingManager): Promise<Group> {
  const text = await fetchText(url);
  const loader = new OBJLoader(manager);
  const folder = url.slice(0, url.lastIndexOf('/') + 1);
  const named = /^mtllib\s+(.+?)\s*$/m.exec(text)?.[1];
  // Exporters often rename the OBJ but not the line that points at its materials.
  const options = [named && folder + encodeURIComponent(named), url.replace(/\.obj$/i, '.mtl')];
  for (const option of options) {
    const mtl = option && (await fetchText(option).catch(() => null));
    if (!mtl) continue;
    const materials = new MTLLoader(manager).setResourcePath(folder).parse(mtl, folder);
    materials.preload();
    loader.setMaterials(materials);
    break;
  }
  return loader.parse(text);
}

async function fetchData(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error('The file could not be read');
  return response.arrayBuffer();
}

const fetchText = async (url: string) => new TextDecoder().decode(await fetchData(url));

function plainMesh(geometry: BufferGeometry): Mesh {
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const vertexColors = !!geometry.attributes.color;
  return new Mesh(geometry, new MeshStandardMaterial({ color: vertexColors ? 0xffffff : PLAIN, vertexColors, roughness: 0.75 }));
}

/** These formats come from CAD and 3D printing, where Z points up. */
function zUp<T extends Object3D>(object: T): Object3D {
  object.rotation.x = -Math.PI / 2;
  const holder = new Object3D();
  holder.add(object);
  return holder;
}

/**
 * Models often name a .tga or .tif while the pack ships a .png, which the app finds and
 * sends instead. So this looks at what arrived rather than at the name.
 */
class LooseTextureLoader extends Loader<Texture> {
  override load(name: string, onLoad?: (texture: Texture) => void, _onProgress?: unknown, onError?: (e: unknown) => void): Texture {
    const texture = new Texture();
    const url = this.manager.resolveURL(this.path + name);
    this.manager.itemStart(url);
    this.read(url, texture)
      .then(() => {
        texture.needsUpdate = true;
        onLoad?.(texture);
      })
      .catch((e) => {
        this.manager.itemError(url);
        onError?.(e);
      })
      .finally(() => this.manager.itemEnd(url));
    return texture;
  }

  private async read(url: string, texture: Texture): Promise<void> {
    const response = await fetch(url);
    if (!response.ok) throw new Error('missing');
    if (response.headers.get('content-type')?.startsWith('image/')) {
      texture.image = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', imageOrientation: 'flipY' });
      texture.flipY = false;
      return;
    }
    const data = await response.arrayBuffer();
    const magic = new DataView(data).getUint16(0);
    const isTiff = magic === 0x4949 || magic === 0x4d4d;
    const { data: pixels, width, height } = (isTiff ? new TIFFLoader().parse(data) : new TGALoader().parse(data)) as {
      data: Uint8Array; width: number; height: number;
    };
    texture.image = new ImageData(new Uint8ClampedArray(pixels), width, height);
  }
}

/** Counts textures in flight, since most loaders return before theirs have arrived. */
class TextureTracker {
  readonly manager = new LoadingManager();
  readonly missing: string[] = [];
  private pending = 0;
  private wake: (() => void) | null = null;

  constructor() {
    const { manager } = this;
    manager.addHandler(/\.(tga|tiff?)$/i, new LooseTextureLoader(manager));
    manager.addHandler(/\.dds$/i, new DDSLoader(manager));
    manager.setURLModifier((url) => {
      if (!url.startsWith('stash://asset/')) return url;
      // Names come straight from the model, so they may hold characters that mean something in a URL.
      const safe = url.replace(/#/g, '%23').replace(/\?/g, '%3F');
      return PICTURE_ONLY.has(extOf(safe)) ? safe.replace('stash://asset/', 'stash://picture/') : safe;
    });
    const { itemStart, itemEnd, itemError } = manager;
    manager.itemStart = (url) => {
      this.pending++;
      itemStart(url);
    };
    manager.itemEnd = (url) => {
      this.pending--;
      itemEnd(url);
      if (!this.pending) this.wake?.();
    };
    manager.itemError = (url) => {
      const name = url.startsWith('blob:') || url.startsWith('data:') ? 'embedded texture' : url.split(/[\\/]|%5C/i).pop()!;
      if (!this.missing.includes(name)) this.missing.push(decodeURIComponent(name));
      itemError(url);
    };
  }

  async settled(): Promise<void> {
    if (!this.pending) return;
    await Promise.race([
      new Promise<void>((done) => (this.wake = done)),
      new Promise<void>((done) => setTimeout(done, TEXTURE_WAIT_MS)),
    ]);
  }
}

function tidyMesh(mesh: Mesh): void {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // Animated bounds are unreliable, and one model at a time is cheap to draw whole.
  mesh.frustumCulled = false;
  const normals = mesh.geometry.attributes.normal?.array;
  // Broken files give fewer normals than vertices, which leaves gaps at the end.
  if (!normals || Number.isNaN(normals[normals.length - 1])) {
    mesh.geometry.deleteAttribute('normal');
    mesh.geometry.computeVertexNormals();
  }
  // A list of materials with no word on which faces use them would draw nothing at all.
  if (Array.isArray(mesh.material) && !mesh.geometry.groups.length) mesh.material = mesh.material[0];
  mesh.material = Array.isArray(mesh.material) ? mesh.material.map(modernize) : modernize(mesh.material);
}

const converted = new WeakMap<Material, Material>();

/** Older formats use a shading model that ignores environment light, so translate it to the current one. */
function modernize(material: Material): Material {
  const old = material as MeshPhongMaterial & { isMeshLambertMaterial?: boolean };
  if (!old.isMeshPhongMaterial && !old.isMeshLambertMaterial) return material;
  const known = converted.get(material);
  if (known) return known;
  const { map, alphaMap, normalMap, bumpMap, emissiveMap, aoMap } = old;
  if (map) map.colorSpace = SRGBColorSpace;
  const result = new MeshStandardMaterial({
    name: old.name,
    color: old.color,
    map, alphaMap, normalMap, bumpMap, emissiveMap, aoMap,
    emissive: old.emissive ?? new Color(0),
    emissiveIntensity: old.emissiveIntensity ?? 1,
    vertexColors: old.vertexColors,
    side: old.side,
    // Some exporters write "fully transparent" when they mean the opposite.
    opacity: old.opacity > 0.01 ? old.opacity : 1,
    transparent: old.transparent && old.opacity > 0.01,
    alphaTest: old.alphaTest,
    roughness: old.isMeshPhongMaterial ? Math.max(0.35, 1 - Math.sqrt((old.shininess ?? 0) / 100) * 0.6) : 0.85,
    metalness: 0,
  });
  converted.set(material, result);
  return result;
}

/** Frees everything a model holds on the GPU. */
export function disposeModel(root: Object3D): void {
  root.traverse((o) => {
    const mesh = o as Mesh & { skeleton?: { dispose(): void } };
    mesh.geometry?.dispose();
    mesh.skeleton?.dispose();
    for (const material of [mesh.material ?? []].flat()) {
      for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
      material.dispose();
    }
  });
}

export interface ModelFacts {
  triangles: number;
  vertices: number;
  materials: number;
  textures: number;
  bones: number;
  size: Vector3;
}

export function describeModel(root: Object3D, box: Box3): ModelFacts {
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  let triangles = 0;
  let vertices = 0;
  let bones = 0;
  root.traverse((o) => {
    if (isJoint(o)) bones++;
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const count = mesh.geometry.attributes.position?.count ?? 0;
    vertices += count;
    triangles += (mesh.geometry.index?.count ?? count) / 3;
    for (const m of [mesh.material].flat()) {
      materials.add(m);
      for (const value of Object.values(m)) if (value instanceof Texture) textures.add(value);
    }
  });
  return { triangles: Math.round(triangles), vertices, materials: materials.size, textures: textures.size, bones, size: box.getSize(new Vector3()) };
}

export const wireMaterial = () => new MeshBasicMaterial({ color: 0xb7d97a, wireframe: true });
export const clayMaterial = () => new MeshStandardMaterial({ color: PLAIN, roughness: 0.8 });
