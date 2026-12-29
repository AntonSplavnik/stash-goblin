import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { type Dirent, type FSWatcher, type BigIntStats, watch } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { extOf, KIND_BY_EXT, PICTURE_ONLY, TEXTURE_EXTS } from '../shared/formats.ts';
import {
  type Asset, type Category, type Folder, isPlain, type Kind, type Look, PLAIN_LOOK, type Query, type QueryResult, type Root,
  type Sort, type SpreadResult, THUMB_READY,
} from '../shared/types.ts';
import { sniffModel } from './sniff.ts';

/** Raise this to redraw every thumbnail after changing how they look. */
const THUMB_VERSION = 7;
const SCAN_PARALLEL = 24;
const WATCH_DELAY_MS = 800;
/** How many of a lost folder's files to look for when deciding whether another folder is the same one. */
const SAMPLE = 12;
const IN_TRASH = /\/\.Trash(es)?(\/|$)/;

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
 * that are no longer needed, `moved` with [old, new] thumbnail keys of files whose
 * folder moved, and `relocated` with the old and new path of a library folder.
 */
export class Library extends EventEmitter {
  private db: DatabaseSync;
  private rows = new Map<number, Row>();
  private byPath = new Map<string, Row>();
  private rootPaths: string[] = [];
  /** Folders on a drive that isn't connected. Their files stay listed. */
  private offline = new Set<string>();
  /** Folders that were moved, renamed or deleted, and couldn't be found again. Their files are hidden. */
  private missing = new Set<string>();
  /** Which folder on disk each library folder is, so it can be found after a move. */
  private identity = new Map<string, { dev: string; ino: string }>();
  private checking: Promise<void> | null = null;
  private volumes: string;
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

