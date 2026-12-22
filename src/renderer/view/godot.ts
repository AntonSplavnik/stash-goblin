import {
  BackSide, Color, DoubleSide, FrontSide, LinearFilter, type Material, type Mesh, MeshStandardMaterial, NearestFilter, NoColorSpace, type Object3D,
  RepeatWrapping, SRGBColorSpace, type Texture, type WebGLRenderer,
} from 'three';
import { assetUrl, extOf } from '../../shared/formats.ts';
import { loadImage } from './image.ts';

/**
 * Models made for Godot often leave their materials out. Godot keeps an .import file next to the model, which can link
 * each material name in it to a .tres material, and that names the images.
 */
const IMPORTED = new Set(['glb', 'gltf', 'fbx', 'dae']);
const ASSET = 'stash://asset';

export interface GodotMaterial {
  /** Paths of the images it uses, by the id its properties call them. */
  images: Map<string, string>;
  props: Map<string, string>;
}

/** Which material file stands in for each material in the model. Newer versions give an id, and the path as a fallback. */
export function readImport(text: string): Map<string, string> {
  const links = new Map<string, string>();
  for (const [, name, body] of text.matchAll(/"((?:[^"\\]|\\.)*)":\s*\{([^{}]*"use_external\/enabled":\s*true[^{}]*)\}/g)) {
    const path = /"use_external\/(?:fallback_)?path":\s*"(res:\/\/[^"]+)"/.exec(body)?.[1];
    if (path) links.set(name.replace(/\\(.)/g, '$1'), path);
  }
  return links;
}

/** Reads a .tres file. Null if it isn't an ordinary material, such as a shader. */
export function readMaterial(text: string): GodotMaterial | null {
  if (!/^\[gd_resource [^\n]*type="(Standard|ORM)Material3D"/.test(text.trimStart())) return null;
  const images = new Map<string, string>();
  for (const [, attributes] of text.matchAll(/^\[ext_resource (.*)\]\s*$/gm)) {
    const path = /(?:^|\s)path="([^"]+)"/.exec(attributes)?.[1];
    const id = /(?:^|\s)id="?([^"\s]+)"?/.exec(attributes)?.[1];
    if (path && id) images.set(id, path);
  }
  const props = new Map<string, string>();
  const body = /^\[resource\]\s*$/m.exec(text);
  if (body) for (const [, key, value] of text.slice(body.index).matchAll(/^(\w+) = (.+?)\s*$/gm)) props.set(key, value);
  return { images, props };
}

/**
 * Where a res:// path could be on disk. Nothing says which folder is the Godot project, so this tries every folder
 * above the model, nearest first. Godot also finds files that were moved, so the model's own folder comes last.
 */
export function placesFor(resource: string, model: string): { path: string; project: string }[] {
  const inside = resource.slice('res://'.length);
  const folder = model.slice(0, model.lastIndexOf('/'));
  const places: { path: string; project: string }[] = [];
  for (let dir = folder; dir; dir = dir.slice(0, dir.lastIndexOf('/'))) places.push({ path: `${dir}/${inside}`, project: dir });
  places.push({ path: `${folder}/${inside.split('/').pop()}`, project: folder });
  return places;
}

/** Puts the materials Godot would use on a model. Returns the names of images it couldn't find. */
export async function applyGodotMaterials(root: Object3D, url: string, ext: string, renderer: WebGLRenderer): Promise<string[]> {
  if (!IMPORTED.has(ext) || !url.startsWith(`${ASSET}/`)) return [];
  const settings = await read(`${url}.import`);
  const links = settings ? readImport(settings) : null;
  if (!links?.size) return [];
  const model = url.slice(ASSET.length).split('/').map(decodeURIComponent).join('/');
  const missing = new Set<string>();
  const made = new Map<string, MeshStandardMaterial | null>();
  // Materials often share one file, and images are big, so each file is read once.
  const byFile = new Map<string, Promise<MeshStandardMaterial | null>>();
  await Promise.all([...links].map(async ([name, resource]) => {
    let material = byFile.get(resource);
    if (!material) byFile.set(resource, (material = load(resource, model, ext, renderer, missing)));
    made.set(name, await material);
  }));

  const swap = (old: Material, mesh: Mesh): Material => {
    const material = made.get(old.name);
    if (!material) return old;
    if (!material.vertexColors || mesh.geometry.attributes.color) return material;
    // Without colours of its own, the mesh would turn black.
    const plain = material.clone();
    plain.vertexColors = false;
    return plain;
  };
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (mesh.isMesh) mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => swap(m, mesh)) : swap(mesh.material, mesh);
  });
  return [...missing];
}

