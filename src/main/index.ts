import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { app, BrowserWindow, clipboard, dialog, type IpcMainInvokeEvent, ipcMain, Menu, type MenuItemConstructorOptions, nativeImage, nativeTheme, type Rectangle, screen, session, shell } from 'electron';
import type { Appearance, Command, Look, MenuEntry, MenuState, Query, Relocated, Theme, ThumbResult, ThumbUpdate } from '../shared/types.ts';
import { APPEARANCES, LIGHTINGS, THUMB_READY } from '../shared/types.ts';
import { Converter } from './convert.ts';
import { Library } from './library.ts';
import { registerScheme, serve } from './protocol.ts';
import { Thumbnailer } from './thumbs.ts';

// Lets the smoke test run without touching the real library.
if (process.env.STASH_GOBLIN_DATA) app.setPath('userData', process.env.STASH_GOBLIN_DATA);

registerScheme();

/** How often to look for library folders that went away or came back, such as a drive being plugged in. */
const CHECK_MS = 5000;
const DEV_URL = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const page = (name: string) => (DEV_URL ? `${DEV_URL}/${name}` : `stash://app/${name}`);
const webPreferences: Electron.WebPreferences = {
  preload: join(import.meta.dirname, '../preload/index.cjs'),
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
};

let library: Library;
let thumbs: Thumbnailer;
let converter: Converter;
let window: BrowserWindow | null = null;

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => window?.focus());
  app.whenReady().then(start);
}

// No page here ever needs to open another site or window.
app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (e) => e.preventDefault());
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', () => thumbs?.close());
app.on('will-quit', () => {
  converter?.close();
  library?.close();
});

/** The window's own colour, shown before the page has drawn. Matches --ground in style.css. */
const ground = () => (nativeTheme.shouldUseDarkColors ? '#131313' : '#fcfcfc');
const settingsFile = () => join(app.getPath('userData'), 'settings.json');

interface Settings {
  appearance?: Appearance;
  /** Where the window was when it last closed. */
  window?: Rectangle & { maximized: boolean };
}

function readSettings(): Settings {
  try {
    return JSON.parse(readFileSync(settingsFile(), 'utf8'));
  } catch {
    return {};
  }
}

const saveSettings = (change: Settings) => writeFileSync(settingsFile(), JSON.stringify({ ...readSettings(), ...change }));

const theme = (): Theme => ({ appearance: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors });

/**
 * Light, dark or as macOS is set. nativeTheme makes menus and other native parts follow it, but Electron doesn't pass
 * a forced choice on to the page's prefers-color-scheme, so the page is told which to draw.
 */
function setAppearance(appearance: Appearance, save = true): void {
  if (!APPEARANCES.includes(appearance)) return;
  nativeTheme.themeSource = appearance;
  if (save) saveSettings({ appearance });
  buildMenu();
  send('theme', theme());
}

const NOTHING_SHOWN: MenuState = { list: false, sidebar: true, back: false, forward: false, file: false, fit: false, lighting: 'Studio', lit: false, comparing: false, compare: false, add: false, uneven: false };
let menuState = NOTHING_SHOWN;

/** Ticks and dims commands in the menu that's already there, since replacing it would close it under the pointer. */
function updateMenu(state: MenuState): void {
  menuState = state;
  const menu = Menu.getApplicationMenu();
  const enable = (id: Command, on: boolean) => {
    const item = menu?.getMenuItemById(id);
    if (item) item.enabled = on;
  };
  for (const id of ['open', 'reveal', 'show-folder', 'copy-path'] as const) enable(id, !!window && state.file);
  for (const id of ['find', 'grid', 'list', 'help'] as const) enable(id, !!window);
  enable('back', !!window && state.back);
  enable('forward', !!window && state.forward);
  enable('fit', !!window && state.fit);
  enable('compare', !!window && (state.compare || state.comparing));
  for (const id of ['swap-sides', 'close-file'] as const) enable(id, !!window && state.comparing);
  enable('add-file', !!window && (state.comparing ? state.add : state.compare));
  enable('even-widths', !!window && state.uneven);
  for (const l of LIGHTINGS) enable(`light:${l}`, !!window && state.lit);
  const light = menu?.getMenuItemById(`light:${state.lighting}`);
  if (light) light.checked = true;
  const compare = menu?.getMenuItemById('compare');
  if (compare) compare.checked = state.comparing;
  const layout = menu?.getMenuItemById(state.list ? 'list' : 'grid');
  if (layout) layout.checked = true;
  // The name of a menu item can't change, so there are two and one is hidden.
  for (const id of ['hide-sidebar', 'show-sidebar']) {
    const item = menu?.getMenuItemById(id);
    if (!item) continue;
    item.enabled = !!window;
    item.visible = state.sidebar === (id === 'hide-sidebar');
  }
}

