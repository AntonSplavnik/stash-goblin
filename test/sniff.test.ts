import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sniffFbx, sniffModel } from '../src/main/sniff.ts';

const binary = (...types: string[]) =>
  `Kaydara FBX Binary\0\x0bDefinitions${types
    .map((t) => `\x0aObjectTypeS${String.fromCharCode(t.length)}\0\0\0${t}v`)
    .join('')}\x07ObjectsGeometry`;

test('binary FBX: motion only, mesh only, and both', () => {
  assert.deepEqual(sniffFbx(binary('Model', 'AnimationCurveNode')), { mesh: false, anim: true });
  assert.deepEqual(sniffFbx(binary('Model', 'Geometry')), { mesh: true, anim: false });
  assert.deepEqual(sniffFbx(binary('Geometry', 'AnimationCurve')), { mesh: true, anim: true });
});

test('ASCII FBX', () => {
  const head = 'Definitions:  {\n ObjectType: "Model" {\n }\n ObjectType: "Geometry" {\n }\n}\nObjects:  {';
  assert.deepEqual(sniffFbx(head), { mesh: true, anim: false });
});

test('an FBX with neither still counts as a model', () => {
  assert.deepEqual(sniffFbx(binary('Model')), { mesh: true, anim: false });
  assert.deepEqual(sniffFbx('garbage'), { mesh: true, anim: false });
});

test('GLB and glTF', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'goblin-'));
  const json = Buffer.from(JSON.stringify({ meshes: [{}], animations: [{}] }));
  const head = Buffer.alloc(20);
  head.write('glTF');
  head.writeUInt32LE(json.length, 12);
  head.write('JSON', 16);
  await writeFile(join(dir, 'a.glb'), Buffer.concat([head, json]));
  await writeFile(join(dir, 'b.gltf'), JSON.stringify({ meshes: [{}] }));
  await writeFile(join(dir, 'broken.glb'), 'nope');
  assert.deepEqual(await sniffModel(join(dir, 'a.glb'), 'glb', 100), { mesh: true, anim: true });
  assert.deepEqual(await sniffModel(join(dir, 'b.gltf'), 'gltf', 100), { mesh: true, anim: false });
  assert.deepEqual(await sniffModel(join(dir, 'broken.glb'), 'glb', 4), { mesh: true, anim: false });
});
