import { type Appearance, type Category, type Folder, type QueryResult, type Root } from '../../shared/types.ts';
import { h, icon, type IconName, inside, number, remembered, tool } from './dom.ts';
import { helpButton } from './tips.ts';
import { toast } from './toast.ts';

const CATEGORIES: [Category, string, IconName][] = [
  ['all', 'Everything', 'all'],
  ['model', 'Models', 'model'],
  ['animation', 'Animations', 'animation'],
  ['texture', 'Textures', 'texture'],
  ['audio', 'Sounds', 'audio'],
  ['video', 'Videos', 'video'],
];

const openFolders = remembered<string[]>('openFolders', []);

/** The left column: asset types on top, the folder tree below. */
export class Sidebar {
  onCategory: (category: Category) => void = () => {};
  onFolder: (path: string) => void = () => {};
  /** The button in its title bar was pressed. */
  onHide: () => void = () => {};
  private categories = new Map<Category, { button: HTMLButtonElement; count: HTMLElement }>();
  private tree = h('div', { class: 'tree', role: 'tree', aria: { label: 'Library folders' } });
  private open = new Set<string>(openFolders.get());
  private folder: string;
  private drawing = 0;

  /** Starts with a type and a folder chosen, without reporting them. */
  constructor(parent: HTMLElement, chosen: Category, folder: string) {
    this.folder = folder;
    const nav = h('nav', { aria: { label: 'Asset types' } });
    for (const [category, label, name] of CATEGORIES) {
      const count = h('span', { class: 'count' });
      const button = h('button', { class: 'row', aria: { pressed: String(category === chosen) } }, icon(name), h('span', { class: 'label' }, label), count);
      button.dataset.kind = category;
      button.onclick = () => this.setCategory(category);
      this.categories.set(category, { button, count });
      nav.append(button);
    }
    const add = h('button', { class: 'add' }, icon('plus'), 'Add folders');
    add.onclick = () => void window.stash.addRoots();
    const rescan = h('button', { class: 'small', title: 'Check all folders for changes', aria: { label: 'Check all folders for changes' } }, icon('refresh'));
    rescan.onclick = () => void window.stash.rescan();
    const hide = tool('sidebar', 'Hide sidebar', () => this.onHide(), '⌃⌘S');
    parent.append(h('div', { class: 'titlebar' }, hide), nav, h('div', { class: 'heading' }, h('h2', {}, 'Library'), rescan), this.tree,
      h('div', { class: 'bottom' }, add, appearanceMenu(), helpButton()));
  }

  setCategory(category: Category): void {
    this.markCategory(category);
    this.onCategory(category);
  }

  private markCategory(category: Category): void {
    for (const [name, { button }] of this.categories) button.setAttribute('aria-pressed', String(name === category));
  }

  setCounts(counts: QueryResult['counts']): void {
    for (const [category, { count }] of this.categories) count.textContent = number(counts[category]);
  }

  setFolder(path: string): void {
    this.markFolder(path);
    this.onFolder(path);
  }

  private markFolder(path: string): void {
    this.folder = path;
    for (const row of this.tree.querySelectorAll<HTMLElement>('.row')) {
      row.setAttribute('aria-selected', String(row.dataset.path === path));
    }
  }

  /** Shows what's chosen without reporting it, with the folder in sight in the tree. */
  async show(category: Category, folder: string): Promise<void> {
    this.markCategory(category);
    this.markFolder(folder);
    const roots = await window.stash.roots();
    const root = roots.find((r) => inside(folder, r.path));
    const before = this.open.size;
    for (let above = folder; root && above !== root.path; ) {
      above = above.slice(0, above.lastIndexOf('/'));
      this.open.add(above);
    }
    if (this.open.size > before) {
      openFolders.set([...this.open]);
      await this.refresh(roots);
    }
    if (this.folder === folder) this.tree.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  /** Takes a folder out of the library, with Undo. */
  async remove(root: Root): Promise<void> {
    await window.stash.removeRoot(root.path);
    if (inside(this.folder, root.path)) this.setFolder('');
    toast(`Removed “${root.name}” from the library. Your files are untouched.`, { label: 'Undo', run: () => void window.stash.undoRemoveRoot() });
  }

  async refresh(roots: Root[]): Promise<void> {
    const turn = ++this.drawing;
    const rows = await Promise.all(roots.map((root) => this.branch(root, 0, root)));
    // A newer refresh may have started while the folders were loading.
    if (turn !== this.drawing) return;
    // New rows lose the scroll position and the keyboard's place, so both are put back.
    const top = this.tree.scrollTop;
    const focused = this.tree.querySelector<HTMLElement>('.row:focus');
    const ring = focused?.matches(':focus-visible');
    this.tree.replaceChildren(...(roots.length ? [this.everyFolder()] : []), ...rows.flat());
    if (focused) {
      const row = [...this.tree.querySelectorAll<HTMLElement>('.row')].find((r) => r.dataset.path === focused.dataset.path);
      row?.focus({ preventScroll: true, focusVisible: ring } as FocusOptions);
    }
    this.tree.scrollTop = top;
  }

  private everyFolder(): HTMLElement {
    const row = h('div', { class: 'row', role: 'treeitem', tabIndex: 0, aria: { selected: String(!this.folder), level: '1' } },
      h('span', { class: 'arrow none' }), icon('all'), h('span', { class: 'label' }, 'All folders'));
    row.dataset.path = '';
    row.style.paddingLeft = '6px';
    row.onclick = () => this.setFolder('');
    row.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') row.click();
      else if (e.key === 'ArrowDown') (row.nextElementSibling as HTMLElement | null)?.focus();
      else return;
      e.preventDefault();
    };
    return row;
  }