function buildMenu(): void {
  const command = (id: Command, label: string, accelerator?: string): MenuItemConstructorOptions => ({ id, label, accelerator, click: () => send('command', id) });
  const look = (value: Appearance, label: string): MenuItemConstructorOptions => ({
    label, type: 'radio', checked: nativeTheme.themeSource === value, click: () => setAppearance(value),
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [
        { label: 'Add Folders…', accelerator: 'Shift+Cmd+O', click: () => void chooseRoots() },
        { label: 'Check Folders for Changes', click: rescan },
        { type: 'separator' },
        command('open', 'Open in Default App', 'Cmd+O'),
        command('reveal', 'Show in Finder', 'Shift+Cmd+R'),
        command('show-folder', 'Show in Enclosing Folder', 'Cmd+R'),
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        command('copy-path', 'Copy Path', 'Alt+Cmd+C'),
        { role: 'paste' },
        { role: 'delete' },
        { role: 'selectAll' },
        { type: 'separator' },
        command('find', 'Find', 'Cmd+F'),
      ],
    },
    {
      label: 'View',
      submenu: [
        { ...command('grid', 'As Grid', 'Cmd+1'), type: 'radio' },
        { ...command('list', 'As List', 'Cmd+2'), type: 'radio' },
        { type: 'separator' },
        command('back', 'Back', 'Cmd+['),
        command('forward', 'Forward', 'Cmd+]'),
        { type: 'separator' },
        { ...command('sidebar', 'Hide Sidebar', 'Ctrl+Cmd+S'), id: 'hide-sidebar', acceleratorWorksWhenHidden: false },
        { ...command('sidebar', 'Show Sidebar', 'Ctrl+Cmd+S'), id: 'show-sidebar', acceleratorWorksWhenHidden: false },
        { type: 'separator' },
        command('fit', 'Fit Preview in View'),
        { label: 'Lighting', submenu: LIGHTINGS.map((l) => ({ ...command(`light:${l}`, l), type: 'radio' as const })) },
        { ...command('compare', 'Compare Files', 'Shift+Cmd+C'), type: 'checkbox' },
        command('add-file', 'Add File to Comparison', 'Ctrl+Cmd+T'),
        command('close-file', 'Close File in Comparison', 'Ctrl+Cmd+W'),
        command('swap-sides', 'Swap Sides'),
        command('even-widths', 'Make Widths Equal'),
        { type: 'separator' },
        { label: 'Appearance', submenu: [look('system', 'Use System Setting'), look('light', 'Light'), look('dark', 'Dark')] },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'reload', accelerator: 'Alt+Cmd+R' }, { role: 'toggleDevTools' }] satisfies MenuItemConstructorOptions[]),
      ],
    },
    { role: 'windowMenu' },
    { role: 'help', submenu: [command('help', 'Keyboard Shortcuts')] },
  ]));
  updateMenu(menuState);
}

function start(): void {
  const data = app.getPath('userData');
  mkdirSync(data, { recursive: true });
  setAppearance(readSettings().appearance ?? 'system', false);
  // macOS switched between light and dark, or the setting changed.
  nativeTheme.on('updated', () => {
    window?.setBackgroundColor(ground());
    send('theme', theme());
  });
  library = new Library(join(data, 'library.db'));
  thumbs = new Thumbnailer(library, join(data, 'thumbnails'), webPreferences, page('thumb.html'));
  converter = new Converter(join(data, 'converted'));
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, allow) => allow(false));
  serve(library, thumbs, converter, join(import.meta.dirname, '../renderer'));

  library.on('changed', announce);
  library.on('relocated', (from: string, to: string) => send('relocated', { from, to } satisfies Relocated));
  thumbs.on('ready', (update: ThumbUpdate) => send('thumb', update));
  handle();
  openWindow();
  app.on('activate', () => window ?? openWindow());
  library.scanAll().catch((e) => console.error('Scan failed', e));
  const check = () => library.check().catch((e) => console.error('Check failed', e));
  setInterval(check, CHECK_MS).unref();
  app.on('browser-window-focus', check);
}

