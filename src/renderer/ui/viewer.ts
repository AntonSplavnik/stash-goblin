import type { Asset, Command } from '../../shared/types.ts';
import { lightingNow, nextLighting, setLighting } from '../view/lighting.ts';
import { Previews } from '../view/previews.ts';
import type { Shown, View } from '../view/view.ts';
import { Comparison } from './compare.ts';
import { fileSize, folderOf, h, tool } from './dom.ts';
import { explainFailure } from './problem.ts';
import { onRightClick, steer } from './steer.ts';
import { welcomeTips } from './tips.ts';
import { toast } from './toast.ts';

/** Holding an arrow key flies past many assets, so wait for a pause before loading one. */
const SETTLE_MS = 70;
const SPINNER_MS = 250;

/** The right-hand panel: one large, interactive preview of the selected asset. */
export class Viewer {
  /** Another file is on show, or none, or the preview has finished loading. */
  onShow: () => void = () => {};
  /** The folder that the file on show is in was asked for. */
  onFolder: (asset: Asset) => void = () => {};
  private name = h('h1');
  /** Where the file is, which is also the way to the files next to it. */
  private path = h('button', { class: 'path' });
  private screen = h('div', {
    class: 'screen', role: 'application', tabIndex: 0,
    aria: { label: 'Preview. Arrow keys turn or move it, plus and minus zoom.' },
  });
  /** The preview and any panel that opens over it. */
  private stage = h('div', { class: 'stage' }, this.screen);
  private message = h('div', { class: 'message', role: 'status' });
  /** Play button, scrubber and time, for animations, sounds and videos. */
  private bar = h('div', { class: 'bar' });
  private details = h('dl', { class: 'details' });
  private note = h('p', { class: 'note' });
  private warning = h('p', { class: 'warning' });
  /** Settings and details under the preview. */
  private inspector = h('div', { class: 'inspector' });
  private compareButton = tool('compare', 'Compare with another file', () => this.toggleCompare(), '⇧⌘C');
  private actions = this.fileActions();
  private previews = new Previews();
  private view: View | null = null;
  private shown: Asset | null = null;
  /** What was found out about the file on show. Null until its preview is ready. */
  private facts: Shown | null = null;
  private comparison: Comparison;
  /** The parts of the single preview, which a comparison takes the place of. */
  private single: HTMLElement[];
  private parent: HTMLElement;
  private turn = 0;

