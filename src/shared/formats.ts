import type { Kind } from './types.ts';

const MODELS = ['fbx', 'glb', 'gltf', 'vrm', 'obj', 'dae', 'stl', 'ply', '3ds', '3mf', 'usdz', 'bvh', 'blend'];
const TEXTURES = [
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif', 'ico',
  'tga', 'tif', 'tiff', 'psd', 'exr', 'hdr', 'dds', 'ktx2', 'heic',
];
const AUDIO = ['wav', 'ogg', 'oga', 'mp3', 'flac', 'm4a', 'aac', 'opus', 'aif', 'aiff'];
/** Not .ts, which is far more often TypeScript than video. */
const VIDEO = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'mpg', 'mpeg', 'ogv', 'wmv'];

export const KIND_BY_EXT = new Map<string, Kind>([
  ...MODELS.map((e) => [e, 'model'] as const),
  ...TEXTURES.map((e) => [e, 'texture'] as const),
  ...AUDIO.map((e) => [e, 'audio'] as const),
  ...VIDEO.map((e) => [e, 'video'] as const),
]);

/** Formats the pages can't decode, so the main process sends them a finished picture instead. */
export const PICTURE_ONLY = new Set(['psd', 'heic', 'blend']);

/** Image formats a model may refer to as a texture. */
export const TEXTURE_EXTS = new Set(TEXTURES);

export function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Builds the URL under which the app serves a file. `via` picks how it is served. */
export function assetUrl(path: string, via: 'asset' | 'picture' | 'converted' = 'asset'): string {
  return `stash://${via}${path.split('/').map(encodeURIComponent).join('/')}`;
}
