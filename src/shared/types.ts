export type Kind = 'model' | 'texture' | 'audio';
export type Category = 'all' | 'model' | 'animation' | 'texture' | 'audio';
export type Sort = 'folder' | 'name' | 'newest' | 'largest';

export const THUMB_NONE = 0;
export const THUMB_READY = 1;
export const THUMB_FAILED = 2;

export interface Asset {
  id: number;
  path: string;
  name: string;
  ext: string;
  kind: Kind;
  size: number;
  mtime: number;
  /** The file contains geometry. False for motion-only FBX files. */
  mesh: boolean;
  /** The file contains at least one animation clip. */
  anim: boolean;
  thumb: 0 | 1 | 2;
  /** Cache key of the thumbnail. It changes whenever the file does. */
  key: string;
  /** Short note for the card, such as "0:04" or "12 clips". */
  info: string;
}

export interface Query {
  text: string;
  category: Category;
  exts: string[];
  /** Absolute folder path, or '' for every library folder. */
  folder: string;
  sort: Sort;
}

export interface QueryResult {
  ids: number[];
  counts: Record<Category, number>;
  exts: [ext: string, count: number][];
}

export interface Folder {
  path: string;
  name: string;
  count: number;
  hasChildren: boolean;
}

export interface Root extends Folder {
  /** True when the folder can't be reached, e.g. its drive is unplugged. */
  offline: boolean;
  scanning: boolean;
}

export interface ThumbJob {
  id: number;
  url: string;
  ext: string;
  kind: Kind;
}

export interface ThumbResult {
  id: number;
  image: ArrayBuffer | null;
  info: string;
  error: string;
}

export interface ThumbUpdate {
  id: number;
  thumb: 0 | 1 | 2;
  info: string;
}