/** Where the window was last time. Null if that's on a display that's gone, or was never saved. */
function lastPlace(): Settings['window'] | null {
  const place = readSettings().window;
  if (!place || ![place.x, place.y, place.width, place.height].every(Number.isFinite)) return null;
  // Enough of the top edge has to be on a screen to take hold of the window.
  const seen = screen.getAllDisplays().some(({ workArea: area }) =>
    Math.min(place.x + place.width, area.x + area.width) - Math.max(place.x, area.x) >= 200 &&
    place.y >= area.y - 1 && place.y <= area.y + area.height - 60);
  return seen ? place : null;
}

function openWindow(): void {
  const place = lastPlace();
  window = new BrowserWindow({
    width: place?.width ?? 1480,
    height: place?.height ?? 920,
    ...(place && { x: place.x, y: place.y }),
    minWidth: 900,
    minHeight: 560,
    show: false,
    title: 'Stash Goblin',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    backgroundColor: ground(),
    // The page needs to know before it first draws, so it doesn't flash the other colours.
    webPreferences: { ...webPreferences, additionalArguments: [`--stash-dark=${nativeTheme.shouldUseDarkColors}`] },
  });
  if (place?.maximized) window.maximize();
  window.once('ready-to-show', () => window?.show());
  window.on('close', () => window && saveSettings({ window: { ...window.getNormalBounds(), maximized: window.isMaximized() } }));
  window.on('closed', () => {
    window = null;
    updateMenu(NOTHING_SHOWN);
    thumbs.want([]);
    thumbs.want([], 'panel');
    converter.keep([]);
  });
  window.loadURL(page('index.html'));
}

function send(channel: string, data?: unknown): void {
  if (window && !window.isDestroyed()) window.webContents.send(channel, data);
}

/** Scans report changes constantly. The interface only needs to hear a few times a second. */
let announcing: NodeJS.Timeout | undefined;
function announce(): void {
  announcing ??= setTimeout(() => {
    announcing = undefined;
    send('changed');
  }, 250);
}

