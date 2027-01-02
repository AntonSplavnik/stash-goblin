import { contextBridge, type IpcRendererEvent, ipcRenderer } from 'electron';
import type {
  Appearance, Asset, Command, Folder, Look, MenuEntry, MenuState, Query, Theme, QueryResult, Relocated, Root, SpreadResult, ThumbJob, ThumbResult, ThumbUpdate,
} from '../shared/types.ts';

const listen = <T>(channel: string) => (run: (data: T) => void): void => {
  ipcRenderer.on(channel, (_event: IpcRendererEvent, data: T) => run(data));
};

const api = {
  roots: (): Promise<Root[]> => ipcRenderer.invoke('roots'),
  addRoots: (): Promise<void> => ipcRenderer.invoke('add-roots'),
  removeRoot: (path: string): Promise<void> => ipcRenderer.invoke('remove-root', path),
  undoRemoveRoot: (): Promise<void> => ipcRenderer.invoke('undo-remove-root'),
  /** Asks where a missing folder went. False if nothing was chosen. */
  locateRoot: (path: string): Promise<boolean> => ipcRenderer.invoke('locate-root', path),
  rescan: (): Promise<void> => ipcRenderer.invoke('rescan'),
  children: (path: string): Promise<Folder[]> => ipcRenderer.invoke('children', path),
  query: (q: Query): Promise<QueryResult> => ipcRenderer.invoke('query', q),
  assets: (ids: number[]): Promise<Asset[]> => ipcRenderer.invoke('assets', ids),
  wantThumbs: (ids: number[], from: 'panel' | 'grid' = 'grid'): Promise<void> => ipcRenderer.invoke('want-thumbs', ids, from),
  /** The videos on show. Converted copies of others aren't needed any more. */
  keepVideos: (ids: number[]): Promise<void> => ipcRenderer.invoke('keep-videos', ids),
  nearbyTextures: (id: number, text: string): Promise<Asset[]> => ipcRenderer.invoke('nearby-textures', id, text),
  setLook: (id: number, look: Look): Promise<void> => ipcRenderer.invoke('set-look', id, look),
  turnFolder: (id: number): Promise<SpreadResult> => ipcRenderer.invoke('turn-folder', id),
  spreadPaint: (id: number): Promise<SpreadResult> => ipcRenderer.invoke('spread-paint', id),
  undoSpread: (): Promise<void> => ipcRenderer.invoke('undo-spread'),
  drag: (id: number): Promise<void> => ipcRenderer.invoke('drag', id),
  /** Opens a right-click menu with the commands for a file (0 for none), then the page's own groups. Gives the id of the page's command that was chosen, or ''. */
  menu: (id: number, groups: MenuEntry[][] = []): Promise<string> => ipcRenderer.invoke('menu', id, groups),
  open: (id: number): Promise<void> => ipcRenderer.invoke('open', id),
  copyPath: (id: number): Promise<void> => ipcRenderer.invoke('copy-path', id),
  reveal: (id: number): Promise<void> => ipcRenderer.invoke('reveal', id),
  /** Whether the window opened dark, known before the page first draws. */
  startsDark: process.argv.includes('--stash-dark=true'),
  theme: (): Promise<Theme> => ipcRenderer.invoke('theme'),
  setAppearance: (appearance: Appearance): Promise<void> => ipcRenderer.invoke('set-appearance', appearance),
  /** Tells the menu bar what's on show. */
  setMenu: (state: MenuState): Promise<void> => ipcRenderer.invoke('set-menu', state),
  onCommand: listen<Command>('command'),
  onTheme: listen<Theme>('theme'),
  onChanged: listen<void>('changed'),
  onThumb: listen<ThumbUpdate>('thumb'),
  onRelocated: listen<Relocated>('relocated'),

  // Used by the hidden thumbnail windows.
  onThumbJob: listen<ThumbJob>('thumb:job'),
  thumbDone: (result: ThumbResult): void => ipcRenderer.send('thumb:done', result),
};

export type Api = typeof api;
contextBridge.exposeInMainWorld('stash', api);
