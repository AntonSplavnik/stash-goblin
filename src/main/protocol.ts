import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import { Readable } from 'node:stream';
import { nativeImage, protocol } from 'electron';
import { extOf, QUICKLOOK } from '../shared/formats.ts';
import type { Library } from './library.ts';
import type { Thumbnailer } from './thumbs.ts';

const MIME: Record<string, string> = {
  html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', json: 'application/json',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp',
  svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon',
  wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', mp3: 'audio/mpeg', flac: 'audio/flac',
  m4a: 'audio/mp4', aac: 'audio/aac', aif: 'audio/aiff', aiff: 'audio/aiff',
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

const QUICKLOOK_SIZE = 2048;

export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'stash', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  ]);
}

/**
 * Serves everything the pages load:
 *   stash://app/…        the interface itself
 *   stash://asset/…      a file inside a library folder
 *   stash://quicklook/…  the same, drawn as a PNG by macOS
 *   stash://thumb/<key>  a cached thumbnail
 */
export function serve(library: Library, thumbs: Thumbnailer, uiDir: string): void {
  protocol.handle('stash', async (request) => {
    const url = new URL(request.url);
    const path = normalize(decode(url.pathname));
    try {
      switch (url.host) {
        case 'app':
          return await serveUi(join(uiDir, path));
        case 'thumb':
          return respond(await readFile(thumbs.file(path.slice(1))), 'image/webp', true);
        case 'asset':
        case 'quicklook': {
          const file = await locate(library, path);
          if (!file) return status(404);
          const draw = url.host === 'quicklook' || (file !== path && QUICKLOOK.has(extOf(file)));
          return draw ? await quickLook(file) : await stream(file, request.headers.get('range'));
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

async function quickLook(file: string): Promise<Response> {
  const image = await nativeImage.createThumbnailFromPath(file, { width: QUICKLOOK_SIZE, height: QUICKLOOK_SIZE });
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