async function read(url: string): Promise<string | null> {
  const response = await fetch(url).catch(() => null);
  return response?.ok ? response.text() : null;
}

async function load(resource: string, model: string, ext: string, renderer: WebGLRenderer, missing: Set<string>): Promise<MeshStandardMaterial | null> {
  for (const { path, project } of placesFor(resource, model)) {
    const text = await read(assetUrl(path));
    if (text === null) continue;
    const found = readMaterial(text);
    return found && build(found, path, project, ext, renderer, missing);
  }
  return null;
}

async function build(
  { images, props }: GodotMaterial, file: string, project: string, ext: string, renderer: WebGLRenderer, missing: Set<string>,
): Promise<MeshStandardMaterial> {
  const number = (key: string, otherwise: number) => (props.has(key) ? Number(props.get(key)) : otherwise);
  const on = (key: string) => props.get(key) === 'true';
  const list = (key: string) => /\(([^)]*)\)/.exec(props.get(key) ?? '')?.[1].split(',').map(Number);
  const scale = list('uv1_scale') ?? [1, 1];
  const offset = list('uv1_offset') ?? [0, 0];
  const smooth = number('texture_filter', 3) % 2 === 1;
  // glTF counts image rows from the top. Every other format counts from the bottom.
  const topDown = ext === 'glb' || ext === 'gltf';
  let normalsDown = false;

  const image = async (key: string, colour = false): Promise<Texture | null> => {
    const id = /^ExtResource\(\s*"?([^"\s)]+)"?\s*\)/.exec(props.get(key) ?? '')?.[1];
    const named = id && images.get(id);
    if (!named) return null;
    const path = named.startsWith('res://') ? `${project}/${named.slice('res://'.length)}` : `${file.slice(0, file.lastIndexOf('/'))}/${named}`;
    const loaded = await loadImage(assetUrl(path), extOf(path), renderer).catch(() => null);
    if (!loaded) {
      missing.add(named.split('/').pop()!);
      return null;
    }
    const { texture } = loaded;
    texture.colorSpace = colour ? SRGBColorSpace : NoColorSpace;
    texture.magFilter = smooth ? LinearFilter : NearestFilter;
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    texture.wrapS = texture.wrapT = RepeatWrapping;
    // Godot counts from the top when it scales and moves an image, whatever the file does.
    const flipped = topDown !== loaded.topDown;
    texture.repeat.set(scale[0], flipped ? -scale[1] : scale[1]);
    const fromTop = topDown ? offset[1] : offset[1] + scale[1];
    texture.offset.set(offset[0], loaded.topDown ? fromTop : 1 - fromTop);
    texture.needsUpdate = true;
    if (key === 'normal_texture') normalsDown = loaded.topDown;
    return texture;
  };

  const orm = await image('orm_texture');
  const [map, roughnessMap, metalnessMap, aoMap, normalMap, emissiveMap] = await Promise.all([
    image('albedo_texture', true),
    orm ?? image('roughness_texture'),
    orm ?? image('metallic_texture'),
    orm ?? (on('ao_enabled') ? image('ao_texture') : null),
    on('normal_enabled') ? image('normal_texture') : null,
    on('emission_enabled') ? image('emission_texture', true) : null,
  ]);
  const [r, g, b, a = 1] = list('albedo_color') ?? [1, 1, 1, 1];
  const transparency = number('transparency', 0);
  const blended = transparency === 1 || transparency === 4;
  const glow = list('emission') ?? [0, 0, 0];
  const material = new MeshStandardMaterial({
    name: file.split('/').pop()!.replace(/\.\w+$/, ''),
    color: new Color().setRGB(r, g, b, SRGBColorSpace),
    map, roughnessMap, metalnessMap, aoMap, normalMap, emissiveMap,
    roughness: number('roughness', 1),
    metalness: number('metallic', orm ? 1 : 0),
    transparent: blended,
    opacity: blended ? a : 1,
    alphaTest: transparency === 2 || transparency === 3 ? number('alpha_scissor_threshold', 0.5) : 0,
    side: [FrontSide, BackSide, DoubleSide][number('cull_mode', 0)] ?? FrontSide,
    vertexColors: on('vertex_color_use_as_albedo'),
  });
  const bump = number('normal_scale', 1);
  material.normalScale.set(bump, normalsDown ? -bump : bump);
  if (on('emission_enabled')) {
    // Godot adds this colour to the image, and three multiplies them, so black would switch the image off.
    if (emissiveMap && !glow.slice(0, 3).some(Boolean)) material.emissive.set(0xffffff);
    else material.emissive.setRGB(glow[0], glow[1], glow[2], SRGBColorSpace);
    material.emissiveIntensity = number('emission_energy_multiplier', 1);
  }
  return material;
}
