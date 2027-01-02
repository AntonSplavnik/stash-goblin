import { type Asset, THUMB_FAILED, THUMB_READY, type ThumbUpdate } from '../../shared/types.ts';
import { fileSize, h, icon, type IconName } from './dom.ts';

const GAP = 10;
const PADDING = 16;
/** Room above the first row for its focus ring. */
const TOP = 2;
const LABEL_HEIGHT = 52;
const LIST_ROW = 34;
/** Card widths for the size slider. */
export const SMALLEST_CARD = 84;
export const LARGEST_CARD = 260;
/** Rows kept ready above and below the visible ones. */
const SPARE_ROWS = 2;

interface Card {
  element: HTMLElement;
  shot: HTMLElement;
  name: HTMLElement;
  ext: HTMLElement;
  info: HTMLElement;
  folder: HTMLElement;
  bytes: HTMLElement;
  id: number;
  /** What the card currently shows, to avoid redrawing it for nothing. */
  state: string;
}

/** A scrolling grid or list that only ever builds the cards on screen, however many assets there are. */
export class Grid {
  readonly element: HTMLElement;
  onSelect: (asset: Asset | null) => void = () => {};
  /** A file was Command-clicked, to put it next to the one that's selected. If this returns true, it's selected right after. */
  onAdd: (asset: Asset) => boolean = () => true;
  /** A file was right-clicked. That doesn't select it, as in Finder, so its menu can say what to do with it and the selected one. */
  onMenu: (asset: Asset) => Promise<void> = async () => {};
  /** A file was double-clicked. */
  onOpen: (id: number) => void = () => {};
  private sheet = h('div', { class: 'sheet' });
  private ids: number[] = [];
  private assets = new Map<number, Asset>();
  private cards = new Map<number, Card>();
  private spare: Card[] = [];
  private cellWidth: number;
  private list: boolean;
  private columns = 1;
  private selected = -1;
  private selectedId = 0;
  /** The files that stay on show in a comparison while others are selected. */
  private held = new Set<number>();
  private frame = 0;
  private lastWanted = '';

  constructor(cellWidth: number, list: boolean) {
    this.cellWidth = cellWidth;
    this.list = list;
    this.element = h('div', { class: 'grid', tabIndex: 0, role: 'listbox', aria: { label: 'Files' } }, this.sheet);
    this.element.addEventListener('scroll', () => this.schedule(), { passive: true });
    this.element.addEventListener('keydown', (e) => this.key(e));
    new ResizeObserver(() => this.layout()).observe(this.element);
    window.stash.onThumb((update) => this.thumb(update));
  }

  setCellWidth(width: number): void {
    this.relayout(() => (this.cellWidth = width));
  }

  /** Shows the files as rows instead of cards. */
  setList(list: boolean): void {
    this.relayout(() => (this.list = list));
  }

  private relayout(change: () => void): void {
    // Stay at the same place in the library while the rows change size around it.
    const top = Math.floor(this.element.scrollTop / this.rowHeight) * this.columns;
    change();
    this.layout();
    this.element.scrollTop = Math.floor(top / this.columns) * this.rowHeight;
    this.reveal();
    this.draw();
  }

  private get isList(): boolean {
    return this.list;
  }

  /** The first file in view, counted from the start. It says where the list is scrolled to, whatever size the files have. */
  get top(): number {
    return Math.round(this.element.scrollTop / this.rowHeight) * this.columns;
  }

  /** Shows a new list, scrolled to `top` if that's given. The selection stays on the same asset if it's still there. */
  show(ids: number[], top?: number): void {
    this.ids = ids;
    this.assets.clear();
    // A file may need a new thumbnail even though it's the same file as before.
    this.lastWanted = '';
    this.selected = this.selectedId ? ids.indexOf(this.selectedId) : -1;
    if (top !== undefined) this.element.scrollTop = 0;
    this.layout();
    if (!top) return;
    this.element.scrollTop = Math.floor(top / this.columns) * this.rowHeight;
    this.draw();
  }

  /** Brings a file into view, in the middle if it isn't already, and selects it if that's asked. */
  find(id: number, select: boolean): void {
    const index = this.ids.indexOf(id);
    if (index < 0) return;
    const view = this.element;
    const top = Math.floor(index / this.columns) * this.rowHeight;
    if (top < view.scrollTop || top + this.rowHeight > view.scrollTop + view.clientHeight) view.scrollTop = top - (view.clientHeight - this.rowHeight) / 2;
    if (select) this.select(index);
    else this.draw();
  }

