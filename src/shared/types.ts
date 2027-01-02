export type Kind = 'model' | 'texture' | 'audio' | 'video';
export type Category = 'all' | 'model' | 'animation' | 'texture' | 'audio' | 'video';
export type Sort = 'folder' | 'name' | 'newest' | 'largest';

export const THUMB_NONE = 0;
export const THUMB_READY = 1;
export const THUMB_FAILED = 2;

/** How someone chose to view a model. It's kept by the app and never written to the model's file. */
export interface Look {
  /** Quarter turns forwards, 0 to 3, for models that were saved lying down. */
  turn: number;
  /** Turns the chosen images upside down. Exporters disagree about which way up they go. */
  flip: boolean;
  /** Image paths by part number, or "*" for every part that has none of its own. */
  paint: Record<string, string>;
}

/** Which half of a look to copy to the rest of a folder. */

/** Light or dark, or whatever macOS is set to. */
export type Appearance = 'system' | 'light' | 'dark';
export const APPEARANCES: Appearance[] = ['system', 'light', 'dark'];
/** The setting, and what it comes to right now. */
export interface Theme {
  appearance: Appearance;
  dark: boolean;
}

/** What the 3D preview is lit by. Studio is the plain one, which thumbnails always use. */
export const LIGHTINGS = ['Studio', 'Daylight', 'Overcast', 'Sunset', 'Dark room', 'Strip lights'] as const;
export type Lighting = (typeof LIGHTINGS)[number];

/** Commands in the menu bar that the page carries out, the same way as its own buttons do. */
export type Command = 'find' | 'grid' | 'list' | 'fit' | 'open' | 'reveal' | 'show-folder' | 'copy-path' | 'compare' | 'swap-sides' | 'add-file' | 'close-file' | 'even-widths' | 'sidebar' | 'back' | 'forward' | 'help' | `light:${Lighting}`;
/** What the page is showing, so the menu bar can tick and dim its commands. */
export interface MenuState {
  list: boolean;
  /** The sidebar is on show. */
  sidebar: boolean;
  /** There are places to go back or forward to. */
  back: boolean;
  forward: boolean;
  /** A file is selected. */
  file: boolean;
  /** The preview can be fitted in view. */
  fit: boolean;
  lighting: Lighting;
  /** There's a model on show for the lighting to fall on. */
  lit: boolean;
  /** Several files are on show, next to each other. */
  comparing: boolean;
  /** There's room for one more of them. */
  add: boolean;
  /** They aren't all equally wide. */
  uneven: boolean;
  /** The file on show has a preview that another one can be put next to. */
  compare: boolean;
}

/** Something the page can do, for a right-click menu. The page is told the id of the one that was chosen. */
export interface MenuEntry {
  id: string;
  label: string;
}

export interface SpreadResult {
  folder: string;
  /** Other models in the folder, and how many of them now look different. */
  others: number;
  changed: number;
}

export const PLAIN_LOOK: Look = { turn: 0, flip: false, paint: {} };
export const isPlain = (look: Look): boolean => !look.turn && !Object.keys(look.paint).length;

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
  look: Look | null;
}

export interface Query {
  text: string;
  category: Category;
  exts: string[];
  /** Absolute folder path, or '' for every library folder. */
  folder: string;
  sort: Sort;
  /** The other way round: Z to A, or smallest first. */
  reversed: boolean;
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
  /** The folder's drive is unplugged. Its files stay listed. */
  offline: boolean;
  /** The folder was moved, renamed or deleted, and couldn't be found. Its files are hidden. */
  missing: boolean;
  scanning: boolean;
}

/** A library folder that was found at a new place. */
export interface Relocated {
  from: string;
  to: string;
}

export interface ThumbJob {
  id: number;
  url: string;
  ext: string;
  kind: Kind;
  look: Look | null;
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