  constructor(parent: HTMLElement) {
    this.parent = parent;
    this.screen.append(this.message);
    this.path.onclick = () => this.shown && this.onFolder(this.shown);
    this.screen.onkeydown = (e) => void steer(this.view, e);
    onRightClick(this.screen, () => void this.menu());
    this.single = [
      h('header', { class: 'title' }, h('div', { class: 'names' }, this.name, this.path), this.actions),
      this.stage, this.bar, this.inspector,
    ];
    parent.append(...this.single);
    this.comparison = new Comparison(this.previews);
    this.comparison.onChange = () => this.onShow();
    this.comparison.onFolder = (asset) => this.onFolder(asset);
    this.comparison.onDone = () => this.toggleCompare();
    new ResizeObserver(() => this.resize()).observe(this.screen);
    const loop = (now: number) => {
      if (this.comparison.isOpen) this.comparison.tick(now);
      else this.view?.tick(now);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    this.show(null);
  }

  async show(asset: Asset | null): Promise<void> {
    if (this.comparison.isOpen) {
      if (asset) return this.comparison.show(asset);
      this.endCompare();
    }
    const turn = ++this.turn;
    const current = () => turn === this.turn;
    this.shown = asset;
    this.facts = null;
    this.actions.hidden = !asset;
    this.compareButton.disabled = true;
    this.title(asset);
    this.onShow();
    if (!asset) {
      this.use(null);
      this.say(welcomeTips());
      this.inspector.hidden = true;
      return;
    }

    let waiting = 'Loading…';
    const spinner = setTimeout(() => current() && this.say(waiting, true), SPINNER_MS);
    this.previews.videos.onConvert = () => {
      this.say((waiting = 'Converting for the preview…'), true);
      // That can take a while, so what's left of the last video goes first.
      this.showControls(false);
      this.inspector.hidden = true;
    };
    await new Promise((r) => setTimeout(r, SETTLE_MS));
    if (!current()) return clearTimeout(spinner);
    const view = this.previews.for(asset);
    if (view !== this.view) this.use(view);
    try {
      const shown = await view.show(asset, current);
      if (!shown || !current()) return;
      this.say('');
      this.screen.classList.remove('empty');
      this.facts = shown;
      this.compareButton.disabled = false;
      this.describe(asset, shown);
      this.showControls(true);
      this.onShow();
    } catch (e) {
      if (!current()) return;
      console.warn('Preview failed', asset.path, e);
      const problem = await explainFailure(asset, e, 'Use Open, at the top.');
      if (!current()) return;
      view.clear();
      this.showControls(false);
      this.screen.classList.add('empty');
      this.say(problem);
      this.describe(asset, { details: [] });
      this.onShow();
    } finally {
      clearTimeout(spinner);
    }
  }

  /** Whether there's a preview that can be fitted in view. */
  get canFit(): boolean {
    if (this.comparison.isOpen) return this.comparison.canFit;
    return !!this.shown && !!this.view?.frame && !this.screen.classList.contains('empty');
  }

  /** Whether there's a model on show for the lighting to fall on. */
  get isLit(): boolean {
    return this.comparison.isOpen ? this.comparison.isLit : this.view === this.previews.models && this.canFit;
  }

  /** The file on show. In a comparison, the one that the next selected file replaces. */
  get asset(): Asset | null {
    return this.comparison.isOpen ? this.comparison.asset : this.shown;
  }

  /** The file that should be selected in the list. Null leaves the selection as it is. */
  get selected(): Asset | null {
    return this.comparison.isOpen ? this.comparison.selected : this.shown;
  }

  /** Every file on show: one, several in a comparison, or none. */
  get assets(): Asset[] {
    return this.comparison.isOpen ? this.comparison.assets : this.shown ? [this.shown] : [];
  }

  /** The files that stay in a comparison while others are selected. */
  get held(): Asset[] {
    return this.comparison.isOpen ? this.comparison.held : [];
  }

  get isComparing(): boolean {
    return this.comparison.isOpen;
  }

  /** Whether there's a preview that another one can be put next to. */
  get canCompare(): boolean {
    return !!this.shown && !!this.facts;
  }

  /** Puts another file next to the one on show, or goes back to one. */
  toggleCompare(): void {
    if (this.comparison.isOpen) {
      const { asset } = this.comparison;
      const kept = this.endCompare();
      if (asset && kept) {
        this.shown = asset;
        this.facts = kept;
        this.use(this.previews.for(asset));
        this.screen.classList.remove('empty');
        this.say('');
        this.actions.hidden = false;
        this.compareButton.disabled = false;
        this.title(asset);
        this.describe(asset, kept);
        this.showControls(true);
        this.onShow();
      } else void this.show(asset);
    } else if (this.shown && this.facts) {
      // The comparison has it now, so it's not this one's to clear any more.
      this.view?.tools.remove();
      this.view = null;
      for (const part of this.single) part.remove();
      this.parent.append(this.comparison.element);
      this.comparison.open(this.shown, this.facts);
    } else return;
    // The button that was pressed is gone, so the keyboard carries on in the preview.
    if (document.activeElement === document.body) this.parent.querySelector<HTMLElement>('.screen')?.focus();
  }

  swapSides(): void {
    this.comparison.swap();
  }

  /** Whether another file fits next to the ones on show. */
  get canAdd(): boolean {
    return this.comparison.isOpen ? this.comparison.canAdd : this.canCompare;
  }

  get isUneven(): boolean {
    return this.comparison.isUneven;
  }

  /** Makes room for another file, which starts a comparison if there isn't one. */
  addFile(): void {
    if (this.comparison.isOpen) this.comparison.add();
    else this.toggleCompare();
  }

  /** Takes a file out of the comparison: this one, or the one that the next selected file would replace. */
  closeFile(id?: number): void {
    if (!this.comparison.isOpen) return;
    if (id === undefined) this.comparison.closeSide();
    else this.comparison.remove(id);
  }

  evenWidths(): void {
    this.comparison.makeEven();
  }

  /** What can be done with the file on show, on a right-click. */
  private async menu(): Promise<void> {
    const { shown } = this;
    if (!shown) return;
    const chosen = await window.stash.menu(shown.id, [[
      ...(this.canFit ? [{ id: 'fit', label: 'Fit in View' }] : []),
      ...(this.canCompare ? [{ id: 'compare', label: 'Compare with Another File' }] : []),
      { id: 'folder', label: 'Show in Enclosing Folder' },
    ]]);
    if (this.shown !== shown || this.comparison.isOpen) return;
    if (chosen === 'fit') this.view?.frame?.();
    else if (chosen === 'compare') this.toggleCompare();
    else if (chosen === 'folder') this.onFolder(shown);
  }

  /** Takes files off that can't be reached any more, so they aren't left there looking usable. */
  forget(gone: (asset: Asset) => boolean): void {
    if (this.assets.some(gone) && !(this.comparison.isOpen && this.comparison.forget(gone))) void this.show(null);
  }

  /** Brings the single preview back, still without a file. Returns the details of the one that's loaded, or null if it's not the right one. */
  private endCompare(): Shown | null {
    const kept = this.comparison.close();
    this.parent.append(...this.single);
    if (!kept) this.use(null);
    return kept;
  }

  /** The file on show is somewhere else now, because its folder moved. The preview stays as it is. */
  async renamed(): Promise<void> {
    if (this.comparison.isOpen) await this.comparison.renamed();
    const { shown } = this;
    const [latest] = shown ? await window.stash.assets([shown.id]) : [];
    if (!latest || this.shown !== shown) return;
    this.shown = latest;
    this.title(latest);
  }

  private title(asset: Asset | null): void {
    this.name.textContent = asset?.name ?? '';
    this.name.title = asset?.name ?? '';
    // The marks stop the browser from moving the leading slash when it shortens the start of the path.
    this.path.textContent = asset ? `\u200e${folderOf(asset.path)}\u200e` : '';
    this.path.title = asset ? `${asset.path}\nShow the other files in this folder (⌘R)` : '';
    this.path.setAttribute('aria-label', asset ? `In ${folderOf(asset.path)}. Show the other files in this folder` : '');
  }

  /** Returns true if the key did something. */
  key(key: string): boolean {
    if (key === 'l' && this.isLit) {
      setLighting(nextLighting());
      toast(`Lighting: ${lightingNow()}`);
      return true;
    }
    if (this.comparison.isOpen) return this.comparison.key(key);
    if (key === ' ' && this.view?.togglePlay) this.view.togglePlay();
    else if (key === 'f' && this.view?.frame) this.view.frame();
    else if ((key === ',' || key === '.') && this.view?.step) this.view.step(key === '.' ? 1 : -1);
    else return false;
    return true;
  }

  /** What the file is, as a grid of labels and values, with anything worth a warning under it. */
  private describe(asset: Asset, { details, note, warning }: Shown): void {
    const rows: [string, string][] = [['Format', asset.ext.toUpperCase()], ['File size', fileSize(asset.size)], ...details];
    this.details.replaceChildren(...rows.map(([label, value]) => h('div', {}, h('dt', {}, label), h('dd', {}, value))));
    this.note.textContent = note ?? '';
    this.warning.textContent = warning ?? '';
    this.inspector.hidden = false;
  }

  /** The buttons in the header, as in Quick Look: open it, find it, or copy where it is. */
  private fileActions(): HTMLElement {
    const open = h('button', { class: 'button', title: 'Open in the default app (⌘O)' }, 'Open');
    open.onclick = () => void this.act('open');
    return h('div', { class: 'actions' },
      this.compareButton,
      open,
      tool('folder', 'Show in Finder', () => void this.act('reveal'), '⇧⌘R'),
      tool('copy', 'Copy path', () => void this.act('copy-path'), '⌥⌘C'));
  }

  /** Does something with the file on show, from its buttons or the menu bar. */
  async act(action: Extract<Command, 'open' | 'reveal' | 'copy-path'>): Promise<void> {
    const shown = this.asset;
    if (!shown) return;
    if (action === 'open') return window.stash.open(shown.id);
    if (action === 'reveal') return window.stash.reveal(shown.id);
    await window.stash.copyPath(shown.id);
    toast('Path copied');
  }

  private use(view: View | null): void {
    this.view?.clear();
    this.view?.tools.remove();
    this.view = view;
    this.previews.mount(this.screen, view);
    this.screen.classList.toggle('empty', true);
    if (view) this.screen.append(view.tools);
    this.stage.replaceChildren(this.screen, ...(view?.panel ? [view.panel] : []));
    this.bar.replaceChildren(view?.transport ?? '');
    this.inspector.replaceChildren(view?.options ?? '', this.details, this.note, this.warning);
    this.showControls(false);
    this.resize();
  }

  /** The controls only make sense once something is on show. */
  private showControls(on: boolean): void {
    const { view } = this;
    if (view) view.tools.hidden = !on;
    if (view?.options) view.options.hidden = !on;
    this.bar.hidden = !on;
  }

  private say(text: string | HTMLElement, busy = false): void {
    this.message.replaceChildren(text);
    this.message.classList.toggle('busy', busy);
    this.message.hidden = !text;
  }

  private resize(): void {
    if (!this.screen.clientWidth) return;
    this.previews.resize(this.screen, this.view);
    // Resizing clears the canvas, so draw again before the browser paints it blank.
    this.view?.tick(performance.now());
  }
}