  select(index: number): void {
    if (index < 0 || index >= this.ids.length) return;
    this.selected = index;
    this.selectedId = this.ids[index];
    this.element.setAttribute('aria-activedescendant', `file-${this.selectedId}`);
    this.reveal();
    this.draw();
    const asset = this.assets.get(this.selectedId);
    if (asset) this.onSelect(asset);
    else window.stash.assets([this.selectedId]).then(([a]) => a?.id === this.selectedId && this.onSelect(a));
  }

  /** Shows which files are in the preview, without opening or scrolling to them. */
  mark(selected: number, held: number[]): void {
    if ((!selected || selected === this.selectedId) && held.length === this.held.size && held.every((id) => this.held.has(id))) return;
    this.held = new Set(held);
    if (selected && selected !== this.selectedId) {
      this.selectedId = selected;
      this.selected = this.ids.indexOf(selected);
      if (this.selected >= 0) this.element.setAttribute('aria-activedescendant', `file-${selected}`);
      else this.element.removeAttribute('aria-activedescendant');
    }
    this.draw();
  }

  private get rowHeight(): number {
    return this.isList ? LIST_ROW : this.size + LABEL_HEIGHT + GAP;
  }

  private get size(): number {
    const width = this.element.clientWidth - PADDING * 2;
    return Math.floor((width - GAP * (this.columns - 1)) / this.columns);
  }

  private layout(): void {
    const width = this.element.clientWidth - PADDING * 2;
    if (width <= 0) return;
    this.element.classList.toggle('list', this.isList);
    this.columns = this.isList ? 1 : Math.max(1, Math.floor((width + GAP) / (this.cellWidth + GAP)));
    this.sheet.style.height = `${Math.ceil(this.ids.length / this.columns) * this.rowHeight + PADDING}px`;
    this.draw();
  }

