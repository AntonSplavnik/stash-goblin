import { type ChildProcess, execFile } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** Comes with macOS and reads what QuickTime reads, such as ProRes, which the pages can't play. */
const TOOL = '/usr/bin/avconvert';
/** The first keeps transparency, which effects often have, but refuses videos without any. Those get the second. */
const PRESETS = ['PresetHEVCHighestQualityWithAlpha', 'PresetHighestQuality'];
/** The first seconds are enough for a thumbnail. */
const SAMPLE = ['--duration', '2'];
/** For each preset. A thumbnail may take 30 seconds in all. */
const SAMPLE_TIMEOUT_MS = 12_000;

interface Copy {
  /** The file it was made from, as it was then. */
  version: string;
  folder: string;
  stop: () => void;
  done: Promise<string>;
}

/**
 * Makes temporary copies of videos that the pages can't play. The copies are in the app's own folder. Only the ones
 * for the videos on show are kept, since they can be big and are quick to make again.
 */
export class Converter {
  private dir: string;
  /** By the path of the video. */
  private copies = new Map<string, Copy>();
  private count = 0;

  constructor(dir: string) {
    this.dir = dir;
    // Copies that were left behind if the app didn't quit normally.
    rmSync(dir, { recursive: true, force: true });
  }

  /** Converts a video and gives the path of the copy. Asking again for the same video gives the same copy. */
  async whole(source: string): Promise<string> {
    const { size, mtimeMs } = await stat(source);
    const version = [source, size, mtimeMs].join('|');
    let copy = this.copies.get(source);
    if (copy?.version !== version) {
      this.drop(source);
      this.copies.set(source, (copy = { version, ...this.run(source) }));
    }
    return copy!.done;
  }

  /** Keeps the copies of these videos, which are on show. The others are deleted, and stopped if they weren't done yet. */
  keep(sources: string[]): void {
    for (const source of this.copies.keys()) if (!sources.includes(source)) this.drop(source);
  }

  /** Converts only the start of a video, for its thumbnail. */
  async sample(source: string): Promise<Buffer> {
    const { folder, done } = this.run(source, SAMPLE, SAMPLE_TIMEOUT_MS);
    try {
      return await readFile(await done);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  close(): void {
    for (const { stop } of this.copies.values()) stop();
    this.copies.clear();
    rmSync(this.dir, { recursive: true, force: true });
  }

  /** Stops a conversion if it's still running, and deletes the copy. */
  private drop(source: string): void {
    const copy = this.copies.get(source);
    if (!copy) return;
    this.copies.delete(source);
    copy.stop();
    void copy.done.catch(() => {}).then(() => rm(copy.folder, { recursive: true, force: true }));
  }

  private run(source: string, options: string[] = [], timeout = 0) {
    // Each has a folder of its own, because the tool leaves unfinished files next to the copy when it's stopped.
    const folder = join(this.dir, String(++this.count));
    mkdirSync(folder, { recursive: true });
    const file = join(folder, 'copy.mov');
    let process: ChildProcess | undefined;
    let stopped = false;
    const convert = (preset: string) => new Promise<boolean>((done) => {
      process = execFile(TOOL, ['--source', source, '--output', file, '--replace', '--preset', preset, ...options], { timeout }, (error) => done(!error));
    });
    const done = (async () => {
      for (const preset of PRESETS) {
        if (!stopped && (await convert(preset))) return file;
      }
      await rm(folder, { recursive: true, force: true });
      throw new Error('macOS could not convert this video');
    })();
    const stop = () => {
      stopped = true;
      process?.kill();
    };
    return { folder, stop, done };
  }
}
