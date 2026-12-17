import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Library } from '../src/main/library.ts';
import type { Query } from '../src/shared/types.ts';

const ALL: Query = { text: '', category: 'all', exts: [], folder: '', sort: 'folder' };

async function setup(t: TestContext, files: string[]) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'goblin-')));
  const root = join(base, 'pack');
  await mkdir(root);
  for (const f of files) await put(root, f);
  const library = new Library(join(base, 'library.db'));
  t.after(async () => {
    try {
      library.close();
    } catch {}
    await rm(base, { recursive: true });
  });
  const names = (q: Partial<Query> = {}) =>
    library.assets(library.query({ ...ALL, ...q }).ids).map((a) => a.path.slice(root.length + 1));
  return { base, root, library, names };
}

async function put(root: string, file: string, text = 'x') {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), text);
}

async function until(check: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('timed out');
}

test('indexes assets and ignores junk, hidden files and engine caches', async (t) => {
  const { library, root, names } = await setup(t, [
    'tree.obj', 'notes.txt', '._tree.obj', '.hidden/a.png', 'node_modules/x/b.png',
    'Game/ProjectSettings/p.asset', 'Game/Library/cache.png', 'Game/Assets/hero.png',
    'Library/real.png',
  ]);
  await library.addRoot(root);
  assert.deepEqual(names(), ['Game/Assets/hero.png', 'Library/real.png', 'tree.obj']);
});

test('searches by folder and file name, and filters by type, format and folder', async (t) => {
  const { library, root, names } = await setup(t, ['Nature/Tree Big.obj', 'Nature/bark.png', 'SFX/tree fall.wav', 'SFX/hit.ogg']);
  await library.addRoot(root);
  assert.deepEqual(names({ text: 'TREE' }), ['Nature/Tree Big.obj', 'SFX/tree fall.wav']);
  assert.deepEqual(names({ text: 'nature big' }), ['Nature/Tree Big.obj']);
  assert.deepEqual(names({ category: 'audio', exts: ['ogg'] }), ['SFX/hit.ogg']);
  assert.deepEqual(names({ folder: join(root, 'Nature') }), ['Nature/bark.png', 'Nature/Tree Big.obj']);
  const { counts } = library.query({ ...ALL, text: 'tree' });
  assert.deepEqual(counts, { all: 2, model: 1, animation: 0, texture: 0, audio: 1 });
});

test('counts the folder tree', async (t) => {
  const { library, root } = await setup(t, ['a/one.png', 'a/deep/two.png', 'b/three.png']);
  await library.addRoot(root);
  assert.equal(library.roots()[0].count, 3);
  assert.deepEqual(
    library.children(root).map((f) => [f.name, f.count, f.hasChildren]),
    [['a', 2, true], ['b', 1, false]],
  );
});

test('a rescan picks up new, changed and deleted files, and remembers the rest', async (t) => {
  const { base, library, root } = await setup(t, ['keep.png', 'change.png', 'delete.png']);
  await library.addRoot(root);
  const byName = () => new Map(library.assets(library.query(ALL).ids).map((a) => [a.name, a]));
  const before = byName();
  for (const a of before.values()) library.setThumb(a.id, a.key, 1, '');
  library.close();

  await put(root, 'change.png', 'longer than before');
  await put(root, 'new.png');
  await rm(join(root, 'delete.png'));
  const again = new Library(join(base, 'library.db'));
  t.after(() => again.close());
  await again.scanAll();
  const after = new Map(again.assets(again.query(ALL).ids).map((a) => [a.name, a]));
  assert.deepEqual([...after.keys()].sort(), ['change.png', 'keep.png', 'new.png']);
  assert.equal(after.get('keep.png')!.thumb, 1);
  assert.equal(after.get('change.png')!.thumb, 0);
  assert.equal(after.get('change.png')!.id, before.get('change.png')!.id);
  assert.notEqual(after.get('change.png')!.key, before.get('change.png')!.key);
});

test('keeps the index of a folder that has gone offline', async (t) => {
  const { library, root, names } = await setup(t, ['a.png']);
  await library.addRoot(root);
  await rename(root, `${root}-unplugged`);
  await library.scanAll();
  assert.equal(library.roots()[0].offline, true);
  assert.deepEqual(names(), ['a.png']);
});

test('removing a folder keeps files that another library folder still covers', async (t) => {
  const { library, root, names } = await setup(t, ['a.png', 'inner/b.png']);
  await library.addRoot(root);
  await library.addRoot(join(root, 'inner'));
  assert.equal(names().length, 2);
  library.removeRoot(root);
  assert.deepEqual(names(), ['inner/b.png']);
});

test('notices changes on disk by itself', async (t) => {
  const { library, root, names } = await setup(t, ['a.png', 'old/b.png']);
  await library.addRoot(root);
  await new Promise((r) => setTimeout(r, 300));
  await put(root, 'fresh/c.png');
  await rename(join(root, 'old'), join(root, 'renamed'));
  await until(() => names().join() === 'a.png,fresh/c.png,renamed/b.png');
});

