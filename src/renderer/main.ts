import type { Category, Query, Sort } from '../shared/types.ts';
import { h, icon, number, remembered } from './ui/dom.ts';
import { Grid, LARGEST_CARD, SMALLEST_CARD } from './ui/grid.ts';
import { Sidebar } from './ui/sidebar.ts';
import { Viewer } from './ui/viewer.ts';

const SORTS: [Sort, string][] = [['folder', 'By folder'], ['name', 'By name'], ['newest', 'Newest first'], ['largest', 'Largest first']];
const SEARCH_DELAY_MS = 120;

const cardSize = remembered('cardSize', 128);
const sortSetting = remembered<Sort>('sort', 'folder');
const viewerWidth = remembered('viewerWidth', 0.42);

const query: Query = { text: '', category: 'all', exts: [], folder: '', sort: sortSetting.get() };

const browser = document.getElementById('browser')!;
const sidebar = new Sidebar(document.getElementById('sidebar')!);
const viewer = new Viewer(document.getElementById('viewer')!);
const grid = new Grid(cardSize.get());
grid.onSelect = (asset) => void viewer.show(asset);

// ---- toolbar

const search = h('input', { type: 'search', placeholder: 'Search names and folders', spellcheck: false, aria: { label: 'Search' } });
const sort = h('select', { title: 'Sort', aria: { label: 'Sort' } });
for (const [value, label] of SORTS) sort.append(h('option', { value, selected: value === query.sort }, label));
// The last stretch on the left is the list, wide enough to hit without aiming.
const LIST_STOP = SMALLEST_CARD - 24;
const size = h('input', {
  type: 'range', min: String(LIST_STOP), max: String(LARGEST_CARD), value: String(cardSize.get()),
  title: 'Thumbnail size. All the way left shows a list.', aria: { label: 'Thumbnail size' },
});
const chips = h('div', { class: 'chips', role: 'group', aria: { label: 'File formats' } });
const blank = h('div', { class: 'blank' });
browser.append(
  h('div', { class: 'toolbar' }, h('label', { class: 'search' }, icon('search'), search), sort, size),
  chips,
  h('div', { class: 'results' }, grid.element, blank),
);

let typing: ReturnType<typeof setTimeout> | undefined;
search.oninput = () => {
  clearTimeout(typing);
  typing = setTimeout(() => update({ text: search.value }), SEARCH_DELAY_MS);
};
search.onkeydown = (e) => {
  if (e.key === 'ArrowDown' || e.key === 'Enter') {
    e.preventDefault();
    grid.element.focus();
    grid.select(0);
  } else if (e.key === 'Escape') {
    search.value = '';
    update({ text: '' });
  }
};
sort.onchange = () => {
  sortSetting.set(sort.value as Sort);
  update({ sort: sort.value as Sort });
};
size.oninput = () => {
  cardSize.set(Number(size.value));
  grid.setCellWidth(Number(size.value));
};
size.onchange = () => {
  if (Number(size.value) < SMALLEST_CARD) size.value = String(LIST_STOP);
};

// ---- searching

sidebar.onCategory = (category: Category) => update({ category, exts: [] });
sidebar.onFolder = (folder) => update({ folder });

function update(change: Partial<Query>): void {
  Object.assign(query, change);
  refresh(true);
}

let turn = 0;
async function refresh(fromTop: boolean): Promise<void> {
  const mine = ++turn;
  const [result, roots] = await Promise.all([window.stash.query(query), window.stash.roots()]);
  if (mine !== turn) return;
  sidebar.setCounts(result.counts);
  drawChips(result.exts);
  grid.show(result.ids, fromTop);
  drawBlank(roots.length === 0, result.ids.length === 0, roots.some((r) => r.scanning));
}

function drawChips(exts: [string, number][]): void {
  chips.replaceChildren(
    ...(exts.length > 1 ? exts : []).map(([ext, count]) => {
      const on = query.exts.includes(ext);
      const chip = h('button', { class: 'chip', aria: { pressed: String(on) } }, ext, h('span', { class: 'count' }, number(count)));
      chip.onclick = () => update({ exts: on ? query.exts.filter((e) => e !== ext) : [...query.exts, ext] });
      return chip;
    }),
  );
}

function drawBlank(noFolders: boolean, noResults: boolean, scanning: boolean): void {
  blank.hidden = !noResults;
  grid.element.hidden = noResults;
  if (!noResults) return;
  if (noFolders) {
    const add = h('button', { class: 'primary' }, 'Add folders');
    add.onclick = () => void window.stash.addRoots();
    blank.replaceChildren(
      h('h2', {}, 'Nothing stashed yet'),
      h('p', {}, 'Pick the folders where you keep models, animations, textures and sounds. Your files stay where they are.'),
      add,
    );
  } else if (scanning) {
    blank.replaceChildren(h('h2', {}, 'Looking through your folders…'));
  } else {
    const clear = h('button', { class: 'primary' }, 'Clear search and filters');
    clear.onclick = () => {
      search.value = '';
      Object.assign(query, { text: '', exts: [] });
      sidebar.setFolder('');
      sidebar.setCategory('all');
    };
    blank.replaceChildren(h('h2', {}, 'Nothing matches'), clear);
  }
}

window.stash.onChanged(async () => {
  refresh(false);
  sidebar.refresh(await window.stash.roots());
});

// ---- keyboard

addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
    e.preventDefault();
    search.focus();
    search.select();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target as HTMLElement;
  if (target.closest('input[type=search], select, .tree') || (e.key === ' ' && target.closest('button'))) return;
  if (viewer.key(e.key)) e.preventDefault();
});

// ---- resizing the preview

const divider = document.getElementById('divider')!;
function setViewerWidth(fraction: number): void {
  const width = Math.min(0.7, Math.max(0.22, fraction));
  document.body.style.setProperty('--viewer', `${width * 100}vw`);
  viewerWidth.set(width);
}
setViewerWidth(viewerWidth.get());
divider.onpointerdown = (e) => divider.setPointerCapture(e.pointerId);
divider.onpointermove = (e) => e.buttons && setViewerWidth(1 - e.clientX / innerWidth);
divider.onkeydown = (e) => {
  if (e.key === 'ArrowLeft') setViewerWidth(viewerWidth.get() + 0.02);
  else if (e.key === 'ArrowRight') setViewerWidth(viewerWidth.get() - 0.02);
};

refresh(true);
window.stash.roots().then((roots) => sidebar.refresh(roots));
