import { type Asset, type Category, type Command, type Lighting, LIGHTINGS, type MenuEntry, type Query, type QueryResult, type Root, type Sort } from '../shared/types.ts';
import { choice, folderOf, h, icon, inside, number, plural, remembered, setTheme, tidyPath, tool } from './ui/dom.ts';
import { Grid, LARGEST_CARD, SMALLEST_CARD } from './ui/grid.ts';
import { Sidebar } from './ui/sidebar.ts';
import { showHelp } from './ui/tips.ts';
import { toast } from './ui/toast.ts';
import { Trail } from './ui/trail.ts';
import { Viewer } from './ui/viewer.ts';
import { lightingNow, onLighting, setLighting } from './view/lighting.ts';

// First, so nothing is drawn in the wrong colours.
setTheme(window.stash.startsDark);
// That was right when the window opened. After a reload it may not be any more.
window.stash.theme().then(({ dark }) => setTheme(dark));
window.stash.onTheme(({ dark }) => setTheme(dark));

const SORTS: [Sort, label: string, reversed: string][] = [
  ['folder', 'By folder', 'By folder, Z to A'], ['name', 'By name', 'By name, Z to A'],
  ['newest', 'Newest first', 'Oldest first'], ['largest', 'Largest first', 'Smallest first'],
];
const SEARCH_DELAY_MS = 120;
const NOUNS: Record<Category, string> = { all: 'file', model: 'model', animation: 'animation', texture: 'texture', audio: 'sound', video: 'video' };

const cardSize = remembered('cardSize', 128);
// The size slider used to turn into a list at its left end.
const listView = remembered('listView', cardSize.get() < SMALLEST_CARD);
if (cardSize.get() < SMALLEST_CARD) cardSize.set(128);
const sortSetting = remembered<Sort>('sort', 'folder');
const reversedSetting = remembered('sortReversed', false);
const VIEWER_WIDTH = 0.42;
const COMPARE_WIDTH = 0.6;
const viewerWidth = remembered('viewerWidth', VIEWER_WIDTH);
/** Two files need more room than one, so a comparison has a width of its own. */
const compareWidth = remembered('compareWidth', COMPARE_WIDTH);

// Opens where you left off.
const lastCategory = remembered<Category>('category', 'all');
const lastFolder = remembered('folder', '');
if (!(lastCategory.get() in NOUNS)) lastCategory.set('all');

const query: Query = {
  text: '', category: lastCategory.get(), exts: [], folder: lastFolder.get(), sort: sortSetting.get(), reversed: reversedSetting.get(),
};

const browser = document.getElementById('browser')!;
const sidebar = new Sidebar(document.getElementById('sidebar')!, query.category, query.folder);
const viewer = new Viewer(document.getElementById('viewer')!);
const grid = new Grid(cardSize.get(), listView.get());
grid.onSelect = (asset) => void viewer.show(asset);
// Command-click adds a file to the ones on show, or takes it off again, as it does with a selection in Finder.
grid.onAdd = (asset) => {
  if (viewer.assets.some((a) => a.id === asset.id)) {
    viewer.closeFile(asset.id);
    return false;
  }
  if (viewer.isComparing && !viewer.canAdd) {
    toast('There’s no room for another file');
    return false;
  }
  viewer.addFile();
  return true;
};
grid.onMenu = async (asset) => {
  const { assets } = viewer;
  const shown = assets.some((a) => a.id === asset.id);
  const own: MenuEntry[] = [];
  if (viewer.isComparing && shown) own.push({ id: 'close', label: 'Remove from Comparison' });
  else if (!shown && viewer.canAdd) {
    own.push({ id: 'add', label: viewer.isComparing ? 'Add to Comparison' : `Compare with “${viewer.asset!.name}”` });
  }
  if (!isAt(placeOf(asset))) own.push({ id: 'folder', label: 'Show in Enclosing Folder' });
  const chosen = await window.stash.menu(asset.id, [own]);
  if (chosen === 'folder') showFolder(asset);
  else if (chosen === 'close') viewer.closeFile(asset.id);
  else if (chosen === 'add') {
    viewer.addFile();
    void viewer.show(asset);
  }
};
grid.onOpen = (id) => void window.stash.open(id);
viewer.onFolder = showFolder;
viewer.onShow = () => {
  drawViewerWidth();
  grid.mark(viewer.selected?.id ?? 0, viewer.held.map((a) => a.id));
  tellMenu();
  keepVideos();
};
/** A video that had to be converted plays from a copy, which is only kept while it's on show. */
let videos = '';
function keepVideos(): void {
  const ids = viewer.assets.filter((a) => a.kind === 'video').map((a) => a.id);
  if (ids.join() === videos) return;
  videos = ids.join();
  void window.stash.keepVideos(ids);
}

