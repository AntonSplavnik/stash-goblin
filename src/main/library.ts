import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { type Dirent, type FSWatcher, watch } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { extOf, KIND_BY_EXT, PICTURE_ONLY, TEXTURE_EXTS } from '../shared/formats.ts';
import {
  type Asset, type Category, type Folder, isPlain, type Kind, type Look, type LookPart, PLAIN_LOOK, type Query, type QueryResult, type Root,
  type Sort, type SpreadResult,
} from '../shared/types.ts';
import { sniffModel } from './sniff.ts';

/** Raise this to redraw every thumbnail after changing how they look. */
const THUMB_VERSION = 4;
const SCAN_PARALLEL = 24;
const WATCH_DELAY_MS = 800;

const SKIP_NAMES = new Set(['node_modules', '$RECYCLE.BIN', 'System Volume Information', '__MACOSX', 'DerivedDataCache']);
/** Caches that game engines generate. They're full of files that only look like assets. */
const SKIP_IN_UNITY = new Set(['Library', 'Temp', 'Logs', 'obj', 'Build', 'Builds']);
const SKIP_IN_UNREAL = new Set(['Intermediate', 'Saved', 'Binaries']);

interface Row extends Asset {
  /** Lower-case path from the library folder down, which is what search looks at. */
  hay: string;
  lowerName: string;
}

const under = (path: string, dir: string) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

const ORDER: Record<Sort, (a: Row, b: Row) => number> = {
  folder: (a, b) => (a.hay < b.hay ? -1 : a.hay > b.hay ? 1 : a.id - b.id),
  name: (a, b) => (a.lowerName < b.lowerName ? -1 : a.lowerName > b.lowerName ? 1 : a.id - b.id),
  newest: (a, b) => b.mtime - a.mtime || a.id - b.id,
  largest: (a, b) => b.size - a.size || a.id - b.id,
};

/**
 * The index of every asset. SQLite keeps it between launches, and an in-memory
 * copy answers queries. It never writes to the folders it indexes.
 *
 * Events: `changed` when the contents change, `removed` with the thumbnail keys
 * that are no longer needed.
 */
export class Library extends EventEmitter {
  private db: DatabaseSync;
  private rows = new Map<number, Row>();
  private byPath = new Map<string, Row>();
  private rootPaths: string[] = [];
  private offline = new Set<string>();
  private scanning = new Map<string, Promise<void>>();
  private watchers = new Map<string, FSWatcher>();
  private skipped = new Set<string>();
  private nextId = 1;
  private looks = new Map<string, Look>();
  private beforeSpread: [id: number, look: Look | null][] = [];

  private sorted = new Map<Sort, Row[]>();
  private folders: Map<string, { count: number; children: Set<string> }> | null = null;
  private textures: Map<string, Row[]> | null = null;

  /** True if this version draws thumbnails differently, so the saved ones should be thrown away. */
  readonly thumbsOutdated: boolean;

