import { EventEmitter } from 'node:events';
import { mkdirSync, rmSync } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BrowserWindow } from 'electron';
import { assetUrl } from '../shared/formats.ts';
import { type Asset, THUMB_FAILED, THUMB_NONE, THUMB_READY, type ThumbJob, type ThumbResult, type ThumbUpdate } from '../shared/types.ts';
import type { Library } from './library.ts';

const JOB_TIMEOUT_MS = 30_000;
/** Videos are read in parts, so their size doesn't matter. */
const MAX_SIZE: Record<Asset['kind'], number> = { model: 200e6, texture: 300e6, audio: 120e6, video: Infinity };

/** A hidden window that draws thumbnails, so heavy files never freeze the interface. */
class Painter {
  private window: BrowserWindow | null = null;
  private ready: Promise<void> | null = null;
  private current: { job: ThumbJob; done: (r: ThumbResult) => void } | null = null;
  private options: Electron.WebPreferences;
  private url: string;

  constructor(options: Electron.WebPreferences, url: string) {
    this.options = options;
    this.url = url;
  }

  get busy(): boolean {
    return this.current !== null;
  }

  async draw(job: ThumbJob): Promise<ThumbResult> {
    const failed = (error: string): ThumbResult => ({ id: job.id, image: null, info: '', error });
    const result = new Promise<ThumbResult>((done) => (this.current = { job, done }));
    const timer = setTimeout(() => {
      this.close();
      this.current?.done(failed('took too long'));
    }, JOB_TIMEOUT_MS);
    try {
      await this.open();
      this.window?.webContents.send('thumb:job', job);
      return await result;
    } catch (e) {
      return failed(String(e));
    } finally {
      clearTimeout(timer);
      this.current = null;
    }
  }

  /** Accepts a result only if it came from this window and is for the job in hand. */
  receive(sender: Electron.WebContents, result: ThumbResult): void {
    if (sender === this.window?.webContents && result.id === this.current?.job.id) this.current.done(result);
  }

  close(): void {
    const old = this.window;
    this.window = null;
    this.ready = null;
    if (old && !old.isDestroyed()) old.destroy();
  }

  private open(): Promise<void> {
    if (this.ready) return this.ready;
    const window = new BrowserWindow({ show: false, width: 400, height: 400, webPreferences: this.options });
    this.window = window;
    window.webContents.on('render-process-gone', () => {
      if (this.window !== window) return;
      const { current } = this;
      this.close();
      current?.done({ id: current.job.id, image: null, info: '', error: 'crashed while drawing' });
    });
    return (this.ready = window.loadURL(this.url));
  }
}

/**
 * Draws and caches thumbnails for whatever is on screen. A new request replaces
 * the old one, so fast scrolling never leaves a backlog behind it.
 *
 * Event: `ready` with a ThumbUpdate.
 */
export class Thumbnailer extends EventEmitter {
  private library: Library;
  private dir: string;
  private models: Painter;
  private media: Painter;
  /** What each part of the window is waiting for. The small panels come before the grid. */
  private wanted = { panel: [] as number[], grid: [] as number[] };

  constructor(library: Library, dir: string, options: Electron.WebPreferences, url: string) {
    super();
    this.library = library;
    this.dir = dir;
    if (library.thumbsOutdated) rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const hidden = { ...options, backgroundThrottling: false };
    // Two windows, so a slow character doesn't hold up a folder of sounds.
    this.models = new Painter(hidden, url);
    this.media = new Painter(hidden, url);
    library.on('removed', (keys: string[]) => {
      for (const key of keys) rm(this.file(key), { force: true }).catch(() => {});
    });
    // A folder moved. Its pictures are the same, only their names change. One that fails is drawn again when it's asked for.
    library.on('moved', async (keys: [string, string][]) => {
      for (const [from, to] of keys) {
        mkdirSync(join(this.file(to), '..'), { recursive: true });
        await rename(this.file(from), this.file(to)).catch(() => {});
      }
    });
  }

  file(key: string): string {
    const safe = key.replace(/[^0-9a-f]/g, '');
    return join(this.dir, safe.slice(0, 2), `${safe}.webp`);
  }

  want(ids: number[], from: 'panel' | 'grid' = 'grid'): void {
    // A file on an unplugged drive would only fail, and stay failed after the drive is back.
    this.wanted[from] = ids.filter((id) => {
      const asset = this.library.get(id);
      return asset?.thumb === THUMB_NONE && this.library.reachable(asset.path);
    });
    this.pump(this.models);
    this.pump(this.media);
  }

  receive(sender: Electron.WebContents, result: ThumbResult): void {
    this.models.receive(sender, result);
    this.media.receive(sender, result);
  }

  close(): void {
    this.wanted = { panel: [], grid: [] };
    this.models.close();
    this.media.close();
  }

  private async pump(painter: Painter): Promise<void> {
    if (painter.busy) return;
    const isModels = painter === this.models;
    const isMine = (id: number) => (this.library.get(id)?.kind === 'model') === isModels;
    const list = [this.wanted.panel, this.wanted.grid].find((ids) => ids.some(isMine));
    if (!list) return;
    const asset = this.library.get(list.splice(list.findIndex(isMine), 1)[0]);
    if (asset?.thumb === THUMB_NONE && this.library.reachable(asset.path)) {
      const result: ThumbResult =
        asset.size > MAX_SIZE[asset.kind]
          ? { id: asset.id, image: null, info: 'Large file', error: '' }
          : await painter.draw({ id: asset.id, url: assetUrl(asset.path), ext: asset.ext, kind: asset.kind, look: asset.look });
      await this.store(asset.id, asset.key, result).catch((e) => console.warn('Could not save a thumbnail', e));
    }
    this.pump(painter);
  }

  private async store(id: number, key: string, result: ThumbResult): Promise<void> {
    if (result.image) {
      const file = this.file(key);
      mkdirSync(join(file, '..'), { recursive: true });
      await writeFile(`${file}.tmp`, new Uint8Array(result.image));
      await rename(`${file}.tmp`, file);
    }
    const thumb = result.image ? THUMB_READY : THUMB_FAILED;
    // The file may have changed while it was being drawn, which makes this result stale.
    if (!this.library.setThumb(id, key, thumb, result.info)) return;
    this.emit('ready', { id, thumb, info: result.info } satisfies ThumbUpdate);
  }
}