// ---- toolbar

// The sidebar has the same button. This one takes its place while the sidebar is hidden.
const showSidebar = tool('sidebar', 'Show sidebar', () => toggleSidebar(), '⌃⌘S');
showSidebar.classList.add('show-sidebar');
const back = tool('previous', 'Back', () => step(-1), '⌘[');
const forward = tool('chevron', 'Forward', () => step(1), '⌘]');
const search = h('input', { type: 'search', placeholder: 'Search names and folders', spellcheck: false, aria: { label: 'Search' } });
// A native menu behind an icon, as Finder's sort button is.
const sort = h('select', { aria: { label: 'Sort' } });
for (const [value, label] of SORTS) sort.append(h('option', { value }, label));
const sortButton = h('label', { class: 'tool menu' }, icon('sort'), sort);
// In the list, the column names sort too, as in Finder. Clicking the one it's sorted by turns the order round.
const COLUMNS: [label: string, className: string, sort?: Sort, order?: 'ascending' | 'descending'][] = [
  ['Folder', 'folder', 'folder', 'ascending'], ['Format', 'ext'], ['Info', 'info'], ['Size', 'bytes', 'largest', 'descending'],
];
const column = ([label, className, by, order]: (typeof COLUMNS)[number]) => {
  if (!by) return h('span', { class: className }, label);
  const button = h('button', { title: `Sort by ${label.toLowerCase()}` }, label, icon('chevron'));
  button.dataset.sort = by;
  button.dataset.order = order;
  button.onclick = () => setSort(by, by === query.sort && !query.reversed);
  return h('span', { class: className }, button);
};
const nameColumn = column(['Name', 'name', 'name', 'ascending']);
nameColumn.className = 'name-column';
const columns = h('div', { class: 'columns', role: 'group', aria: { label: 'Columns' } },
  nameColumn, h('span', { class: 'meta' }, ...COLUMNS.map(column)));
function showSort(): void {
  // The menu only has the usual orders. With none ticked while reversed, picking any of them goes back to it.
  sort.value = query.reversed ? '' : query.sort;
  const [, label, reversed] = SORTS.find(([value]) => value === query.sort)!;
  sortButton.title = `Sort: ${query.reversed ? reversed : label}`;
  for (const button of columns.querySelectorAll<HTMLElement>('button')) {
    const { sort: by, order } = button.dataset;
    if (by !== query.sort) button.removeAttribute('aria-sort');
    else button.setAttribute('aria-sort', (order === 'ascending') !== query.reversed ? 'ascending' : 'descending');
  }
}
function setSort(by: Sort, reversed = false): void {
  sortSetting.set(by);
  reversedSetting.set(reversed);
  update({ sort: by, reversed });
  showSort();
}
showSort();
const size = h('input', {
  type: 'range', min: String(SMALLEST_CARD), max: String(LARGEST_CARD), value: String(cardSize.get()),
  title: 'Thumbnail size', aria: { label: 'Thumbnail size' },
});
size.hidden = listView.get();
const layout = choice('View', ['Grid', 'List'] as const, listView.get() ? 'List' : 'Grid', (view) => {
  listView.set(view === 'List');
  size.hidden = listView.get();
  grid.setList(listView.get());
  tellMenu();
}, { Grid: 'all', List: 'list' });
const total = h('span', { class: 'total', role: 'status' });
const chips = h('div', { class: 'chips', role: 'group', aria: { label: 'File formats' } });
const blank = h('div', { class: 'blank' });
browser.append(
  h('div', { class: 'toolbar' }, showSidebar, h('div', { class: 'steps' }, back, forward), h('label', { class: 'search' }, icon('search'), search), sortButton, layout, size),
  h('div', { class: 'filters' }, chips, total),
  h('div', { class: 'results' }, columns, grid.element, blank),
);