  /** `volumes` is where drives are mounted. Tests change it to pretend to unplug one. */
  constructor(file: string, { volumes = '/Volumes' } = {}) {
    super();
    this.volumes = volumes;
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS roots (path TEXT PRIMARY KEY, dev TEXT, ino TEXT);
      CREATE TABLE IF NOT EXISTS assets (
        id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, mtime REAL NOT NULL,
        mesh INTEGER NOT NULL, anim INTEGER NOT NULL, thumb INTEGER NOT NULL, info TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS looks (path TEXT PRIMARY KEY, look TEXT NOT NULL);
    `);
    this.thumbsOutdated = this.db.prepare('PRAGMA user_version').get()?.user_version !== THUMB_VERSION;
    if (this.thumbsOutdated) this.db.exec(`UPDATE assets SET thumb = 0, info = ''; PRAGMA user_version = ${THUMB_VERSION}`);
    if (!this.db.prepare('PRAGMA table_info(roots)').all().some((c) => c.name === 'dev')) {
      this.db.exec('ALTER TABLE roots ADD COLUMN dev TEXT; ALTER TABLE roots ADD COLUMN ino TEXT');
    }
    for (const r of this.db.prepare('SELECT path, dev, ino FROM roots ORDER BY rowid').all()) {
      this.rootPaths.push(r.path as string);
      if (r.dev && r.ino) this.identity.set(r.path as string, { dev: r.dev as string, ino: r.ino as string });
    }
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
      missing: this.missing.has(path),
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
    this.missing.delete(path);
    this.identity.delete(path);
    this.drop([...this.rows.values()].filter((r) => under(r.path, path) && !this.owns(r.path)));
    this.touch();
  }

  /**
   * Points a library folder at its new place. Everything known about its files moves along:
   * their looks, and their thumbnails, so nothing has to be drawn again.
   */
  async relocate(from: string, to: string): Promise<void> {
    if (!this.rootPaths.includes(from) || from === to) return;
    this.beforeSpread = [];
    const owner = this.rootPaths.find((r) => r !== from && under(to, r));
    if (owner) {
      // It went into another library folder, which covers its files from now on.
      this.moveLooks(from, to);
      this.removeRoot(from);
      this.emit('relocated', from, to);
      await this.refresh(to);
      this.writeLooks([...this.rows.values()].filter((r) => under(r.path, to)).map((r) => [r, this.looks.get(r.path) ?? null]));
      return;
    }
    const moved = (path: string) => (under(path, from) ? to + path.slice(from.length) : path);
    // Library folders inside this one went with it.
    const roots = this.rootPaths.filter((r) => under(r, from));
    const rows = [...this.rows.values()].filter((r) => under(r.path, from));
    this.transaction(() => {
      const setRoot = this.db.prepare('UPDATE roots SET path = ? WHERE path = ?');
      for (const r of roots) setRoot.run(moved(r), r);
      const setPath = this.db.prepare('UPDATE assets SET path = ? WHERE id = ?');
      for (const r of rows) setPath.run(moved(r.path), r.id);
    });
    for (const r of roots) {
      this.unwatch(r);
      this.offline.delete(r);
      this.missing.delete(r);
      const id = this.identity.get(r);
      this.identity.delete(r);
      if (id) this.identity.set(moved(r), id);
    }
    this.rootPaths = this.rootPaths.map(moved);
    this.skipped = new Set([...this.skipped].map(moved));
    for (const r of rows) this.byPath.delete(r.path);
    // Looks first, since the new rows and their thumbnail keys are made from them.
    this.moveLooks(from, to);
    const keys = this.rebuild(rows.map((r) => [r, moved(r.path)]));
    this.forget();
    this.emit('moved', keys);
    this.emit('relocated', from, to);
    this.touch();
    await this.scan(to);
  }

  /**
   * Notices library folders that went away or came back while nothing was watching them,
   * such as a drive being plugged in. Cheap enough to run every few seconds.
   */
  check(): Promise<void> {
    this.checking ??= (async () => {
      for (const root of [...this.rootPaths]) {
        if (this.scanning.has(root)) continue;
        const there = !!(await lstat(root).catch(() => null))?.isDirectory();
        const away = this.offline.has(root) || this.missing.has(root);
        // A drive that's back may not have the folder where it was any more.
        const driveBack = !there && this.offline.has(root) && (await this.driveIsThere(root));
        if (there === away || driveBack) await this.scan(root);
      }
    })().finally(() => (this.checking = null));
    return this.checking;
  }

  /** False while a file's library folder is unplugged or missing. */
  reachable(path: string): boolean {
    for (const away of [this.offline, this.missing]) {
      for (const root of away) if (under(path, root)) return false;
    }
    return true;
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
    const counts: Record<Category, number> = { all: 0, model: 0, animation: 0, texture: 0, audio: 0, video: 0 };
    const ids: number[] = [];
    const hidden = [...this.missing];
    const rows = this.inOrder(q.sort);
    for (const row of q.reversed ? rows.toReversed() : rows) {
      if (q.folder && !under(row.path, q.folder)) continue;
      if (hidden.length && hidden.some((m) => under(row.path, m))) continue;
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

  /** Turns every model in this one's folder, itself included, a quarter turn further, as Stand upright does for one. */
  turnFolder(id: number): SpreadResult {
    const source = this.rows.get(id);
    if (!source) return { folder: '', others: 0, changed: 0 };
    return this.spread(source, this.folderModels(source, false), (look) => ({ ...look, turn: look.turn + 1 }));
  }

  /** Gives every other model in the same folder the image this one has on the whole model. */
  spreadPaint(id: number): SpreadResult {
    const source = this.rows.get(id);
    if (!source) return { folder: '', others: 0, changed: 0 };
    const from = source.look ?? PLAIN_LOOK;
    const others = this.folderModels(source, true).filter((r) => r !== source);
    return this.spread(source, others, (look) => ({ ...look, flip: from.flip, paint: samePaint(from, look) }));
  }

  /** The models in the same folder as this one, itself included. Images only go on models with a mesh. */
  private folderModels(source: Row, withMesh: boolean): Row[] {
    const folder = dirname(source.path);
    return [...this.rows.values()].filter(
      (r) => dirname(r.path) === folder && r.kind === 'model' && !PICTURE_ONLY.has(r.ext) && (!withMesh || r.mesh),
    );
  }

  /** Changes the look of these models, and remembers how they were so the change can be undone. */
  private spread(source: Row, rows: Row[], change: (look: Look) => Look): SpreadResult {
    const before = rows.map((r): [Row, Look | null] => [r, r.look]);
    const changed = this.writeLooks(rows.map((r) => [r, this.checkLook(change(r.look ?? PLAIN_LOOK))]));
    this.beforeSpread = before.filter(([r]) => changed.has(r.id)).map(([r, look]) => [r.id, look]);
    return { folder: basename(dirname(source.path)), others: rows.filter((r) => r !== source).length, changed: changed.size };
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
    // It may have moved somewhere else since this scan was asked for.
    if (!this.rootPaths.includes(root)) return;
    const stat = await lstat(root, { bigint: true }).catch(() => null);
    if (!stat?.isDirectory()) return this.lost(root);
    this.offline.delete(root);
    this.missing.delete(root);
    this.remember(root, stat);
    // Watch first, so a change made during the scan isn't lost.
    this.watch(root);
    await this.walk(root);
  }

  /** A library folder isn't where it was. Its drive may be unplugged, or it was moved, renamed or deleted. */
  private async lost(root: string): Promise<void> {
    this.unwatch(root);
    if (!(await this.driveIsThere(root))) {
      // Keep what we know about a drive that's unplugged.
      this.missing.delete(root);
      this.offline.add(root);
      return;
    }
    const found = await this.search(root);
    if (found && this.rootPaths.includes(root)) return this.relocate(root, found);
    this.offline.delete(root);
    this.missing.add(root);
  }

  /** Where a lost library folder went, if it was moved or renamed rather than deleted. */
  private async search(root: string): Promise<string | null> {
    const files = [...this.rows.values()].filter((r) => under(r.path, root));
    const every = Math.max(1, Math.floor(files.length / SAMPLE));
    const known = files.filter((_, i) => i % every === 0).slice(0, SAMPLE).map((r) => r.path.slice(root.length));
    /** How many of the files it had are in this folder, at the same place. */
    const score = async (dir: string) => {
      let hits = 0;
      for (const rest of known) if ((await lstat(dir + rest).catch(() => null))?.isFile()) hits++;
      return hits;
    };
    const enough = (hits: number) => hits * 2 >= known.length;

    // On the same disk, macOS can find a folder by its id wherever it went. The id may belong to
    // something else on a drive that was plugged in again, so the files have to agree too.
    const id = this.identity.get(root);
    const there = id && (await pathOfFolder(id.dev, id.ino));
    if (there && there !== root && !IN_TRASH.test(there) && enough(await score(there))) return there;

    // A renamed folder sits next to where it was.
    if (!known.length) return null;
    const parent = dirname(root);
    const entries = await readdir(parent, { withFileTypes: true }).catch(() => []);
    let best: string | null = null;
    let bestHits = 0;
    for (const entry of entries) {
      const dir = join(parent, entry.name);
      if (!entry.isDirectory() || entry.name.startsWith('.') || this.rootPaths.includes(dir)) continue;
      const hits = await score(dir);
      if (hits > bestHits) [best, bestHits] = [dir, hits];
    }
    return best && enough(bestHits) ? best : null;
  }

  /** Paths under /Volumes are on a drive that can be unplugged. Everything else is on the Mac itself. */
  private async driveIsThere(path: string): Promise<boolean> {
    const prefix = this.volumes + sep;
    if (!path.startsWith(prefix)) return true;
    const drive = join(this.volumes, path.slice(prefix.length).split(sep)[0]);
    return !!(await lstat(drive).catch(() => null));
  }

  private remember(root: string, stat: BigIntStats): void {
    const id = { dev: String(stat.dev), ino: String(stat.ino) };
    const old = this.identity.get(root);
    if (old?.dev === id.dev && old.ino === id.ino) return;
    this.identity.set(root, id);
    this.db.prepare('UPDATE roots SET dev = ?, ino = ? WHERE path = ?').run(id.dev, id.ino, root);
  }

  /** Makes new rows for files at new paths, keeping their ids and thumbnails. Returns [old, new] thumbnail keys. */
  private rebuild(moves: [Row, string][]): [string, string][] {
    const keys: [string, string][] = [];
    for (const [old, path] of moves) {
      const row = this.makeRow(old.id, path, old.size, old.mtime, old.mesh, old.anim);
      if (!row) continue;
      row.thumb = old.thumb;
      row.info = old.info;
      this.rows.set(row.id, row);
      this.byPath.set(row.path, row);
      if (old.thumb === THUMB_READY && old.key !== row.key) keys.push([old.key, row.key]);
    }
    return keys;
  }

  /** Looks are kept by path, and so are the images they put on models. */
  private moveLooks(from: string, to: string): void {
    const moved = (path: string) => (under(path, from) ? to + path.slice(from.length) : path);
    const changes: [string, string, Look][] = [];
    for (const [path, look] of this.looks) {
      const paint = Object.fromEntries(Object.entries(look.paint).map(([part, image]) => [part, moved(image)]));
      if (moved(path) !== path || JSON.stringify(paint) !== JSON.stringify(look.paint)) changes.push([path, moved(path), { ...look, paint }]);
    }
    if (!changes.length) return;
    const forget = this.db.prepare('DELETE FROM looks WHERE path = ?');
    const save = this.db.prepare('INSERT OR REPLACE INTO looks (path, look) VALUES (?, ?)');
    this.transaction(() => {
      for (const [path] of changes) {
        forget.run(path);
        this.looks.delete(path);
      }
      for (const [, path, look] of changes) {
        save.run(path, JSON.stringify(look));
        this.looks.set(path, look);
      }
    });
    // Models elsewhere may wear an image from the folder that moved.
    const outside = changes.flatMap(([, path, look]) => {
      const row = this.byPath.get(path);
      return row && JSON.stringify(row.look) !== JSON.stringify(look) ? [row] : [];
    });
    if (outside.length) this.emit('moved', this.rebuild(outside.map((r) => [r, r.path])));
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

  private unwatch(root: string): void {
    this.watchers.get(root)?.close();
    this.watchers.delete(root);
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
      // If the whole library folder is gone, find out whether it moved or its drive was unplugged.
      const root = this.rootPaths.find((r) => under(path, r));
      if (root && !(await lstat(root).catch(() => null))) await this.scan(root);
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

/**
 * macOS can open a folder by its disk and id through /.vol, wherever the folder has moved on that
 * disk. Starting a process there and asking where it is gives the folder's path now.
 */
function pathOfFolder(dev: string, ino: string): Promise<string | null> {
  if (process.platform !== 'darwin') return Promise.resolve(null);
  return new Promise((done) => {
    execFile('/bin/pwd', ['-P'], { cwd: `/.vol/${dev}/${ino}`, timeout: 3000 }, (error, stdout) =>
      done(error ? null : stdout.replace(/\n$/, '') || null),
    );
  });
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
