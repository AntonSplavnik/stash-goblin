import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Converter } from '../src/main/convert.ts';

test('a video that can’t be converted fails and leaves nothing behind', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'goblin-'));
  t.after(() => rm(base, { recursive: true }));
  const source = join(base, 'broken.mov');
  await writeFile(source, 'not a video');
  const dir = join(base, 'converted');
  const converter = new Converter(dir);
  await assert.rejects(converter.sample(source), /could not convert/);
  await assert.rejects(converter.whole(source), /could not convert/);
  assert.deepEqual(await readdir(dir), []);
  converter.close();
  assert.equal(existsSync(dir), false);
  assert.equal(existsSync(source), true);
});

test('copies left behind by a crash are deleted on start', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'goblin-'));
  t.after(() => rm(base, { recursive: true }));
  const dir = join(base, 'converted');
  await mkdir(dir);
  await writeFile(join(dir, '1.mov'), 'old');
  new Converter(dir);
  assert.equal(existsSync(dir), false);
});
