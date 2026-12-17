import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync, zstdCompressSync } from 'node:zlib';
import { findPreview, readBlendPreview } from '../src/main/blend.ts';

// A 1×2 picture. Blender stores the bottom row first.
const body = Buffer.alloc(16);
body.writeInt32LE(1, 0);
body.writeInt32LE(2, 4);
body.set([1, 1, 1, 255, 2, 2, 2, 255], 8);

const block = (code: string, data: Buffer, modern: boolean) => {
  const head = Buffer.alloc(modern ? 32 : 24);
  head.write(code);
  if (modern) head.writeBigInt64LE(BigInt(data.length), 16);
  else head.writeInt32LE(data.length, 4);
  return Buffer.concat([head, data]);
};
const blend = (modern: boolean, ...blocks: [string, Buffer][]) =>
  Buffer.concat([Buffer.from(modern ? 'BLENDER17-01v0500' : 'BLENDER-v306'), ...blocks.map(([c, d]) => block(c, d, modern))]);

for (const modern of [false, true]) {
  test(`finds the preview in ${modern ? 'Blender 5' : 'older'} files`, () => {
    const preview = findPreview(blend(modern, ['REND', Buffer.alloc(72)], ['TEST', body]));
    assert.deepEqual([preview?.width, preview?.height, ...preview!.pixels], [1, 2, 2, 2, 2, 255, 1, 1, 1, 255]);
  });
}

test('returns nothing when there is no preview', () => {
  assert.equal(findPreview(blend(true, ['REND', Buffer.alloc(8)], ['GLOB', Buffer.alloc(8)])), null);
  assert.equal(findPreview(Buffer.from('not a blend file at all')), null);
});

test('reads compressed files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'goblin-'));
  const data = blend(true, ['REND', Buffer.alloc(72)], ['TEST', body]);
  for (const [name, packed] of [['zstd', zstdCompressSync(data)], ['gzip', gzipSync(data)]] as const) {
    await writeFile(join(dir, name), packed);
    assert.equal((await readBlendPreview(join(dir, name)))?.height, 2);
  }
});