test('finds textures a model names wrongly, nearest first', async (t) => {
  const { library, root } = await setup(t, ['A/Textures/Wood.png', 'B/Textures/wood.png', 'B/models/crate.fbx', 'B/Textures/leaf.tga']);
  await library.addRoot(root);
  assert.equal(library.findTexture(join(root, 'B/models/wood.png')), join(root, 'B/Textures/wood.png'));
  assert.equal(library.findTexture(join(root, 'B/models/C:\\Users\\me\\wood.png')), join(root, 'B/Textures/wood.png'));
  assert.equal(library.findTexture(join(root, 'B/models/leaf.png')), join(root, 'B/Textures/leaf.tga'));
  assert.equal(library.findTexture(join(root, 'B/models/none.png')), null);
  assert.equal(library.findTexture('/etc/wood.png'), null);
});

test('a lost thumbnail is drawn again', async (t) => {
  const { library, root } = await setup(t, ['a.png']);
  await library.addRoot(root);
  const [a] = library.assets(library.query(ALL).ids);
  library.setThumb(a.id, a.key, 1, '8×8');
  library.thumbLost(a.key);
  assert.equal(library.get(a.id)?.thumb, 0);
});

test('suggests textures from the same pack first', async (t) => {
  const { library, root } = await setup(t, ['Other/camo.png', 'USMC/Mesh/soldier.obj', 'USMC/Texture2D/camo.png', 'USMC/Texture2D/gear.png']);
  await library.addRoot(root);
  const soldier = library.assets(library.query({ ...ALL, category: 'model' }).ids)[0];
  const suggest = (text: string) => library.nearbyTextures(soldier.id, text, 10).map((a) => a.path.slice(root.length + 1));
  assert.deepEqual(suggest(''), ['USMC/Texture2D/camo.png', 'USMC/Texture2D/gear.png', 'Other/camo.png']);
  assert.deepEqual(suggest('camo'), ['USMC/Texture2D/camo.png', 'Other/camo.png']);
});

test('remembers how a model should look, and redraws its thumbnail', async (t) => {
  const { base, library, root } = await setup(t, ['soldier.obj', 'camo.png']);
  await library.addRoot(root);
  const soldier = library.assets(library.query({ ...ALL, category: 'model' }).ids)[0];
  library.setThumb(soldier.id, soldier.key, 1, '');
  const camo = join(root, 'camo.png');
  library.setLook(soldier.id, { turn: 5, flip: false, paint: { '*': camo, 2: '/etc/passwd', bad: camo } });
  const look = { turn: 1, flip: false, paint: { '*': camo } };
  const after = library.assets([soldier.id])[0];
  assert.deepEqual([after.look, after.thumb], [look, 0]);
  assert.notEqual(after.key, soldier.key);
  library.close();

  const again = new Library(join(base, 'library.db'));
  t.after(() => again.close());
  assert.deepEqual(again.assets([soldier.id])[0].look, look);
  assert.equal(again.assets([soldier.id])[0].key, after.key);
  again.setLook(soldier.id, { turn: 0, flip: true, paint: {} });
  assert.deepEqual([again.assets([soldier.id])[0].look, again.assets([soldier.id])[0].key], [null, soldier.key]);
});

test('copies a turn or an image to the rest of the folder, and takes it back', async (t) => {
  const { library, root } = await setup(t, ['Mesh/a.obj', 'Mesh/b.obj', 'Mesh/c.obj', 'Mesh/deeper/d.obj', 'Other/e.obj', 'camo.png', 'gear.png']);
  await library.addRoot(root);
  const id = (name: string) => library.assets(library.query({ ...ALL, text: name }).ids).find((a) => a.name === name)!.id;
  const look = (name: string) => library.get(id(name))!.look;
  const [camo, gear] = [join(root, 'camo.png'), join(root, 'gear.png')];
  library.setLook(id('a.obj'), { turn: 1, flip: false, paint: { '*': camo, 7: gear } });
  library.setLook(id('b.obj'), { turn: 0, flip: false, paint: { 2: gear } });

  assert.deepEqual(library.spreadLook(id('a.obj'), 'turn'), { folder: 'Mesh', others: 2, changed: 2 });
  assert.deepEqual(look('b.obj'), { turn: 1, flip: false, paint: { 2: gear } });
  assert.deepEqual(look('c.obj'), { turn: 1, flip: false, paint: {} });
  assert.deepEqual([look('d.obj'), look('e.obj')], [null, null]);

  assert.equal(library.spreadLook(id('a.obj'), 'paint').changed, 2);
  assert.deepEqual(look('b.obj')!.paint, { 2: gear, '*': camo });
  assert.deepEqual(look('c.obj')!.paint, { '*': camo });
  assert.equal(library.spreadLook(id('a.obj'), 'paint').changed, 0);

  library.setLook(id('c.obj'), { turn: 0, flip: false, paint: {} });
  library.spreadLook(id('a.obj'), 'turn');
  library.undoSpread();
  assert.equal(look('c.obj'), null);
  assert.deepEqual(look('b.obj'), { turn: 1, flip: false, paint: { 2: gear, '*': camo } });
});