function handle(): void {
  /** Only the main window may call these. */
  const on = <A extends unknown[], R>(channel: string, run: (...args: A) => R) =>
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args) => {
      if (event.sender !== window?.webContents) throw new Error('Unexpected sender');
      return run(...(args as A));
    });
  const pathOf = (id: number) => library.get(id)?.path;

  on('roots', () => library.roots());
  on('theme', () => theme());
  on('set-appearance', (appearance: Appearance) => setAppearance(appearance));
  on('children', (path: string) => library.children(String(path)));
  on('query', (q: Query) => library.query(q));
  on('assets', (ids: number[]) => library.assets(ids));
  on('want-thumbs', (ids: number[], from: 'panel' | 'grid') => thumbs.want(ids, from === 'panel' ? 'panel' : 'grid'));
  on('keep-videos', (ids: number[]) => converter.keep(ids.map((id) => pathOf(id) ?? '')));
  on('nearby-textures', (id: number, text: string) => library.nearbyTextures(id, String(text), 60));
  on('set-look', (id: number, look: Look) => library.setLook(id, look));
  on('turn-folder', (id: number) => library.turnFolder(id));
  on('spread-paint', (id: number) => library.spreadPaint(id));
  on('undo-spread', () => library.undoSpread());
  on('rescan', rescan);
  on('add-roots', chooseRoots);
  on('set-menu', ({ list, sidebar, back, forward, file, fit, lighting, lit, comparing, compare, add, uneven }: MenuState) =>
    updateMenu({
      list: !!list, sidebar: !!sidebar, back: !!back, forward: !!forward, file: !!file, fit: !!fit, lighting: LIGHTINGS.includes(lighting) ? lighting : 'Studio', lit: !!lit,
      comparing: !!comparing, compare: !!compare, add: !!add, uneven: !!uneven,
    }));
  // Takes a path, but only one of the library's own folders that can't be found.
  on('locate-root', async (path: string) => {
    const root = library.roots().find((r) => r.path === path && r.missing);
    if (!root || !window) return false;
    let near = dirname(root.path);
    while (near !== dirname(near) && !(await lstat(near).catch(() => null))) near = dirname(near);
    const { filePaths } = await dialog.showOpenDialog(window, {
      title: `Where is “${root.name}” now?`,
      message: `Choose the folder that used to be “${root.path}”`,
      buttonLabel: 'Use this folder',
      defaultPath: near,
      properties: ['openDirectory'],
    });
    if (!filePaths[0]) return false;
    library.relocate(root.path, filePaths[0]).catch((e) => console.error('Could not move', root.path, e));
    return true;
  });
  let removed = '';
  on('remove-root', (path: string) => {
    removed = path;
    library.removeRoot(path);
  });
  // Takes no path, so a page can only bring back what was just removed.
  on('undo-remove-root', () => {
    if (removed) addRoots([removed]);
    removed = '';
  });

  on('drag', async (id: number) => {
    const asset = library.get(id);
    if (!asset || !window) return;
    const thumb = asset.thumb === THUMB_READY ? nativeImage.createFromPath(thumbs.file(asset.key)) : nativeImage.createEmpty();
    const icon = thumb.isEmpty() ? await app.getFileIcon(asset.path) : thumb;
    window.webContents.startDrag({ file: asset.path, icon: icon.resize({ width: 64 }) });
  });

  on('menu', (id: number, groups: MenuEntry[][]) => new Promise<string>((choose) => {
    const path = pathOf(id);
    const file: MenuItemConstructorOptions[] = path ? [
      { label: 'Open in Default App', click: () => void shell.openPath(path) },
      { label: 'Show in Finder', click: () => shell.showItemInFolder(path) },
      { label: 'Copy Path', click: () => clipboard.writeText(path) },
    ] : [];
    const own = groups.map((group) => group.map((entry): MenuItemConstructorOptions => ({ label: String(entry.label), click: () => choose(String(entry.id)) })));
    const template = [file, ...own].filter((group) => group.length).flatMap((group, i) => (i ? [{ type: 'separator' as const }, ...group] : group));
    if (!window || !template.length) return choose('');
    // The menu closes just before the command in it runs, so give that a moment to answer first.
    Menu.buildFromTemplate(template).popup({ window, callback: () => setTimeout(() => choose(''), 200) });
  }));
  on('open', (id: number) => {
    const path = pathOf(id);
    if (path) shell.openPath(path);
  });
  on('copy-path', (id: number) => {
    const path = pathOf(id);
    if (path) clipboard.writeText(path);
  });
  on('reveal', (id: number) => {
    const path = pathOf(id);
    if (path) shell.showItemInFolder(path);
  });

  ipcMain.on('thumb:done', (event, result: ThumbResult) => thumbs.receive(event.sender, result));
}

function rescan(): void {
  library.scanAll().catch((e) => console.error('Scan failed', e));
}

async function chooseRoots(): Promise<void> {
  // The menu bar still works after the window was closed. The dialog hangs from the window, so that has to be there first.
  if (!window) {
    openWindow();
    await once(window!, 'show');
  }
  const { filePaths } = await dialog.showOpenDialog(window!, {
    title: 'Add library folders',
    message: 'Choose one or more folders that hold your assets',
    buttonLabel: 'Add to library',
    properties: ['openDirectory', 'multiSelections'],
  });
  addRoots(filePaths);
}

async function addRoots(paths: string[]): Promise<void> {
  for (const path of paths) await library.addRoot(path).catch((e) => console.error('Could not scan', path, e));
}

if (process.env.STASH_GOBLIN_ROOTS) {
  app.whenReady().then(() => addRoots(process.env.STASH_GOBLIN_ROOTS!.split(':')));
}