  constructor(file: string) {
    super();
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS roots (path TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS assets (
        id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, mtime REAL NOT NULL,
        mesh INTEGER NOT NULL, anim INTEGER NOT NULL, thumb INTEGER NOT NULL, info TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS looks (path TEXT PRIMARY KEY, look TEXT NOT NULL);
    `);
    this.thumbsOutdated = this.db.prepare('PRAGMA user_version').get()?.user_version !== THUMB_VERSION;
    if (this.thumbsOutdated) this.db.exec(`UPDATE assets SET thumb = 0, info = ''; PRAGMA user_version = ${THUMB_VERSION}`);
    this.rootPaths = this.db.prepare('SELECT path FROM roots ORDER BY rowid').all().map((r) => r.path as string);
    for (const r of this.db.prepare('SELECT * FROM looks').all()) this.looks.set(r.path as string, JSON.parse(r.look as string));
    for (const r of this.db.prepare('SELECT * FROM assets').all()) {
      const row = this.makeRow(r.id as number, r.path as string, r.size as number, r.mtime as number, !!r.mesh, !!r.anim);
      if (!row) continue;
      row.thumb = r.thumb as Row['thumb'];
      row.info = r.info as string;
      this.rows.set(row.id, row);
      this.byPath.set(row.path, row);
      this.nextId = Math.max(this.nextId, row.id + 1);
    }
  }

  close(): void {
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
    this.db.close();
  }

  // ---- library folders

  roots(): Root[] {
    return this.rootPaths.map((path) => ({
      ...this.folder(path),
      offline: this.offline.has(path),
      scanning: this.scanning.has(path),
    }));
  }

  async addRoot(path: string): Promise<void> {
    if (!this.rootPaths.includes(path)) {
      this.db.prepare('INSERT INTO roots (path) VALUES (?)').run(path);
      this.rootPaths.push(path);
    }
    await this.scan(path);
  }

  removeRoot(path: string): void {
    if (!this.rootPaths.includes(path)) return;
    this.db.prepare('DELETE FROM roots WHERE path = ?').run(path);
    this.rootPaths = this.rootPaths.filter((r) => r !== path);
    this.watchers.get(path)?.close();
    this.watchers.delete(path);
    this.offline.delete(path);
    this.drop([...this.rows.values()].filter((r) => under(r.path, path) && !this.owns(r.path)));
    this.touch();
  }

  async scanAll(): Promise<void> {
    for (const root of [...this.rootPaths]) await this.scan(root);
  }

  /** Whether a path lies inside one of the library folders. */
  owns(path: string): boolean {
    return this.rootPaths.some((r) => under(path, r));
  }

  // ---- reading

  get(id: number): Asset | undefined {
    return this.rows.get(id);
  }

  assets(ids: number[]): Asset[] {
    return ids.flatMap((id) => {
      const row = this.rows.get(id);
      if (!row) return [];
      const { hay: _hay, lowerName: _lowerName, ...asset } = row;
      return [asset];
    });
  }

  query(q: Query): QueryResult {
    const words = q.text.toLowerCase().split(/\s+/).filter(Boolean);
    const exts = new Set(q.exts);
    const extCounts = new Map<string, number>();
    const counts: Record<Category, number> = { all: 0, model: 0, animation: 0, texture: 0, audio: 0 };
    const ids: number[] = [];
    for (const row of this.inOrder(q.sort)) {
      if (q.folder && !under(row.path, q.folder)) continue;
      if (!words.every((w) => row.hay.includes(w))) continue;
      counts.all++;
      if (row.kind !== 'model') counts[row.kind]++;
      else {
        if (row.mesh) counts.model++;
        if (row.anim) counts.animation++;
      }
      if (!inCategory(row, q.category)) continue;
      extCounts.set(row.ext, (extCounts.get(row.ext) ?? 0) + 1);
      if (!exts.size || exts.has(row.ext)) ids.push(row.id);
    }
    return { ids, counts, exts: [...extCounts].sort((a, b) => b[1] - a[1]) };
  }

  children(path: string): Folder[] {
    const node = this.tree().get(path);
    if (!node) return [];
    return [...node.children]
      .map((child) => this.folder(child))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  /**
   * Finds the image a model asks for when it isn't where the model says. Packs often
   * ship with paths from the artist's own machine. The closest file with the same name wins.
   */
  findTexture(wanted: string): string | null {
    const name = wanted.split(/[\\/]/).pop()!.toLowerCase();
    const root = this.rootPaths.find((r) => under(wanted, r));
    if (!root || !TEXTURE_EXTS.has(extOf(name))) return null;
    if (!this.textures) {
      this.textures = new Map();
      for (const row of this.rows.values()) {
        if (row.kind !== 'texture') continue;
        for (const key of [row.lowerName, stem(row.lowerName)]) {
          const list = this.textures.get(key);
          if (list) list.push(row);
          else this.textures.set(key, [row]);
        }
      }
    }
    const candidates = this.textures.get(name) ?? this.textures.get(stem(name)) ?? [];
    let best: Row | null = null;
    let bestScore = -1;
    for (const row of candidates) {
      if (!under(row.path, root)) continue;
      const score = sharedFolders(row.path, wanted);
      if (score > bestScore) [best, bestScore] = [row, score];
    }
    return best?.path ?? null;
  }

  /** Images to try on a model. Those from the same pack come first. */
  nearbyTextures(id: number, text: string, limit: number): Asset[] {
    const model = this.rows.get(id);
    if (!model) return [];
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const found: { row: Row; score: number }[] = [];
    for (const row of this.inOrder('folder')) {
      if (row.kind === 'texture' && words.every((w) => row.hay.includes(w))) found.push({ row, score: sharedFolders(row.path, model.path) });
    }
    found.sort((a, b) => b.score - a.score);
    return this.assets(found.slice(0, limit).map(({ row }) => row.id));
  }

  // ---- looks

  /** Remembers how to show a model. It survives the file changing, and the folder being removed and added again. */
  setLook(id: number, wanted: Look): void {
    const row = this.rows.get(id);
    if (row) this.writeLooks([[row, this.checkLook(wanted)]]);
  }

  /** Gives every other model in the same folder the same turn, or the same image. */
  spreadLook(id: number, part: LookPart): SpreadResult {
    const source = this.rows.get(id);
    if (!source) return { folder: '', others: 0, changed: 0 };
    const folder = dirname(source.path);
    const from = source.look ?? PLAIN_LOOK;
    const others = [...this.rows.values()].filter(
      (r) => r !== source && dirname(r.path) === folder && r.kind === 'model' && !PICTURE_ONLY.has(r.ext) && (part === 'turn' || r.mesh),
    );
    const before = others.map((r): [Row, Look | null] => [r, r.look]);
    const changed = this.writeLooks(
      others.map((r) => {
        const look = r.look ?? PLAIN_LOOK;
        return [r, this.checkLook(part === 'turn' ? { ...look, turn: from.turn } : { ...look, flip: from.flip, paint: samePaint(from, look) })];
      }),
    );
    this.beforeSpread = before.filter(([r]) => changed.has(r.id)).map(([r, look]) => [r.id, look]);
    return { folder: basename(folder), others: others.length, changed: changed.size };
  }

  /** Puts back how the models looked before the last spread. */
  undoSpread(): void {
    this.writeLooks(this.beforeSpread.flatMap(([id, look]) => (this.rows.has(id) ? [[this.rows.get(id)!, look]] : [])));
    this.beforeSpread = [];
  }

  /** Saves looks and marks those models for a new thumbnail. Returns the ids that really changed. */
  private writeLooks(looks: [Row, Look | null][]): Set<number> {
    const changed = looks.filter(([row, look]) => JSON.stringify(look) !== JSON.stringify(row.look));
    if (!changed.length) return new Set();
    const save = this.db.prepare('INSERT OR REPLACE INTO looks (path, look) VALUES (?, ?)');
    const forget = this.db.prepare('DELETE FROM looks WHERE path = ?');
    const oldKeys = changed.map(([row]) => row.key);
    this.transaction(() => {
      for (const [row, look] of changed) {
        if (look) {
          this.looks.set(row.path, look);
          save.run(row.path, JSON.stringify(look));
        } else {
          this.looks.delete(row.path);
          forget.run(row.path);
        }
        row.look = look;
        // A new key keeps the browser from showing its cached copy of the old picture.
        row.key = thumbKey(row.path, row.size, row.mtime, look);
        this.setThumb(row.id, row.key, 0, '');
      }
    });
    this.emit('removed', oldKeys);
    this.touch();
    return new Set(changed.map(([row]) => row.id));
  }

  /** Looks come from a page, so only keep what makes sense. Null means there's nothing to remember. */
  private checkLook(look: Look): Look | null {
    const paint: Look['paint'] = {};
    for (const [part, path] of Object.entries(look.paint ?? {})) {
      if (/^(\*|\d{1,5})$/.test(part) && typeof path === 'string' && this.byPath.get(path)?.kind === 'texture') paint[part] = path;
    }
    const clean: Look = { turn: Math.abs(Math.trunc(Number(look.turn) || 0)) % 4, flip: !!look.flip, paint };
    return isPlain(clean) ? null : clean;
  }

  // ---- thumbnails

  setThumb(id: number, key: string, thumb: Asset['thumb'], info: string): boolean {
    const row = this.rows.get(id);
    if (!row || row.key !== key) return false;
    row.thumb = thumb;
    row.info = info;
    this.db.prepare('UPDATE assets SET thumb = ?, info = ? WHERE id = ?').run(thumb, info, id);
    return true;
  }

  /** Call when a saved thumbnail turns out to be missing, so it gets drawn again. */
  thumbLost(key: string): void {
    for (const row of this.rows.values()) {
      if (row.key !== key) continue;
      this.setThumb(row.id, key, 0, '');
      this.touch();
      return;
    }
  }

  // ---- scanning

  scan(root: string): Promise<void> {
    const running = this.scanning.get(root);
    if (running) return running;
    const job = this.scanRoot(root).finally(() => {
      this.scanning.delete(root);
      this.touch();
    });
    this.scanning.set(root, job);
    this.emit('changed');
    return job;
  }

  private async scanRoot(root: string): Promise<void> {
    const stat = await lstat(root).catch(() => null);
    if (!stat?.isDirectory()) {
      // Keep what we know about a drive that's unplugged.
      this.offline.add(root);
      this.watchers.get(root)?.close();
      this.watchers.delete(root);
      return;
    }
    this.offline.delete(root);
    // Watch first, so a change made during the scan isn't lost.
    this.watch(root);
    await this.walk(root);
  }

  private async walk(top: string): Promise<void> {
    const seen = new Set<string>();
    const unreadable: string[] = [];
    const queue = [top];
    let active = 0;
    let lastTouch = Date.now();

    await new Promise<void>((done) => {
      const next = () => {
        while (active < SCAN_PARALLEL && queue.length) {
          const dir = queue.pop()!;
          active++;
          this.readFolder(dir, queue, seen)
            .catch(() => unreadable.push(dir))
            .finally(() => {
              active--;
              if (Date.now() - lastTouch > 700) {
                lastTouch = Date.now();
                this.touch();
              }
              next();
            });
        }
        if (!active && !queue.length) done();
      };
      next();
    });

    this.drop(
      [...this.rows.values()].filter(
        (r) => under(r.path, top) && !seen.has(r.path) && !unreadable.some((dir) => under(r.path, dir)),
      ),
    );
  }

  private async readFolder(dir: string, queue: string[], seen: Set<string>): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skipFolder(entry.name, entries)) this.skipped.add(path);
        else queue.push(path);
      } else if (entry.isFile() && !entry.name.startsWith('.') && KIND_BY_EXT.has(extOf(entry.name))) {
        files.push(path);
        seen.add(path);
      }
    }
    const fresh: Row[] = [];
    for (const path of files) {
      const row = await this.inspect(path);
      if (row) fresh.push(row);
    }
    this.save(fresh);
  }

  /** Reads one file. Returns null if the index already has this exact version of it. */
  private async inspect(path: string): Promise<Row | null> {
    const stat = await lstat(path).catch(() => null);
    if (!stat?.isFile()) return null;
    const old = this.byPath.get(path);
    if (old && old.size === stat.size && old.mtime === stat.mtimeMs) return null;
    const ext = extOf(path);
    const { mesh, anim } =
      KIND_BY_EXT.get(ext) === 'model' ? await sniffModel(path, ext, stat.size) : { mesh: false, anim: false };
    // Look again: another scan may have added the file while this one was reading it.
    const id = this.byPath.get(path)?.id ?? this.nextId++;
    return this.makeRow(id, path, stat.size, stat.mtimeMs, mesh, anim);
  }

  private makeRow(id: number, path: string, size: number, mtime: number, mesh: boolean, anim: boolean): Row | null {
    const name = basename(path);
    const ext = extOf(name);
    const kind: Kind | undefined = KIND_BY_EXT.get(ext);
    if (!kind) return null;
    const root = this.rootPaths.find((r) => under(path, r));
    const look = this.looks.get(path) ?? null;
    const key = thumbKey(path, size, mtime, look);
    return {
      id, path, name, ext, kind, size, mtime, mesh, anim, key, look,
      thumb: 0,
      info: '',
      hay: (root ? path.slice(dirname(root).length) : path).toLowerCase(),
      lowerName: name.toLowerCase(),
    };
  }

  private save(rows: Row[]): void {
    // A folder may have been removed from the library while its scan was running.
    const wanted = rows.filter((r) => this.owns(r.path));
    if (!wanted.length) return;
    const insert = this.db.prepare(
      `INSERT INTO assets (id, path, size, mtime, mesh, anim, thumb, info) VALUES (?, ?, ?, ?, ?, ?, 0, '')
       ON CONFLICT(path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime,
         mesh = excluded.mesh, anim = excluded.anim, thumb = 0, info = ''`,
    );
    const stale: string[] = [];
    this.transaction(() => {
      for (const r of wanted) {
        const old = this.byPath.get(r.path);
        if (old) {
          r.id = old.id;
          if (old.thumb) stale.push(old.key);
        }
        insert.run(r.id, r.path, r.size, r.mtime, +r.mesh, +r.anim);
        this.rows.set(r.id, r);
        this.byPath.set(r.path, r);
      }
    });
    if (stale.length) this.emit('removed', stale);
    this.forget();
  }

  private drop(rows: Row[]): void {
    if (!rows.length) return;
    const remove = this.db.prepare('DELETE FROM assets WHERE id = ?');
    this.transaction(() => {
      for (const r of rows) {
        remove.run(r.id);
        this.rows.delete(r.id);
        this.byPath.delete(r.path);
      }
    });
    this.emit('removed', rows.map((r) => r.key));
    this.forget();
  }

  private transaction(work: () => void): void {
    this.db.exec('BEGIN');
    try {
      work();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  // ---- watching for changes

  private watch(root: string): void {
    if (this.watchers.has(root)) return;
    const pending = new Set<string>();
    let timer: NodeJS.Timeout | undefined;
    const flush = async () => {
      const paths = [...pending];
      pending.clear();
      for (const path of paths) await this.refresh(path).catch(() => {});
      this.touch();
    };
    try {
      const watcher = watch(root, { recursive: true }, (_event, file) => {
        if (!file || this.isSkipped(root, file)) return;
        pending.add(join(root, file));
        clearTimeout(timer);
        timer = setTimeout(flush, WATCH_DELAY_MS);
      });
      watcher.on('error', () => {
        watcher.close();
        this.watchers.delete(root);
      });
      this.watchers.set(root, watcher);
    } catch {
      // Some network drives can't be watched. Rescanning still works there.
    }
  }

  private isSkipped(root: string, file: string): boolean {
    let path = root;
    for (const part of file.split(sep)) {
      path = join(path, part);
      if (part.startsWith('.') || SKIP_NAMES.has(part) || this.skipped.has(path)) return true;
    }
    return false;
  }

  private async refresh(path: string): Promise<void> {
    const stat = await lstat(path).catch(() => null);
    if (!stat) {
      // If the whole library folder is gone, its drive was probably unplugged.
      const root = this.rootPaths.find((r) => under(path, r));
      if (root && !(await lstat(root).catch(() => null))) this.offline.add(root);
      else this.drop([...this.rows.values()].filter((r) => under(r.path, path)));
    } else if (stat.isDirectory()) {
      await this.walk(path);
    } else if (KIND_BY_EXT.has(extOf(path))) {
      const row = await this.inspect(path);
      if (row) this.save([row]);
    }
  }

  // ---- caches derived from the rows

  private forget(): void {
    this.sorted.clear();
    this.folders = null;
    this.textures = null;
  }

  private touch(): void {
    this.emit('changed');
  }

  private inOrder(sort: Sort): Row[] {
    let list = this.sorted.get(sort);
    if (!list) this.sorted.set(sort, (list = [...this.rows.values()].sort(ORDER[sort])));
    return list;
  }

  private tree() {
    if (this.folders) return this.folders;
    const tree = new Map<string, { count: number; children: Set<string> }>();
    const tops = new Set(this.rootPaths);
    for (const row of this.rows.values()) {
      let child = '';
      // Climb to the outermost library folder, since one may sit inside another.
      for (let dir = dirname(row.path); this.owns(dir); dir = dirname(dir)) {
        let node = tree.get(dir);
        if (!node) tree.set(dir, (node = { count: 0, children: new Set() }));
        node.count++;
        if (child) node.children.add(child);
        child = dir;
        if (tops.has(dir) && !this.owns(dirname(dir))) break;
      }
    }
    return (this.folders = tree);
  }

  private folder(path: string): Folder {
    const node = this.tree().get(path);
    return { path, name: basename(path), count: node?.count ?? 0, hasChildren: !!node?.children.size };
  }
}

/**
 * Copies the image for the whole model. Images on single parts stay where they are, since part 7
 * is something else on every model. With no images at all, it clears the others too.
 */
function samePaint(from: Look, to: Look): Look['paint'] {
  const whole = from.paint['*'];
  if (whole) return { ...to.paint, '*': whole };
  return Object.keys(from.paint).length ? to.paint : {};
}

function thumbKey(path: string, size: number, mtime: number, look: Look | null): string {
  const parts = [path, size, mtime, THUMB_VERSION, ...(look ? [JSON.stringify(look)] : [])];
  return createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 24);
}

function inCategory(row: Row, category: Category): boolean {
  if (category === 'all') return true;
  if (category === 'animation') return row.anim;
  return row.kind === category && (row.kind !== 'model' || row.mesh);
}

function skipFolder(name: string, siblings: Dirent[]): boolean {
  if (name.startsWith('.') || SKIP_NAMES.has(name) || name.endsWith('.app')) return true;
  if (SKIP_IN_UNITY.has(name)) return siblings.some((s) => s.name === 'ProjectSettings');
  if (SKIP_IN_UNREAL.has(name)) return siblings.some((s) => s.name.endsWith('.uproject') || s.name.endsWith('.uplugin'));
  return false;
}

function stem(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function sharedFolders(a: string, b: string): number {
  const x = a.split('/');
  const y = b.split('/');
  let n = 0;
  while (n < x.length && n < y.length && x[n].toLowerCase() === y[n].toLowerCase()) n++;
  return n;
}
