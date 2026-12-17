import { contextBridge, type IpcRendererEvent, ipcRenderer } from 'electron';
import type { Asset, Folder, Look, LookPart, Query, QueryResult, Root, SpreadResult, ThumbJob, ThumbResult, ThumbUpdate } from '../shared/types.ts';

const listen = <T>(channel: string) => (run: (data: T) => void): void => {
  ipcRenderer.on(channel, (_event: IpcRendererEvent, data: T) => run(data));
};

const api = {
  roots: (): Promise<Root[]> => ipcRenderer.invoke('roots'),
  addRoots: (): Promise<void> => ipcRenderer.invoke('add-roots'),
  removeRoot: (path: string): Promise<void> => ipcRenderer.invoke('remove-root', path),
  undoRemoveRoot: (): Promise<void> => ipcRenderer.invoke('undo-remove-root'),
  rescan: (): Promise<void> => ipcRenderer.invoke('rescan'),
  children: (path: string): Promise<Folder[]> => ipcRenderer.invoke('children', path),
  query: (q: Query): Promise<QueryResult> => ipcRenderer.invoke('query', q),
  assets: (ids: number[]): Promise<Asset[]> => ipcRenderer.invoke('assets', ids),
  wantThumbs: (ids: number[], from: 'panel' | 'grid' = 'grid'): Promise<void> => ipcRenderer.invoke('want-thumbs', ids, from),
  nearbyTextures: (id: number, text: string): Promise<Asset[]> => ipcRenderer.invoke('nearby-textures', id, text),
  setLook: (id: number, look: Look): Promise<void> => ipcRenderer.invoke('set-look', id, look),
  spreadLook: (id: number, part: LookPart): Promise<SpreadResult> => ipcRenderer.invoke('spread-look', id, part),
  undoSpread: (): Promise<void> => ipcRenderer.invoke('undo-spread'),
  drag: (id: number): Promise<void> => ipcRenderer.invoke('drag', id),
  menu: (id: number): Promise<void> => ipcRenderer.invoke('menu', id),
  open: (id: number): Promise<void> => ipcRenderer.invoke('open', id),
  copyPath: (id: number): Promise<void> => ipcRenderer.invoke('copy-path', id),
  reveal: (id: number): Promise<void> => ipcRenderer.invoke('reveal', id),
  onChanged: listen<void>('changed'),
  onThumb: listen<ThumbUpdate>('thumb'),

  // Used by the hidden thumbnail windows.
  onThumbJob: listen<ThumbJob>('thumb:job'),
  thumbDone: (result: ThumbResult): void => ipcRenderer.send('thumb:done', result),
};

export type Api = typeof api;
contextBridge.exposeInMainWorld('stash', api);
