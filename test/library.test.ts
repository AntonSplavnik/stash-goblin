import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Library } from '../src/main/library.ts';
import type { Query } from '../src/shared/types.ts';

const ALL: Query = { text: '', category: 'all', exts: [], folder: '', sort: 'folder', reversed: false };

async function setup(t: TestContext, files: string[], where = 'pack') {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'goblin-')));
  const root = join(base, where);
  await mkdir(root, { recursive: true });
  for (const f of files) await put(root, f);
  // Folders under base/Volumes count as being on a drive that can be unplugged.
  const library = new Library(join(base, 'library.db'), { volumes: join(base, 'Volumes') });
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
  assert.deepEqual(counts, { all: 2, model: 1, animation: 0, texture: 0, audio: 1, video: 0 });
});

test('sorts by folder, name and size, and the other way round', async (t) => {
  const { library, root, names } = await setup(t, []);
  await put(root, 'a/zebra.png', 'xxx');
  await put(root, 'a/mango.png', 'x');
  await put(root, 'b/apple.png', 'xx');
  await library.addRoot(root);
  const orders = {
    folder: ['a/mango.png', 'a/zebra.png', 'b/apple.png'],
    name: ['b/apple.png', 'a/mango.png', 'a/zebra.png'],
    largest: ['a/zebra.png', 'b/apple.png', 'a/mango.png'],
  } as const;
  for (const sort of ['folder', 'name', 'largest'] as const) {
    assert.deepEqual(names({ sort }), orders[sort]);
    assert.deepEqual(names({ sort, reversed: true }), orders[sort].toReversed());
    // Reversing must not turn round the order that's kept for the next time.
    assert.deepEqual(names({ sort }), orders[sort]);
  }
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

test('keeps the index of a folder whose drive is unplugged, and notices it coming back', async (t) => {
  const { base, library, root, names } = await setup(t, ['a.png'], 'Volumes/Drive/pack');
  await library.addRoot(root);
  const drive = join(base, 'Volumes/Drive');
  await rename(drive, `${drive}-away`);
  await library.scanAll();
  assert.deepEqual([library.roots()[0].offline, library.roots()[0].missing], [true, false]);
  assert.deepEqual(names(), ['a.png']);
  assert.equal(library.reachable(join(root, 'a.png')), false);
  await rename(`${drive}-away`, drive);
  await library.check();
  assert.deepEqual([library.roots()[0].offline, library.reachable(join(root, 'a.png'))], [false, true]);
});

test('follows a library folder that was renamed, with its looks and thumbnails', async (t) => {
  const { base, library, root } = await setup(t, ['soldier.obj', 'skins/camo.png']);
  await library.addRoot(root);
  const soldier = library.assets(library.query({ ...ALL, category: 'model' }).ids)[0];
  library.setLook(soldier.id, { turn: 1, flip: false, paint: { '*': join(root, 'skins/camo.png') } });
  const before = library.get(soldier.id)!;
  library.setThumb(soldier.id, before.key, 1, '');
  const moved: [string, string][] = [];
  const relocated: string[][] = [];
  library.close();

  // While the app is closed, so only the next scan can notice.
  const again = new Library(join(base, 'library.db'));
  t.after(() => again.close());
  again.on('moved', (keys) => moved.push(...keys));
  again.on('relocated', (from, to) => relocated.push([from, to]));
  const renamed = join(base, 'Pack Renamed');
  await rename(root, renamed);
  await again.scanAll();
  assert.deepEqual(again.roots().map((r) => [r.path, r.missing, r.offline]), [[renamed, false, false]]);
  assert.deepEqual(relocated, [[root, renamed]]);
  const after = again.get(soldier.id)!;
  assert.deepEqual([after.path, after.thumb], [join(renamed, 'soldier.obj'), 1]);
  assert.deepEqual(after.look, { turn: 1, flip: false, paint: { '*': join(renamed, 'skins/camo.png') } });
  assert.deepEqual(moved, [[before.key, after.key]]);
  assert.equal(again.query({ ...ALL, text: 'renamed camo' }).ids.length, 1);
});

test('follows a library folder moved elsewhere while the app watches', async (t) => {
  const { base, library, root } = await setup(t, ['a.png', 'deep/b.png']);
  await library.addRoot(root);
  await mkdir(join(base, 'elsewhere'));
  await new Promise((r) => setTimeout(r, 300));
  const moved = join(base, 'elsewhere/pack');
  await rename(root, moved);
  await until(() => library.roots()[0].path === moved && !library.roots()[0].scanning);
  assert.deepEqual(library.assets(library.query(ALL).ids).map((a) => a.path), [join(moved, 'a.png'), join(moved, 'deep/b.png')]);
});

test('finds a renamed copy next to where the folder was', async (t) => {
  const { base, library, root } = await setup(t, ['a.png', 'b.png', 'c/d.png']);
  await library.addRoot(root);
  // A copy has a new id on disk, so only its contents can tell.
  await cp(root, join(base, 'pack v2'), { recursive: true });
  await mkdir(join(base, 'unrelated'));
  await put(join(base, 'unrelated'), 'a.png');
  await rm(root, { recursive: true });
  await library.scanAll();
  assert.equal(library.roots()[0].path, join(base, 'pack v2'));
});

test('hides the files of a folder that is gone, and can be pointed at its new place', async (t) => {
  const { base, library, root, names } = await setup(t, ['a.png', 'b.obj']);
  await library.addRoot(root);
  const b = library.assets(library.query({ ...ALL, category: 'model' }).ids)[0];
  library.setLook(b.id, { turn: 2, flip: false, paint: {} });
  await cp(root, join(base, 'far/away/pack'), { recursive: true });
  await rm(root, { recursive: true });
  await library.scanAll();
  assert.deepEqual([library.roots()[0].missing, library.roots()[0].offline], [true, false]);
  assert.deepEqual(names(), []);
  assert.equal(library.reachable(join(root, 'a.png')), false);

  const found = join(base, 'far/away/pack');
  await library.relocate(root, found);
  assert.deepEqual(library.roots().map((r) => [r.path, r.missing]), [[found, false]]);
  assert.equal(library.query(ALL).ids.length, 2);
  assert.deepEqual(library.get(b.id)?.look, { turn: 2, flip: false, paint: {} });
});

test('a missing folder that comes back is shown again', async (t) => {
  const { base, library, root, names } = await setup(t, ['a.png']);
  await library.addRoot(root);
  await rename(root, join(base, 'hidden-away'));
  await rm(join(base, 'hidden-away'), { recursive: true });
  await library.scanAll();
  assert.equal(library.roots()[0].missing, true);
  await put(root, 'a.png');
  await library.check();
  assert.equal(library.roots()[0].missing, false);
  assert.deepEqual(names(), ['a.png']);
});

test('a folder moved into another library folder is covered by that one', async (t) => {
  const { base, library, root } = await setup(t, ['a.obj', 'camo.png']);
  const big = join(base, 'big');
  await put(big, 'z.png');
  await library.addRoot(root);
  await library.addRoot(big);
  const a = library.assets(library.query({ ...ALL, category: 'model' }).ids)[0];
  library.setLook(a.id, { turn: 1, flip: false, paint: { '*': join(root, 'camo.png') } });
  await rename(root, join(big, 'pack'));
  await library.scanAll();
  await until(() => library.query(ALL).ids.length === 3);
  assert.deepEqual(library.roots().map((r) => r.path), [big]);
  const moved = library.assets(library.query({ ...ALL, category: 'model' }).ids)[0];
  assert.deepEqual(moved.look, { turn: 1, flip: false, paint: { '*': join(big, 'pack/camo.png') } });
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

test('turns a whole folder a quarter turn further, copies an image to it, and takes it back', async (t) => {
  const { library, root } = await setup(t, ['Mesh/a.obj', 'Mesh/b.obj', 'Mesh/c.obj', 'Mesh/deeper/d.obj', 'Other/e.obj', 'camo.png', 'gear.png']);
  await library.addRoot(root);
  const id = (name: string) => library.assets(library.query({ ...ALL, text: name }).ids).find((a) => a.name === name)!.id;
  const look = (name: string) => library.get(id(name))!.look;
  const [camo, gear] = [join(root, 'camo.png'), join(root, 'gear.png')];
  library.setLook(id('a.obj'), { turn: 1, flip: false, paint: { '*': camo, 7: gear } });
  library.setLook(id('b.obj'), { turn: 3, flip: false, paint: { 2: gear } });

  // Every model in the folder turns, the one it was asked from too, and each keeps its own turn plus one.
  assert.deepEqual(library.turnFolder(id('a.obj')), { folder: 'Mesh', others: 2, changed: 3 });
  assert.deepEqual(look('a.obj'), { turn: 2, flip: false, paint: { '*': camo, 7: gear } });
  assert.deepEqual(look('b.obj'), { turn: 0, flip: false, paint: { 2: gear } });
  assert.deepEqual(look('c.obj'), { turn: 1, flip: false, paint: {} });
  assert.deepEqual([look('d.obj'), look('e.obj')], [null, null]);
  library.undoSpread();
  assert.deepEqual([look('a.obj')!.turn, look('b.obj')!.turn, look('c.obj')], [1, 3, null]);
  // Four clicks go all the way round.
  for (let i = 0; i < 4; i++) library.turnFolder(id('c.obj'));
  assert.deepEqual([look('a.obj')!.turn, look('b.obj')!.turn, look('c.obj')], [1, 3, null]);

  assert.equal(library.spreadPaint(id('a.obj')).changed, 2);
  assert.deepEqual(look('b.obj')!.paint, { 2: gear, '*': camo });
  assert.deepEqual(look('c.obj')!.paint, { '*': camo });
  assert.equal(library.spreadPaint(id('a.obj')).changed, 0);

  library.setLook(id('c.obj'), { turn: 0, flip: false, paint: {} });
  library.turnFolder(id('a.obj'));
  library.undoSpread();
  assert.equal(look('c.obj'), null);
  assert.deepEqual(look('b.obj'), { turn: 3, flip: false, paint: { 2: gear, '*': camo } });
});