  private schedule(): void {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw(): void {
    const { rowHeight, size, columns } = this;
    const top = this.element.scrollTop;
    const height = this.element.clientHeight;
    const firstRow = Math.floor(top / rowHeight);
    const lastRow = Math.floor((top + height) / rowHeight);
    const from = Math.max(0, (firstRow - SPARE_ROWS) * columns);
    const to = Math.min(this.ids.length, (lastRow + SPARE_ROWS + 1) * columns);

    const needed = new Set(this.ids.slice(from, to));
    for (const [id, card] of this.cards) {
      if (needed.has(id)) continue;
      this.cards.delete(id);
      card.element.remove();
      this.spare.push(card);
    }
    const unknown: number[] = [];
    for (let i = from; i < to; i++) {
      const id = this.ids[i];
      let card = this.cards.get(id);
      if (!card) {
        card = this.spare.pop() ?? this.build();
        card.id = id;
        card.element.id = `file-${id}`;
        card.state = '';
        this.cards.set(id, card);
        this.sheet.append(card.element);
      }
      const x = PADDING + (i % columns) * (size + GAP);
      const y = Math.floor(i / columns) * rowHeight + TOP;
      const height = this.isList ? LIST_ROW : size + LABEL_HEIGHT;
      card.element.style.cssText = `width:${size}px;height:${height}px;transform:translate(${x}px,${y}px)`;
      card.shot.style.height = this.isList ? '' : `${size}px`;
      card.element.setAttribute('aria-selected', String(i === this.selected));
      card.element.classList.toggle('held', this.held.has(id));
      if (this.held.has(id)) card.element.setAttribute('aria-description', 'In the comparison');
      else card.element.removeAttribute('aria-description');
      card.element.classList.toggle('odd', this.isList && i % 2 === 1);
      const asset = this.assets.get(id);
      if (asset) this.fill(card, asset);
      else unknown.push(id);
    }
    if (unknown.length) this.fetch(unknown);
    else this.wantThumbs(firstRow * columns, (lastRow + 1) * columns);
  }

  private async fetch(ids: number[]): Promise<void> {
    const list = this.ids;
    const assets = await window.stash.assets(ids);
    // The list may have changed while we waited.
    if (list !== this.ids) return;
    for (const asset of assets) this.assets.set(asset.id, asset);
    if (assets.length) this.schedule();
  }

  /** Asks for missing thumbnails, with the ones on screen first. */
  private wantThumbs(from: number, to: number): void {
    const visible = this.ids.slice(Math.max(0, from), to);
    const around = [...this.cards.keys()].filter((id) => !visible.includes(id));
    const wanted = [...visible, ...around].filter((id) => this.assets.get(id)?.thumb === 0);
    const summary = wanted.join();
    if (summary === this.lastWanted) return;
    this.lastWanted = summary;
    window.stash.wantThumbs(wanted);
  }

  private thumb({ id, thumb, info }: ThumbUpdate): void {
    const asset = this.assets.get(id);
    if (!asset) return;
    asset.thumb = thumb;
    asset.info = info;
    const card = this.cards.get(id);
    if (card) this.fill(card, asset, true);
  }

  private build(): Card {
    const shot = h('div', { class: 'shot' });
    const name = h('span', { class: 'name' });
    const ext = h('span', { class: 'ext' });
    const info = h('span', { class: 'info' });
    // The folder and file size only show in the list, where there's room for them.
    const folder = h('span', { class: 'folder' });
    const bytes = h('span', { class: 'bytes' });
    const element = h('div', { class: 'card', role: 'option', draggable: true }, shot, name, h('span', { class: 'meta' }, folder, ext, info, bytes));
    const card: Card = { element, shot, name, ext, info, folder, bytes, id: 0, state: '' };
    element.onmousedown = (e) => {
      // Control-click is the other way to right-click.
      if (e.button !== 0 || e.ctrlKey) return;
      const asset = this.assets.get(card.id);
      if (e.metaKey && asset && !this.onAdd(asset)) return;
      this.select(this.ids.indexOf(card.id));
    };
    element.ondblclick = () => this.onOpen(card.id);
    element.oncontextmenu = async () => {
      const asset = this.assets.get(card.id);
      if (!asset) return;
      element.classList.add('aimed');
      await this.onMenu(asset);
      element.classList.remove('aimed');
    };
    element.ondragstart = (e) => {
      // Hand over to the system, so the real file can be dropped into other apps.
      e.preventDefault();
      window.stash.drag(card.id);
    };
    return card;
  }

  /** `arrived`: the thumbnail was just made, while the card is on screen, so it fades in. */
  private fill(card: Card, asset: Asset, arrived = false): void {
    const state = `${asset.key} ${asset.thumb} ${asset.info}`;
    if (card.state === state) return;
    card.state = state;
    const category: IconName = asset.kind === 'model' && !asset.mesh ? 'animation' : asset.kind;
    card.element.dataset.kind = category;
    card.element.title = asset.name;
    // An invisible space after each separator lets long names wrap where a person would break them.
    card.name.textContent = asset.name.slice(0, asset.name.length - asset.ext.length - 1).replace(/[_\-.]/g, '$&\u200b');
    card.ext.textContent = asset.ext;
    card.info.textContent = asset.info;
    card.element.classList.toggle('failed', asset.thumb === THUMB_FAILED);
    card.folder.textContent = asset.path.split('/').slice(-3, -1).join('/');
    card.bytes.textContent = fileSize(asset.size);
    if (asset.thumb === THUMB_READY && category === 'audio') {
      // A waveform is only a shape, so paint it in the sound colour of the current look.
      const wave = h('div', { class: arrived ? 'wave arrive' : 'wave' });
      wave.style.setProperty('--picture', `url("stash://thumb/${asset.key}")`);
      card.shot.replaceChildren(wave);
    } else if (asset.thumb === THUMB_READY) {
      const image = h('img', { alt: '', draggable: false });
      image.src = `stash://thumb/${asset.key}`;
      if (!arrived) card.shot.replaceChildren(image);
      else {
        // Swap only once the picture is ready, so the fade shows the picture and not an empty box. The card may show
        // another file by then.
        image.classList.add('arrive');
        void image.decode().catch(() => {}).then(() => {
          if (card.state === state) card.shot.replaceChildren(image);
        });
      }
    } else {
      const placeholder = h('div', { class: 'placeholder' }, icon(category));
      if (asset.thumb === THUMB_FAILED) placeholder.append(asset.info || 'No preview');
      else placeholder.classList.add('waiting');
      card.shot.replaceChildren(placeholder);
    }
  }

  private reveal(): void {
    if (this.selected < 0) return;
    const top = Math.floor(this.selected / this.columns) * this.rowHeight;
    const bottom = top + this.rowHeight + TOP;
    const view = this.element;
    if (top < view.scrollTop) view.scrollTop = top;
    else if (bottom > view.scrollTop + view.clientHeight) view.scrollTop = bottom - view.clientHeight;
  }

  private key(e: KeyboardEvent): void {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const page = Math.max(1, Math.floor(this.element.clientHeight / this.rowHeight)) * this.columns;
    const steps: Record<string, number> = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: -this.columns, ArrowDown: this.columns, PageUp: -page, PageDown: page,
    };
    const last = this.ids.length - 1;
    let target: number;
    if (e.key === 'Home') target = 0;
    else if (e.key === 'End') target = last;
    else if (steps[e.key]) {
      target = this.selected < 0 ? 0 : this.selected + steps[e.key];
      // Moving down from the second-to-last row should still reach a shorter last row.
      if (target > last && Math.floor(this.selected / this.columns) < Math.floor(last / this.columns)) target = last;
    } else return;
    e.preventDefault();
    this.select(target);
  }
}
