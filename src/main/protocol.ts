import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import { Readable } from 'node:stream';
import { nativeImage, protocol } from 'electron';
import { extOf } from '../shared/formats.ts';
import { readBlendPreview } from './blend.ts';
import type { Converter } from './convert.ts';
import type { Library } from './library.ts';
import type { Thumbnailer } from './thumbs.ts';

const MIME: Record<string, string> = {
  html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', json: 'application/json',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp',
  svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon',
  wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', mp3: 'audio/mpeg', flac: 'audio/flac',
  m4a: 'audio/mp4', aac: 'audio/aac', aif: 'audio/aiff', aiff: 'audio/aiff',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  mpg: 'video/mpeg', mpeg: 'video/mpeg', ogv: 'video/ogg', wmv: 'video/x-ms-wmv',
};

/**
 * Asset packs are files from strangers. The pages may only talk to this app, so
 * nothing inside a model or an SVG can reach the network.
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  'img-src stash: blob: data:',
  'media-src stash: blob:',
  'connect-src stash: blob: data:',
  "font-src 'self'",
].join('; ');

const PICTURE_SIZE = 2048;
const BROWSER_IMAGES = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif', 'ico']);

export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'stash', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  ]);
}

/**
 * Serves everything the pages load:
 *   stash://app/…        the interface itself
 *   stash://asset/…      a file inside a library folder
 *   stash://picture/…    the same, turned into a PNG first
 *   stash://converted/…  a video, converted to something the pages can play. With ?sample, only the start of it
 *   stash://thumb/<key>  a cached thumbnail
 */
export function serve(library: Library, thumbs: Thumbnailer, converter: Converter, uiDir: string): void {
  protocol.handle('stash', async (request) => {
    const url = new URL(request.url);
    const path = normalize(decode(url.pathname));
    try {
      switch (url.host) {
        case 'app':
          return await serveUi(join(uiDir, path));
        case 'thumb':
          return await readFile(thumbs.file(path.slice(1))).then(
            (image) => respond(image, 'image/webp', true),
            () => {
              library.thumbLost(path.slice(1));
              return status(404);
            },
          );
        case 'asset':
        case 'picture': {
          const file = await locate(library, path);
          if (!file) return status(404);
          // A model may ask for a PNG when the pack only has, say, the PSD it was made from.
          const convert = file !== path && BROWSER_IMAGES.has(extOf(path)) && !BROWSER_IMAGES.has(extOf(file));
          return url.host === 'picture' || convert ? await picture(file) : await stream(file, request.headers.get('range'));
        }
        case 'converted': {
          const file = await locate(library, path);
          if (!file) return status(404);
          if (url.searchParams.has('sample')) return respond(await converter.sample(file), MIME.mov);
          return await stream(await converter.whole(file), request.headers.get('range'));
        }
      }
    } catch (e) {
      console.warn('Could not serve', request.url, e instanceof Error ? e.message : e);
    }
    return status(404);
  });
}

async function locate(library: Library, path: string): Promise<string | null> {
  if (!library.owns(path)) return null;
  const found = await stat(path).catch(() => null);
  return found?.isFile() ? path : library.findTexture(path);
}

async function serveUi(file: string): Promise<Response> {
  const response = respond(await readFile(file), MIME[extOf(file)] ?? 'application/octet-stream');
  response.headers.set('Content-Security-Policy', CSP);
  return response;
}

async function picture(file: string): Promise<Response> {
  if (extOf(file) === 'blend') {
    const preview = await readBlendPreview(file);
    if (!preview) return status(404);
    const { width, height, pixels } = preview;
    // Electron wants blue first and colours already multiplied by alpha.
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3] / 255;
      const red = pixels[i];
      pixels[i] = pixels[i + 2] * alpha;
      pixels[i + 1] *= alpha;
      pixels[i + 2] = red * alpha;
    }
    return respond(nativeImage.createFromBitmap(pixels, { width, height }).toPNG(), 'image/png');
  }
  const image = await nativeImage.createThumbnailFromPath(file, { width: PICTURE_SIZE, height: PICTURE_SIZE });
  return respond(image.toPNG(), 'image/png');
}

/** Sends a file, or the part of it the player asked for when seeking. */
async function stream(file: string, range: string | null): Promise<Response> {
  const { size } = await stat(file);
  const headers = new Headers({
    'Content-Type': MIME[extOf(file)] ?? 'application/octet-stream',
    'Access-Control-Allow-Origin': '*',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  });
  const match = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  let start = 0;
  let end = size - 1;
  if (match && (match[1] || match[2])) {
    if (match[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else {
      start = Math.max(0, size - Number(match[2]));
    }
    if (start > end) {
      headers.set('Content-Range', `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  headers.set('Content-Length', String(size ? end - start + 1 : 0));
  const body = size ? (Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream) : null;
  return new Response(body, { status: match ? 206 : 200, headers });
}

function respond(data: Buffer, type: string, forever = false): Response {
  return new Response(new Uint8Array(data), {
    headers: {
      'Content-Type': type,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': forever ? 'public, max-age=31536000, immutable' : 'no-cache',
    },
  });
}

const status = (code: number) => new Response(null, { status: code, headers: { 'Access-Control-Allow-Origin': '*' } });

/** Texture names inside models aren't always escaped properly, e.g. "100%.png". */
function decode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