let typing: ReturnType<typeof setTimeout> | undefined;
/** From starting to type until leaving the search box, which is one step for Back. `stepped` once that step was made. */
let typed: { stepped: boolean } | null = null;
search.oninput = () => {
  clearTimeout(typing);
  const mine = (typed ??= { stepped: false });
  typing = setTimeout(() => {
    update({ text: search.value }, mine.stepped);
    mine.stepped = true;
  }, SEARCH_DELAY_MS);
};
search.onblur = () => (typed = null);
search.onkeydown = (e) => {
  if (e.key === 'ArrowDown' || e.key === 'Enter') {
    e.preventDefault();
    grid.element.focus();
    grid.select(0);
  } else if (e.key === 'Escape') {
    clearTimeout(typing);
    search.value = '';
    update({ text: '' }, typed?.stepped);
  }
};
sort.onchange = () => setSort(sort.value as Sort);
size.oninput = () => {
  cardSize.set(Number(size.value));
  grid.setCellWidth(Number(size.value));
};

// ---- searching

sidebar.onCategory = (category: Category) => {
  lastCategory.set(category);
  update({ category, exts: [] });
};
sidebar.onFolder = (folder) => {
  lastFolder.set(folder);
  update({ folder });
};

function update(change: Partial<Query>, instead = false): void {
  leave();
  sought = null;
  Object.assign(query, change);
  const { text, category, folder, exts } = query;
  trail.visit({ text, category, folder, exts, top: 0 }, instead);
  goal = trail.now;
  refresh();
}

// ---- back and forward

/** What's listed: a search, a type and a folder. The formats and how far it's scrolled come back with it, but aren't steps of their own. */
interface Place extends Pick<Query, 'text' | 'category' | 'folder' | 'exts'> {
  top: number;
}
const trail = new Trail<Place>({ ...query, top: 0 }, (a, b) => a.text === b.text && a.category === b.category && a.folder === b.folder);
/** The place that's on its way into the list. Null once it's there. */
let goal: Place | null = trail.now;
/** The file to bring into view there, if any. */
let sought: Asset | null = null;

/** Remembers how far the list is scrolled, for coming back to it. */
function leave(): void {
  if (!goal) trail.now.top = grid.top;
}

/** Lists the place the trail is at now. */
function arrive(): void {
  goal = trail.now;
  const { text, category, folder, exts } = goal;
  clearTimeout(typing);
  typed = null;
  search.value = text;
  Object.assign(query, { text, category, folder, exts });
  lastCategory.set(category);
  lastFolder.set(folder);
  void sidebar.show(category, folder);
  refresh();
}

function step(by: -1 | 1): void {
  if (!trail.can(by)) return;
  sought = null;
  leave();
  trail.go(by);
  arrive();
}

/** Goes somewhere by more than one change at once, as a single step. */
function visit(place: Omit<Place, 'top'>): void {
  leave();
  trail.visit({ ...place, top: 0 });
  arrive();
}

/** Everything in the folder that a file is in: a pack's textures and sounds belong to its models. */
const placeOf = (asset: Asset) => ({ text: '', category: 'all' as const, folder: folderOf(asset.path), exts: [] });
const isAt = (place: Omit<Place, 'top'>) =>
  query.text === place.text && query.category === place.category && query.folder === place.folder && !query.exts.length;

/** Goes from a file to the ones next to it. Back returns to where it was found. */
function showFolder(asset: Asset): void {
  sought = asset;
  visit(placeOf(asset));
}

function drawSteps(): void {
  const pressed = [back, forward].find((b) => b === document.activeElement);
  back.disabled = !trail.can(-1);
  forward.disabled = !trail.can(1);
  // A button that can't be used any more would drop the keyboard's place.
  if (pressed?.disabled) (pressed === back ? forward : back).focus();
  tellMenu();
}