  private async branch(folder: Folder, depth: number, root?: Root): Promise<HTMLElement[]> {
    const isOpen = this.open.has(folder.path) && folder.hasChildren;
    const arrow = h('span', { class: `arrow${folder.hasChildren ? '' : ' none'}` }, icon('chevron'));
    const row = h('div', {
      class: `row${root ? ' root' : ''}`, role: 'treeitem', tabIndex: 0, title: folder.path,
      aria: { selected: String(folder.path === this.folder), level: String(depth + 1) },
    }, arrow, icon('folder'), h('span', { class: 'label' }, folder.name));
    row.dataset.path = folder.path;
    row.style.paddingLeft = `${6 + depth * 14}px`;
    if (folder.hasChildren) row.setAttribute('aria-expanded', String(isOpen));
    if (root?.scanning) row.classList.add('scanning');
    const away = root?.missing ? 'missing' : root?.offline ? 'offline' : '';
    row.append(h('span', { class: `count${away ? ' away' : ''}` }, away || number(folder.count)));
    if (root?.missing) row.title = `Can’t find ${folder.path}. Click for ways to fix this.`;
    else if (root?.offline) row.title = `${folder.path} is on a drive that isn’t connected`;
    if (root) {
      const remove = h('button', {
        class: 'remove', title: 'Remove from library (your files stay where they are)', aria: { label: `Remove ${folder.name} from library` },
      }, icon('close'));
      remove.onclick = (e) => {
        e.stopPropagation();
        this.remove(root);
      };
      row.append(remove);
    }

    const flip = async (open: boolean) => {
      if (open) this.open.add(folder.path);
      else this.open.delete(folder.path);
      openFolders.set([...this.open]);
      this.refresh(await window.stash.roots());
    };
    arrow.onclick = (e) => {
      e.stopPropagation();
      if (folder.hasChildren) flip(!isOpen);
    };
    row.onclick = () => this.setFolder(folder.path);
    row.ondblclick = () => folder.hasChildren && flip(!isOpen);
    row.onkeydown = (e) => {
      if (e.target !== row) return;
      if (e.key === 'Enter' || e.key === ' ') row.click();
      else if (e.key === 'ArrowRight' && folder.hasChildren && !isOpen) flip(true);
      else if (e.key === 'ArrowLeft' && isOpen) flip(false);
      else if (e.key === 'ArrowDown') (row.nextElementSibling as HTMLElement | null)?.focus();
      else if (e.key === 'ArrowUp') (row.previousElementSibling as HTMLElement | null)?.focus();
      else return;
      e.preventDefault();
    };

    if (!isOpen) return [row];
    const children = await window.stash.children(folder.path);
    const nested = await Promise.all(children.map((child) => this.branch(child, depth + 1)));
    return [row, ...nested.flat()];
  }
}

const LOOKS: [Appearance, string, IconName][] = [['system', 'Same as macOS', 'appearance'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']];

/** Light, dark or as macOS is set, also under View, Appearance in the menu bar. A native menu behind an icon. */
function appearanceMenu(): HTMLElement {
  const select = h('select', { aria: { label: 'Appearance' } });
  for (const [value, label] of LOOKS) select.append(h('option', { value }, label));
  const button = h('label', { class: 'small menu' }, select);
  const show = (appearance: Appearance) => {
    const [, label, name] = LOOKS.find(([value]) => value === appearance) ?? LOOKS[0];
    select.value = appearance;
    button.title = `Appearance: ${label}`;
    button.replaceChildren(icon(name), select);
  };
  select.onchange = () => void window.stash.setAppearance(select.value as Appearance);
  window.stash.theme().then(({ appearance }) => show(appearance));
  window.stash.onTheme(({ appearance }) => show(appearance));
  return button;
}
