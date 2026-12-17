import { DoubleSide, LinearFilter, type Material, type Mesh, MeshStandardMaterial, type Object3D, RepeatWrapping, SRGBColorSpace, type Texture, type WebGLRenderer } from 'three';
import { assetUrl, extOf } from '../../shared/formats.ts';
import type { Look } from '../../shared/types.ts';
import { loadImage } from './image.ts';

/** The pieces of a model that can each carry their own image, in the order they're numbered in a Look. */
export function partsOf(root: Object3D): Mesh[] {
  const parts: Mesh[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) parts.push(o as Mesh);
  });
  return parts;
}

/** Puts images on a model that came without them, and can take them off again. */
export class Paint {
  readonly parts: Mesh[];
  /** Names of chosen images that could no longer be loaded. */
  missing: string[] = [];
  private renderer: WebGLRenderer;
  private topDown: boolean;
  private bare: (Material | Material[])[];
  private turn = 0;
  private coats = new Map<string, Promise<MeshStandardMaterial>>();

  constructor(root: Object3D, ext: string, renderer: WebGLRenderer) {
    this.renderer = renderer;
    this.parts = partsOf(root);
    this.bare = this.parts.map((p) => p.material);
    // glTF counts image rows from the top. Every other format counts from the bottom.
    this.topDown = ext === 'glb' || ext === 'gltf' || ext === 'vrm';
  }

  async apply(look: Look | null): Promise<void> {
    const turn = ++this.turn;
    this.missing = [];
    const coats = await Promise.all(
      this.parts.map((_, i) => {
        const path = look?.paint[i] ?? look?.paint['*'];
        return path ? this.coat(path, look!.flip).catch(() => this.lost(path)) : null;
      }),
    );
    // A newer choice may have overtaken this one while its image was loading.
    if (turn === this.turn) this.parts.forEach((part, i) => (part.material = coats[i] ?? this.bare[i]));
  }

  dispose(): void {
    this.parts.forEach((part, i) => (part.material = this.bare[i]));
    for (const coat of this.coats.values()) {
      coat.then(
        (material) => {
          material.map?.dispose();
          material.dispose();
        },
        () => {},
      );
    }
    this.coats.clear();
  }

  private lost(path: string): null {
    const name = path.split('/').pop()!;
    if (!this.missing.includes(name)) this.missing.push(name);
    return null;
  }

  /** One material per image, shared by all the parts that wear it. */
  private coat(path: string, flip: boolean): Promise<MeshStandardMaterial> {
    const key = `${flip}|${path}`;
    let coat = this.coats.get(key);
    if (!coat) this.coats.set(key, (coat = this.mix(path, flip)));
    return coat;
  }

  private async mix(path: string, flip: boolean): Promise<MeshStandardMaterial> {
    const image = await loadImage(assetUrl(path), extOf(path), this.renderer);
    const map: Texture = image.texture;
    map.colorSpace = SRGBColorSpace;
    map.magFilter = LinearFilter;
    map.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    map.wrapS = map.wrapT = RepeatWrapping;
    if ((this.topDown !== image.topDown) !== flip) {
      map.repeat.y = -1;
      map.offset.y = 1;
    }
    map.needsUpdate = true;
    // Models exported without materials often have faces that only work from one side or the other.
    return new MeshStandardMaterial({ map, roughness: 0.85, side: DoubleSide });
  }
}