let turn = 0;
/** The folder the format filter was last checked against. */
let filteredFolder = query.folder;
async function refresh(): Promise<void> {
  drawSteps();
  const mine = ++turn;
  const [result, roots] = await Promise.all([window.stash.query(query), window.stash.roots()]);
  if (mine !== turn) return;
  if (query.folder !== filteredFolder) {
    filteredFolder = query.folder;
    // Formats this folder doesn't have would only make it look empty.
    const kept = query.exts.filter((ext) => result.exts.some(([found]) => found === ext));
    if (kept.length < query.exts.length) return update({ exts: kept });
  }
  sidebar.setCounts(result.counts);
  drawChips(result.exts);
  total.textContent = roots.length ? plural(result.ids.length, NOUNS[query.category]) : '';
  // First, since a list that's hidden has no size to scroll in.
  drawBlank(roots, result);
  grid.show(result.ids, goal?.top);
  goal = null;
  if (sought) {
    // In a comparison, selecting it would take the place of another file, so there it's only brought into view.
    grid.find(sought.id, !viewer.isComparing && viewer.asset?.id !== sought.id);
    sought = null;
  }
}

/** One button per format, as a scope bar: none pressed means every format. A pressed one always shows, even with no files. */
function drawChips(exts: [string, number][]): void {
  const none = query.exts.filter((ext) => !exts.some(([found]) => found === ext));
  const listed = [...exts, ...none.map((ext): [string, number] => [ext, 0])];
  const formats = listed.length > 1 || query.exts.length ? listed : [];
  const all = h('button', { class: 'chip', aria: { pressed: String(!query.exts.length) } }, 'All formats');
  all.onclick = () => update({ exts: [] });
  chips.replaceChildren(
    ...(query.folder ? [folderChip()] : []),
    ...(formats.length ? [all] : []),
    ...formats.map(([ext, count]) => {
      const on = query.exts.includes(ext);
      const chip = h('button', { class: 'chip', title: `Only .${ext} files. Pick more than one to combine them.`, aria: { pressed: String(on) } },
        h('span', { class: 'ext' }, ext), h('span', { class: 'count' }, number(count)));
      chip.onclick = () => update({ exts: on ? query.exts.filter((e) => e !== ext) : [...query.exts, ext] });
      return chip;
    }),
  );
}

const folderName = () => query.folder.split('/').pop()!;

/** A reminder that only one folder is being searched, with a way out. */
function folderChip(): HTMLElement {
  const chip = h('button', { class: 'chip scope', title: 'Search all folders', aria: { label: `Only in ${folderName()}. Search all folders instead` } },
    icon('folder'), h('span', { class: 'label' }, folderName()), icon('close'));
  chip.onclick = () => sidebar.setFolder('');
  return chip;
}

function drawBlank(roots: Root[], { ids, counts }: QueryResult): void {
  const noResults = !ids.length;
  blank.hidden = !noResults;
  grid.element.hidden = noResults;
  if (!noResults) return;
  const lost = roots.find((r) => r.missing && query.folder && inside(query.folder, r.path));
  if (!roots.length) {
    const add = h('button', { class: 'primary' }, 'Add folders');
    add.onclick = () => void window.stash.addRoots();
    blank.replaceChildren(
      h('h2', {}, 'Nothing stashed yet'),
      h('p', {}, 'Pick the folders where you keep models, animations, textures, sounds and videos. Your files stay where they are.'),
      add,
    );
  } else if (lost) {
    blank.replaceChildren(...missingFolder(lost));
  } else if (roots.some((r) => r.scanning)) {
    blank.replaceChildren(h('h2', {}, 'Looking through your folders…'));
  } else {
    const elsewhere = query.category !== 'all' && counts.all > 0;
    const clear = h('button', { class: elsewhere ? 'secondary' : 'primary' }, 'Clear search and filters');
    clear.onclick = () => visit({ text: '', category: 'all', folder: '', exts: [] });
    const noun = `${NOUNS[query.category]}s`;
    const show = h('button', { class: 'primary' }, `Show ${plural(counts.all, 'matching file')}`);
    show.onclick = () => sidebar.setCategory('all');
    blank.replaceChildren(
      h('h2', {}, query.text ? `No ${noun} match “${query.text}”` : `No ${noun} here`),
      query.folder ? h('p', {}, `Only looking in “${folderName()}”.`) : '',
      elsewhere ? show : '',
      clear,
    );
  }
}

