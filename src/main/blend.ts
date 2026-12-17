import { open } from 'node:fs/promises';
import { promisify } from 'node:util';
import { constants, gunzip, zstdDecompress } from 'node:zlib';

export interface BlendPreview {
  width: number;
  height: number;
  /** RGBA, top row first. */
  pixels: Buffer;
}

/** The preview comes before the scene data, so the start of the file is enough. */
const HEAD = 4 * 1024 * 1024;

/** Reads the small picture Blender stores in a file when it saves. Returns null if there isn't one. */
export async function readBlendPreview(path: string): Promise<BlendPreview | null> {
  const file = await open(path);
  let head: Buffer;
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(HEAD), 0, HEAD, 0);
    head = buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
  return findPreview(await unpack(head));
}

/** Compressed files are cut off at HEAD, so the decompressors are told to accept a partial stream. */
async function unpack(head: Buffer): Promise<Buffer> {
  if (head.readUInt32LE(0) === 0xfd2fb528) return promisify(zstdDecompress)(head, { finishFlush: constants.ZSTD_e_flush });
  if (head.readUInt16BE(0) === 0x1f8b) return promisify(gunzip)(head, { finishFlush: constants.Z_SYNC_FLUSH });
  return head;
}

export function findPreview(data: Buffer): BlendPreview | null {
  if (data.toString('latin1', 0, 7) !== 'BLENDER') return null;
  // Before Blender 5 the header was "BLENDER-v306": pointer size, byte order, version.
  // Since then it's "BLENDER17-01v0500", which starts with its own length.
  const modern = /^\d\d$/.test(data.toString('latin1', 7, 9));
  if (!modern && data[8] !== 0x76) return null; // Big-endian files come from machines long gone.
  const pointer = data[7] === 0x5f ? 4 : 8;
  let at = modern ? Number(data.toString('latin1', 7, 9)) : 12;
  const blockHead = modern ? 32 : 16 + pointer;
  while (at + blockHead <= data.length) {
    const code = data.toString('latin1', at, at + 4);
    const length = modern ? Number(data.readBigInt64LE(at + 16)) : data.readInt32LE(at + 4);
    const body = at + blockHead;
    if (code === 'TEST') {
      const width = data.readInt32LE(body);
      const height = data.readInt32LE(body + 4);
      const stride = width * 4;
      const valid = width > 0 && height > 0 && width <= 2048 && height <= 2048 && body + 8 + stride * height <= data.length;
      if (!valid) return null;
      const rows = Array.from({ length: height }, (_, y) => {
        const start = body + 8 + (height - 1 - y) * stride;
        return data.subarray(start, start + stride);
      });
      return { width, height, pixels: Buffer.concat(rows) };
    }
    if (code === 'GLOB' || code === 'ENDB' || length < 0) return null;
    at = body + length;
  }
  return null;
}
