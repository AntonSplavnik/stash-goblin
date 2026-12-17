import {
  type CompressedTexture, GLSL3, ImageBitmapLoader, LinearFilter, LinearMipmapLinearFilter, Mesh, NearestFilter, NoBlending,
  NoColorSpace, OrthographicCamera, PlaneGeometry, ShaderMaterial, Texture, Vector2, type WebGLRenderer,
} from 'three';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { TIFFLoader } from 'three/addons/loaders/TIFFLoader.js';
import { PICTURE_ONLY } from '../../shared/formats.ts';

export interface LoadedImage {
  texture: Texture;
  width: number;
  height: number;
  /** Holds values brighter than white, so it needs an exposure setting. */
  hdr: boolean;
  /** Rows are stored top first, which is upside down for the GPU. */
  topDown: boolean;
}

const SVG_SIZE = 1024;
let ktx2: KTX2Loader | undefined;

/** Loads any supported image with its raw values intact, including colour under transparent pixels. */
export async function loadImage(url: string, ext: string, renderer: WebGLRenderer): Promise<LoadedImage> {
  const picture = url.replace('stash://asset/', 'stash://picture/');
  if (PICTURE_ONLY.has(ext)) {
    return wrap(
      await bitmap(picture).catch(() => {
        throw new Error(ext === 'blend' ? 'It was saved without a preview picture.' : 'macOS could not draw it.');
      }),
    );
  }
  switch (ext) {
    case 'tga':
      return wrap(await new TGALoader().loadAsync(url));
    case 'tif':
    case 'tiff':
      // Some rarer TIFF encodings need macOS, which is less faithful with transparency.
      return wrap(await new TIFFLoader().loadAsync(url).catch(() => bitmap(picture)));
    case 'exr':
      return wrap(await new EXRLoader().loadAsync(url), { hdr: true });
    case 'hdr':
      return wrap(await new HDRLoader().loadAsync(url), { hdr: true });
    case 'dds':
      return wrap(await new DDSLoader().loadAsync(url), { topDown: true });
    case 'ktx2':
      ktx2 ??= new KTX2Loader().detectSupport(renderer);
      return wrap(await ktx2.loadAsync(url), { topDown: true });
    case 'svg':
      return wrap(await rasterize(url));
    default:
      return wrap(await bitmap(url));
  }
}

async function bitmap(url: string): Promise<Texture> {
  const loader = new ImageBitmapLoader();
  loader.setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: 'flipY' });
  const texture = new Texture(await loader.loadAsync(url));
  texture.flipY = false;
  return texture;
}

async function rasterize(url: string): Promise<Texture> {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = url;
  await image.decode();
  const scale = SVG_SIZE / Math.max(image.naturalWidth || SVG_SIZE, image.naturalHeight || SVG_SIZE);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((image.naturalWidth || SVG_SIZE) * scale));
  canvas.height = Math.max(1, Math.round((image.naturalHeight || SVG_SIZE) * scale));
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Texture(canvas);
}

function wrap(texture: Texture, { hdr = false, topDown = false } = {}): LoadedImage {
  const { width, height } = texture.image as { width: number; height: number };
  const ownMips = (texture as CompressedTexture).isCompressedTexture;
  texture.colorSpace = NoColorSpace;
  texture.generateMipmaps = !ownMips;
  texture.minFilter = ownMips && (texture.mipmaps?.length ?? 0) < 2 ? LinearFilter : LinearMipmapLinearFilter;
  // Zoomed in, show real pixels rather than a blur.
  texture.magFilter = NearestFilter;
  texture.needsUpdate = true;
  return { texture, width, height, hdr, topDown };
}

export const CHANNELS = ['RGBA', 'RGB', 'R', 'G', 'B', 'A'] as const;

/** Draws an image on the whole canvas at any pan and zoom, one channel at a time or tiled. */
export class ImagePlane {
  readonly center = new Vector2();
  zoom = 1;
  private camera = new OrthographicCamera();
  private material = new ShaderMaterial({
    glslVersion: GLSL3,
    blending: NoBlending,
    depthTest: false,
    toneMapped: false,
    uniforms: {
      map: { value: null }, view: { value: new Vector2() }, size: { value: new Vector2(1, 1) }, center: { value: this.center },
      zoom: { value: 1 }, channel: { value: 0 }, tile: { value: false }, topDown: { value: false }, hdr: { value: false },
      exposure: { value: 1 }, checker: { value: 0 },
    },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform vec2 view, size, center;
      uniform float zoom, exposure, checker;
      uniform int channel;
      uniform bool tile, topDown, hdr;
      out vec4 color;

      void main() {
        vec2 screen = vec2(gl_FragCoord.x, view.y - gl_FragCoord.y);
        vec2 uv = (center + (screen - view * 0.5) / zoom) / size;
        vec2 dx = dFdx(uv), dy = dFdy(uv);
        if (tile) uv = fract(uv);
        else if (uv.x < 0.0 || uv.y < 0.0 || uv.x >= 1.0 || uv.y >= 1.0) { color = vec4(0.0); return; }
        vec4 c = textureGrad(map, topDown ? uv : vec2(uv.x, 1.0 - uv.y), dx, dy);
        if (hdr) {
          vec3 x = max(c.rgb * exposure, 0.0);
          x = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
          c = vec4(pow(x, vec3(1.0 / 2.2)), 1.0);
        }
        if (channel == 1) c.a = 1.0;
        else if (channel == 2) c = vec4(vec3(c.r), 1.0);
        else if (channel == 3) c = vec4(vec3(c.g), 1.0);
        else if (channel == 4) c = vec4(vec3(c.b), 1.0);
        else if (channel == 5) c = vec4(vec3(c.a), 1.0);
        vec2 cell = floor(screen / 16.0);
        float square = mod(cell.x + cell.y, 2.0) * 0.06 + 0.16;
        color = vec4(mix(vec3(square) * checker, c.rgb, c.a), max(c.a, checker));
      }`,
  });
  private mesh = new Mesh(new PlaneGeometry(2, 2), this.material);

  constructor(checker: boolean) {
    this.material.uniforms.checker.value = +checker;
    this.mesh.frustumCulled = false;
  }

  show(image: LoadedImage): void {
    const u = this.material.uniforms;
    u.map.value = image.texture;
    u.size.value.set(image.width, image.height);
    u.topDown.value = image.topDown;
    u.hdr.value = image.hdr;
    u.exposure.value = 1;
    this.center.set(image.width / 2, image.height / 2);
  }

  set(options: { channel?: number; tile?: boolean; exposure?: number }): void {
    for (const [name, value] of Object.entries(options)) this.material.uniforms[name].value = value;
  }

  /** The zoom at which the whole image is visible. */
  fitZoom(renderer: WebGLRenderer, padding = 0): number {
    const view = renderer.getDrawingBufferSize(new Vector2());
    const size = this.material.uniforms.size.value as Vector2;
    return Math.min(Math.max(1, view.x - padding) / size.x, Math.max(1, view.y - padding) / size.y);
  }

  render(renderer: WebGLRenderer): void {
    const u = this.material.uniforms;
    renderer.getDrawingBufferSize(u.view.value);
    u.zoom.value = this.zoom;
    renderer.render(this.mesh, this.camera);
  }
}