/** What to say about a library folder that was moved, renamed or deleted, with the two ways out. */
function missingFolder(root: Root): HTMLElement[] {
  const locate = h('button', { class: 'primary' }, 'Locate folder…');
  locate.onclick = () => void window.stash.locateRoot(root.path);
  const remove = h('button', { class: 'secondary' }, 'Remove from library');
  remove.onclick = () => void sidebar.remove(root);
  return [
    h('h2', {}, `Can’t find “${root.name}”`),
    h('p', { class: 'where' }, tidyPath(root.path)),
    h('p', {}, 'It was moved, renamed or deleted, and it isn’t anywhere nearby. If you moved it, show where it is now. Its files are hidden until then.'),
    h('div', { class: 'buttons' }, locate, remove),
  ];
}

/** Folders already known to be missing, so the news is only given once. */
let missing: Set<string> | null = null;
function noticeMissing(roots: Root[]): void {
  const now = new Set(roots.filter((r) => r.missing).map((r) => r.path));
  const fresh = roots.filter((r) => r.missing && missing && !missing.has(r.path));
  missing = now;
  if (!fresh.length) return;
  const [root] = fresh;
  // The file on show can't be opened any more, so don't leave it there looking usable.
  viewer.forget((asset) => fresh.some((r) => inside(asset.path, r.path)));
  toast(fresh.length > 1 ? `Can’t find ${plural(fresh.length, 'library folder')}. They were moved, renamed or deleted.` : `Can’t find “${root.name}”. It was moved, renamed or deleted.`, {
    label: 'Show',
    run: () => sidebar.setFolder(root.path),
  });
}

window.stash.onRelocated(({ from, to }) => {
  const [oldName, newName] = [from, to].map((p) => p.split('/').pop());
  toast(oldName === newName
    ? `“${oldName}” moved to ${tidyPath(to.slice(0, -newName!.length - 1))}. The library moved with it.`
    : `“${oldName}” is now called “${newName}”. The library followed it.`);
  trail.change((place) => (place.folder && inside(place.folder, from) ? { ...place, folder: to + place.folder.slice(from.length) } : place));
  if (trail.now.folder !== query.folder) arrive();
  if (viewer.assets.some((asset) => inside(asset.path, from))) viewer.renamed();
});

window.stash.onChanged(async () => {
  refresh();
  const roots = await window.stash.roots();
  forgetPlaces(roots);
  sidebar.refresh(roots);
  noticeMissing(roots);
});

/** There's no going back to a folder that was taken out of the library. */
function forgetPlaces(roots: Root[]): void {
  trail.change((place) => (!place.folder || roots.some((r) => inside(place.folder, r.path)) ? place : null));
  drawSteps();
}

// ---- hiding the sidebar

const sidebarShown = remembered('sidebar', true);
const drawSidebar = () => document.body.classList.toggle('no-sidebar', !sidebarShown.get());
drawSidebar();
sidebar.onHide = toggleSidebar;
function toggleSidebar(): void {
  // The button that was pressed goes away, so the keyboard moves on to the one that comes instead.
  const pressed = document.activeElement?.closest('#sidebar, .show-sidebar');
  sidebarShown.set(!sidebarShown.get());
  drawSidebar();
  if (pressed) document.querySelector<HTMLElement>(sidebarShown.get() ? '.titlebar .tool' : '.show-sidebar')?.focus();
  tellMenu();
}

// ---- resizing the sidebar

const SIDEBAR_STEP = 16;
/** In pixels, so it stays the same when the window is resized. 0 until it's changed: style.css has the usual width. */
const sidebarWidth = remembered('sidebarWidth', 0);
const sidebarElement = document.getElementById('sidebar')!;
const sidebarEdge = document.getElementById('sidebar-edge')!;
function drawSidebarWidth(): void {
  if (sidebarWidth.get()) document.documentElement.style.setProperty('--sidebar-width', `${sidebarWidth.get()}px`);
}
function setSidebarWidth(width: number): void {
  sidebarWidth.set(Math.max(1, Math.round(width)));
  drawSidebarWidth();
  // style.css has the limits. Remembering the width it allowed means the edge follows the pointer straight back.
  sidebarWidth.set(sidebarElement.offsetWidth);
}
drawSidebarWidth();
/** How far from the edge the pointer took hold, so the edge doesn't jump to it. */
let hold = 0;
sidebarEdge.onpointerdown = (e) => {
  if (e.button !== 0) return;
  sidebarEdge.setPointerCapture(e.pointerId);
  hold = sidebarElement.offsetWidth - e.clientX;
};
sidebarEdge.onpointermove = (e) => sidebarEdge.hasPointerCapture(e.pointerId) && setSidebarWidth(e.clientX + hold);
sidebarEdge.onkeydown = (e) => {
  if (e.key === 'ArrowLeft') setSidebarWidth(sidebarElement.offsetWidth - SIDEBAR_STEP);
  else if (e.key === 'ArrowRight') setSidebarWidth(sidebarElement.offsetWidth + SIDEBAR_STEP);
};

// ---- the menu bar

function find(): void {
  search.focus();
  search.select();
}

/** The menu bar ticks how the files are shown, and dims what there's nothing to use on. */
function tellMenu(): void {
  void window.stash.setMenu({
    list: listView.get(), sidebar: sidebarShown.get(), back: trail.can(-1), forward: trail.can(1), file: !!viewer.asset, fit: viewer.canFit,
    lighting: lightingNow(), lit: viewer.isLit, comparing: viewer.isComparing, compare: viewer.canCompare, add: viewer.canAdd, uneven: viewer.isUneven,
  });
}

const COMMANDS: Record<Command, () => void> = {
  find,
  grid: () => layout.querySelector<HTMLElement>('[aria-label="Grid"]')!.click(),
  list: () => layout.querySelector<HTMLElement>('[aria-label="List"]')!.click(),
  fit: () => viewer.key('f'),
  open: () => void viewer.act('open'),
  reveal: () => void viewer.act('reveal'),
  'show-folder': () => viewer.asset && showFolder(viewer.asset),
  'copy-path': () => void viewer.act('copy-path'),
  compare: () => viewer.toggleCompare(),
  'swap-sides': () => viewer.swapSides(),
  'add-file': () => viewer.addFile(),
  'close-file': () => viewer.closeFile(),
  'even-widths': () => viewer.evenWidths(),
  sidebar: toggleSidebar,
  back: () => step(-1),
  forward: () => step(1),
  help: showHelp,
  ...(Object.fromEntries(LIGHTINGS.map((l) => [`light:${l}`, () => setLighting(l)])) as Record<`light:${Lighting}`, () => void>),
};
window.stash.onCommand((command) => COMMANDS[command]());
onLighting(tellMenu);
tellMenu();

// ---- keyboard

addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
    e.preventDefault();
    return find();
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target as HTMLElement;
  if (e.key === '?' && !target.closest('input[type=search]')) {
    e.preventDefault();
    return showHelp();
  }
  if (target.closest('input[type=search], select, .tree, dialog, .painter') || (e.key === ' ' && target.closest('button'))) return;
  if (viewer.key(e.key)) e.preventDefault();
});

// ---- resizing the preview

const divider = document.getElementById('divider')!;
const widthNow = () => (viewer.isComparing ? compareWidth : viewerWidth);
function setViewerWidth(fraction: number): void {
  widthNow().set(Math.min(0.7, Math.max(0.22, fraction)));
  drawViewerWidth();
}
function drawViewerWidth(): void {
  document.body.style.setProperty('--viewer', `${widthNow().get() * 100}vw`);
}
drawViewerWidth();
divider.onpointerdown = (e) => divider.setPointerCapture(e.pointerId);
divider.onpointermove = (e) => e.buttons && setViewerWidth(1 - e.clientX / innerWidth);
divider.title = 'Drag to resize. Double-click for the usual width.';
divider.ondblclick = () => setViewerWidth(viewer.isComparing ? COMPARE_WIDTH : VIEWER_WIDTH);
divider.onkeydown = (e) => {
  if (e.key === 'ArrowLeft') setViewerWidth(widthNow().get() + 0.02);
  else if (e.key === 'ArrowRight') setViewerWidth(widthNow().get() - 0.02);
};

window.stash.roots().then((roots) => {
  // The folder from last time may have been moved or taken out of the library since.
  if (query.folder && !roots.some((r) => inside(query.folder, r.path))) sidebar.setFolder('');
  else refresh();
  forgetPlaces(roots);
  sidebar.refresh(roots);
  // Folders that were already missing at launch are shown in the sidebar, without news.
  missing = new Set(roots.filter((r) => r.missing).map((r) => r.path));
});
