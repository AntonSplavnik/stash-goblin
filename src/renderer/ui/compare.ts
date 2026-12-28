import { Vector3, type WebGLRenderer } from 'three';
import { PICTURE_ONLY } from '../../shared/formats.ts';
import type { Asset } from '../../shared/types.ts';
import { onLighting } from '../view/lighting.ts';
import { lightingMenu, ModelView, type Place, SHADING, SHADING_ICONS, showGrid } from '../view/model.ts';
import type { Shown } from '../view/view.ts';
import { compareDetails, sizeText } from './differences.ts';
import { choice, divider, fileSize, h, icon, type IconName, remembered, tool, toolToggle } from './dom.ts';
import { explainFailure } from './problem.ts';
import { onRightClick, steer } from './steer.ts';

const SETTLE_MS = 70;
const SPINNER_MS = 250;

/** Turning or zooming one model does the same to the others. */
const linked = remembered('compareLinked', true);
/** All models are drawn at the same scale, standing on the same floor, instead of each filling its side. */
const sameScale = remembered('compareSameScale', false);

/** Whether the file has a 3D preview. Blender files only have a picture. */
export const canCompare = (asset: Asset | null): asset is Asset => asset?.kind === 'model' && !PICTURE_ONLY.has(asset.ext);

/** As many as can still be told apart in one row. */
const MOST = 4;
/** The narrowest a model gets, by adding another or by dragging a divider. */
const NARROWEST = 120;
/** How much an arrow key moves a divider. */
const DIVIDER_STEP = 16;
const EMPTY = 'Select a model in the list to see it here';

/** One of the models, with its own view and its own canvas. */
class Side {
  asset: Asset | null = null;
  shown: Shown | null = null;
  readonly view: ModelView;
  readonly renderer: WebGLRenderer;
  /** Its name, and the switch that says the next file goes here. */
  readonly caption = h('button', { class: 'caption' });
  readonly closeButton = h('button', { class: 'tool close' }, icon('close'));
  readonly screen = h('div', { class: 'screen', role: 'application', tabIndex: 0 });
  /** The name and the close button. */
  readonly head = h('div', { class: 'head' }, this.closeButton, this.caption);
  readonly pane: HTMLElement;
  private message = h('div', { class: 'message', role: 'status' });
  private bar = h('div', { class: 'bar' });
  private turn = 0;

  constructor(view: ModelView, renderer: WebGLRenderer) {
    this.view = view;
    this.renderer = renderer;
    this.pane = h('div', { class: 'pane', role: 'group' }, this.head, this.screen, this.bar);
  }

  /** There's a model to look at. */
  get ready(): boolean {
    return !!this.shown;
  }

  mount(): void {
    this.screen.replaceChildren(this.renderer.domElement, this.message);
    this.renderer.domElement.hidden = false;
    this.bar.replaceChildren(this.view.transport);
  }

  /** Takes a model that's already loaded. */
  adopt(asset: Asset, shown: Shown): void {
    this.asset = asset;
    this.shown = shown;
    this.turn++;
    this.say('');
    this.settle();
  }

  empty(text: string | HTMLElement): void {
    this.turn++;
    this.asset = null;
    this.shown = null;
    this.view.clear();
    this.say(text);
    this.settle();
  }

  /** Loads a file. Returns false if another one was asked for meanwhile. */
  async load(asset: Asset): Promise<boolean> {
    const turn = ++this.turn;
    const current = () => turn === this.turn;
    this.asset = asset;
    if (!canCompare(asset)) {
      this.fail(h('div', { class: 'problem' }, h('h2', {}, 'Only models and animations can be compared'), h('p', {}, 'Select one of those to see it here.')));
      return true;
    }
    const spinner = setTimeout(() => current() && this.say('Loading…', true), SPINNER_MS);
    try {
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      if (!current()) return false;
      const shown = await this.view.show(asset, current);
      if (!shown || !current()) return false;
      this.shown = shown;
      this.say('');
    } catch (e) {
      if (!current()) return false;
      console.warn('Preview failed', asset.path, e);
      const problem = await explainFailure(asset, e, 'Double-click it in the list.');
      if (!current()) return false;
      this.fail(problem);
    } finally {
      clearTimeout(spinner);
    }
    this.settle();
    return true;
  }

  private fail(problem: HTMLElement): void {
    this.shown = null;
    this.view.clear();
    this.say(problem);
    this.settle();
  }

  private settle(): void {
    this.screen.classList.toggle('empty', !this.shown);
    this.bar.hidden = !this.shown;
  }

  private say(text: string | HTMLElement, busy = false): void {
    this.message.replaceChildren(text);
    this.message.classList.toggle('busy', busy);
    this.message.hidden = !text;
  }

  /** Matches the canvas to its place on the page, which also clears it, so it has to be drawn again before the next paint. */
  resize(): void {
    const { clientWidth, clientHeight } = this.screen;
    if (!clientWidth || !clientHeight) return;
    this.renderer.setSize(clientWidth, clientHeight);
    this.view.resize(clientWidth, clientHeight);
  }
}

/** Two to four models next to each other, in place of the single preview. The files you select go to one of them, the others stay. */
export class Comparison {
  readonly element = h('div', { class: 'compare' });
  /** Another file is on show, or the next one goes to another side. */
  onChange: () => void = () => {};
  onDone: () => void = () => {};
  private primary: Side;
  private makeView: () => { view: ModelView; renderer: WebGLRenderer };
  /** In the order they're on show. */
  private sides: Side[] = [];
  /** Sides that were closed, for the next time one is added. */
  private spare: Side[] = [];
  /** How wide each one is, as shares of the whole. */
  private widths: number[] = [];
  private dividers: HTMLElement[] = [];
  private opened = false;
  /** Which side the next file goes to, counted from the left. */
  private target = 1;
  /** The side that was turned or zoomed last. With linked views the others follow it. */
  private leader: Side;
  private bones = false;
  private hint = h('p', { class: 'hint', role: 'status' });
  private tools = h('div', { class: 'tools', role: 'toolbar', aria: { label: 'View of all models' } });
  private panes = h('div', { class: 'panes' });
  private table = h('table', { class: 'differences' });
  private note = h('p', { class: 'note' });
  private warning = h('p', { class: 'warning' });

  constructor(view: ModelView, renderer: WebGLRenderer, makeView: () => { view: ModelView; renderer: WebGLRenderer }) {
    this.primary = this.leader = this.wire(new Side(view, renderer));
    this.makeView = makeView;
    const done = h('button', { class: 'button', title: 'Go back to one preview (Esc)' }, 'Done');
    done.onclick = () => this.onDone();
    onLighting(() => this.opened && this.drawTools());
    this.element.append(
      h('header', { class: 'title' }, h('div', { class: 'names' }, h('h1', {}, 'Compare models'), this.hint), done),
      this.tools, this.panes,
      h('div', { class: 'inspector' }, this.table, this.note, this.warning),
    );
    new ResizeObserver(() => {
      if (!this.opened) return;
      this.layout();
      // Whether there's room for another depends on the width.
      this.drawTools();
      this.onChange();
    }).observe(this.panes);
  }

  get isOpen(): boolean {
    return this.opened;
  }

  /** The file the menu's commands are for: the one on the side that changes, or another while that's empty. */
  get asset(): Asset | null {
    return this.selected ?? this.held.at(-1) ?? null;
  }

  /** The file on the side that changes, which is the one selected in the list. */
  get selected(): Asset | null {
    return this.sides[this.target]?.asset ?? null;
  }

  /** The files that stay when another one is selected. */
  get held(): Asset[] {
    return this.sides.flatMap((side, i) => (i !== this.target && side.asset) || []);
  }

  get assets(): Asset[] {
    return this.opened ? this.sides.flatMap((s) => s.asset ?? []) : [];
  }

  get canFit(): boolean {
    return this.sides.some((s) => s.ready);
  }

  /** Whether another model can be added, or an empty side is still waiting for one. */
  get canAdd(): boolean {
    return this.opened && (this.sides.some((s) => !s.asset) || !this.full);
  }

  /** Why no other side fits. Empty if one does. */
  private get full(): string {
    if (this.sides.length >= MOST) return `${MOST} models are the most that fit`;
    const each = (this.panes.clientWidth - this.sides.length) / (this.sides.length + 1);
    return each < NARROWEST ? 'Make the preview wider to add another model' : '';
  }

  get isUneven(): boolean {
    return this.opened && this.widths.some((w) => Math.abs(w - this.widths[0]) > 1e-3);
  }

  /** Starts with the model that's already on show, and room for another next to it. */
  open(asset: Asset, shown: Shown): void {
    const { primary } = this;
    this.opened = true;
    this.leader = primary;
    this.bones = primary.view.bonesShown;
    primary.view.handOver();
    primary.mount();
    primary.adopt(asset, shown);
    this.sides = [primary];
    this.spare = this.spare.filter((s) => s !== primary);
    // Even in a narrow preview: it gets wider for a comparison.
    this.addSide();
    this.draw();
  }

  /** Makes room for another model at the end. The next file goes there. If a side is still empty, that one is used. */
  add(): void {
    if (!this.canAdd) return;
    const empty = this.sides.findIndex((s) => !s.asset);
    if (empty >= 0) this.target = empty;
    else this.addSide();
    this.draw();
  }

  private addSide(): void {
    const [first] = this.sides;
    const side = this.spare.pop() ?? this.make();
    side.view.setShading(first.view.shadingNow);
    side.view.setSpin(first.view.isSpinning);
    side.mount();
    side.empty(EMPTY);
    this.sides.push(side);
    this.target = this.sides.length - 1;
    this.arrange();
  }

  /** The first side has the viewer's own view. The others are made when they're needed, and kept. */
  private make(): Side {
    const { view, renderer } = this.makeView();
    return this.wire(new Side(view, renderer));
  }

  /** Takes a model off. With one left there's nothing to compare it with, so that goes back to a single preview. */
  closeSide(side = this.sides[this.target]): void {
    const at = this.sides.indexOf(side);
    if (at < 0) return;
    this.sides.splice(at, 1);
    this.putAway(side);
    const empty = this.sides.findIndex((s) => !s.asset);
    if (at < this.target) this.target--;
    else if (at === this.target) this.target = empty >= 0 ? empty : Math.min(at, this.sides.length - 1);
    if (this.sides.length < 2) return this.onDone();
    this.arrange();
    this.draw();
    // The button that was pressed is gone, so the keyboard moves on to the side that's next.
    if (document.activeElement === document.body) this.sides[this.target].screen.focus();
  }

  /** Takes the sides with this file off. Returns false if there's none. */
  remove(id: number): boolean {
    const side = this.opened ? this.sides.find((s) => s.asset?.id === id) : undefined;
    if (side) this.closeSide(side);
    return !!side;
  }

  private putAway(side: Side): void {
    side.empty('');
    this.spare.push(side);
    // An idle canvas shouldn't hold on to a big picture.
    side.renderer.setSize(1, 1);
  }

  /** Gives the first view back. If it's the one with the file this was about, that stays loaded and its details are returned. */
  close(): Shown | null {
    const { primary, asset } = this;
    const kept = asset && primary.asset === asset ? primary.shown : null;
    this.opened = false;
    this.element.remove();
    for (const side of this.sides) if (side !== primary) this.putAway(side);
    if (!kept) primary.empty('');
    this.sides = [];
    primary.view.handOver();
    return kept;
  }

  async show(asset: Asset): Promise<void> {
    const side = this.sides[this.target];
    if (side.ready && side.asset?.id === asset.id && side.asset.key === asset.key) return;
    const loading = side.load(asset);
    this.draw();
    if (!(await loading) || !this.opened) return;
    this.welcome(side);
    this.draw();
  }

  /** Takes off the files that can't be reached any more. Returns false if none is left. */
  forget(gone: (asset: Asset) => boolean): boolean {
    this.sides.forEach((side, i) => {
      if (!side.asset || !gone(side.asset)) return;
      side.empty(EMPTY);
      this.target = i;
    });
    if (!this.assets.length) return false;
    this.draw();
    return true;
  }

  /** Shows a model that just arrived the way the others are shown. If it failed, they have the scale to themselves again. */
  private welcome(side: Side): void {
    const other = this.leader !== side && this.leader.ready ? this.leader : this.sides.find((s) => s !== side && s.ready);
    side.view.setBones(this.bones);
    if (other) this.leader = other;
    // The playback bar under it may have come or gone, which changes the height of all sides.
    for (const s of this.sides) s.resize();
    this.fit(other?.view.place);
  }

  /** Puts the sides next to each other, equally wide, with a divider between each two. */
  private arrange(): void {
    const { sides, panes } = this;
    const focused = panes.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    this.widths = sides.map(() => 1);
    while (this.dividers.length < sides.length - 1) this.dividers.push(this.makeDivider(this.dividers.length));
    panes.replaceChildren(...sides.flatMap((side, i) => (i ? [this.dividers[i - 1], side.pane] : [side.pane])));
    focused?.focus({ preventScroll: true });
    this.resizeSides();
  }

  private resizeSides(): void {
    this.panes.style.gridTemplateColumns = this.widths.map((w) => `minmax(0, ${w}fr)`).join(' 1px ');
    this.layout();
    this.describeDividers();
  }

  /** Fits everything to the size it has now. Each model is seen from the same side as before. */
  private layout(): void {
    for (const side of this.sides) side.resize();
    this.fit(this.lead?.view.place, true);
    this.tick(performance.now());
  }

  makeEven(): void {
    if (!this.isUneven) return;
    this.widths = this.sides.map(() => 1);
    this.resizeSides();
    this.onChange();
  }

  /** The line between two sides. Dragging it gives one more room and the other less. */
  private makeDivider(at: number): HTMLElement {
    const line = h('div', {
      class: 'split', role: 'separator', tabIndex: 0, title: 'Drag to resize. Double-click to make all equally wide.',
      aria: { orientation: 'vertical', label: 'Resize the models next to it' },
    });
    const left = () => this.sides[at].screen;
    /** How far from the line the pointer took hold, so the line doesn't jump to it. */
    let hold = 0;
    const move = (width: number) => {
      const both = left().offsetWidth + this.sides[at + 1].screen.offsetWidth;
      const least = Math.min(NARROWEST, both / 2);
      const share = this.widths[at] + this.widths[at + 1];
      this.widths[at] = (share * Math.min(both - least, Math.max(least, width))) / both;
      this.widths[at + 1] = share - this.widths[at];
      this.resizeSides();
      this.onChange();
    };
    line.onpointerdown = (e) => {
      if (e.button !== 0) return;
      line.setPointerCapture(e.pointerId);
      hold = left().offsetWidth - e.clientX;
    };
    line.onpointermove = (e) => {
      if (line.hasPointerCapture(e.pointerId)) move(e.clientX + hold);
    };
    line.ondblclick = () => this.makeEven();
    line.onkeydown = (e) => {
      if (e.key === 'ArrowLeft') move(left().offsetWidth - DIVIDER_STEP);
      else if (e.key === 'ArrowRight') move(left().offsetWidth + DIVIDER_STEP);
      else if (e.key === 'Home') move(0);
      else if (e.key === 'End') move(Infinity);
      else return;
      e.preventDefault();
    };
    return line;
  }

  private describeDividers(): void {
    for (let i = 0; i < this.sides.length - 1; i++) {
      const share = this.widths[i] / (this.widths[i] + this.widths[i + 1]);
      this.dividers[i].setAttribute('aria-valuenow', String(Math.round(share * 100)));
    }
  }

  /** Fits all in view, together or each on its own. Then moves the camera to `place`, or leaves it at the front. */
  private fit(place?: Place, measured = false): void {
    const views = this.sides.filter((s) => s.ready).map((s) => s.view);
    const kept = views.map((view) => (linked.get() ? place : place && view.place));
    if (!measured) for (const view of views) view.measure();
    const scaled = sameScale.get() && views.length > 1;
    // At one scale all have to stand equally far away, so the narrowest decides how far.
    const room = scaled ? { size: new Vector3(), aspect: Math.min(...views.map((v) => v.aspect)) } : null;
    if (room) for (const view of views) room.size.max(view.size!);
    views.forEach((view, i) => {
      view.room = room;
      view.frame(true);
      if (kept[i]) view.place = kept[i];
    });
  }

  /**
   * The side that the next file goes to changes places with the one before it. The next file still goes to the same place,
   * so with two models this picks which one stays.
   */
  swap(): void {
    if (!this.opened) return;
    const { sides, target } = this;
    const beside = target ? target - 1 : 1;
    [sides[target], sides[beside]] = [sides[beside], sides[target]];
    // An empty side stays the one to fill.
    if (!sides[beside].asset) this.target = beside;
    const { widths } = this;
    this.arrange();
    this.widths = widths;
    this.resizeSides();
    this.draw();
  }

  /** Returns true if the key did something. */
  key(key: string): boolean {
    if (key === ' ') this.togglePlay();
    else if (key === 'f') this.fit();
    else if (key === 'x') this.swap();
    else if (key === 'Escape') this.onDone();
    else return false;
    return true;
  }

  /** Plays or pauses all, so none runs on alone. */
  private togglePlay(): void {
    const views = this.sides.filter((s) => s.ready && s.view.canPlay).map((s) => s.view);
    const playing = views.some((v) => v.isPlaying);
    for (const view of views) if (view.isPlaying === playing) view.togglePlay();
  }

  /** The side the others follow. */
  private get lead(): Side | undefined {
    return this.leader.ready && this.sides.includes(this.leader) ? this.leader : this.sides.find((s) => s.ready);
  }

  tick(now: number): void {
    const { lead } = this;
    if (!lead) return;
    lead.view.follows = false;
    lead.view.tick(now);
    const place = linked.get() ? lead.view.place : null;
    for (const { view, ready } of this.sides) {
      if (!ready || view === lead.view) continue;
      view.follows = !!place;
      if (place && !same(place, view.place)) view.place = place;
      view.tick(now);
    }
  }

  /** The files on show are somewhere else now, because their folder moved. */
  async renamed(): Promise<void> {
    for (const side of this.sides) {
      const { asset } = side;
      const [latest] = asset ? await window.stash.assets([asset.id]) : [];
      if (latest && side.asset === asset) side.asset = latest;
    }
    this.draw();
  }

  /** Listens for a side being chosen, turned, closed or right-clicked. */
  private wire(side: Side): Side {
    side.caption.onclick = () => {
      this.target = this.sides.indexOf(side);
      this.draw();
    };
    side.closeButton.onclick = () => this.closeSide(side);
    const lead = () => (this.leader = side);
    // Before the camera controls hear of it.
    side.screen.addEventListener('pointerdown', lead, { capture: true });
    side.screen.addEventListener('wheel', lead, { capture: true, passive: true });
    side.screen.onkeydown = (e) => {
      if (steer(side.ready ? side.view : null, e)) lead();
    };
    side.head.oncontextmenu = () => void this.menu(side);
    onRightClick(side.screen, () => void this.menu(side));
    return side;
  }

  /** What can be done with one side, on a right-click. Its file's own commands come first. */
  private async menu(side: Side): Promise<void> {
    const at = this.sides.indexOf(side);
    const two = this.sides.length === 2;
    const chosen = await window.stash.menu(side.asset?.id ?? 0, [
      [
        ...(at !== this.target ? [{ id: 'target', label: 'Replace with Next Selected File' }] : []),
        ...(at > 0 ? [{ id: 'left', label: two ? 'Swap Sides' : 'Move Left' }] : []),
        ...(at < this.sides.length - 1 ? [{ id: 'right', label: two ? 'Swap Sides' : 'Move Right' }] : []),
        ...(this.canAdd && this.sides.every((s) => s.asset) ? [{ id: 'add', label: 'Add Another Model' }] : []),
        ...(this.isUneven ? [{ id: 'even', label: 'Make Widths Equal' }] : []),
      ],
      [
        { id: 'close', label: 'Close' },
        ...(side.asset ? [{ id: 'others', label: two ? 'Close the Other' : 'Close Others' }] : []),
      ],
    ]);
    if (!this.opened || !this.sides.includes(side)) return;
    if (chosen === 'close') this.closeSide(side);
    else if (chosen === 'add') this.add();
    else if (chosen === 'even') this.makeEven();
    else if (chosen === 'target') side.caption.click();
    else if (chosen === 'left') this.move(side, -1);
    else if (chosen === 'right') this.move(side, 1);
    else if (chosen === 'others') {
      this.target = this.sides.indexOf(side);
      this.onDone();
    }
  }

  /** Moves a model one place along. The side that the next file goes to moves with it. */
  private move(side: Side, by: -1 | 1): void {
    if (this.sides.length === 2) return this.swap();
    const { sides } = this;
    const from = sides.indexOf(side);
    const next = sides[this.target];
    [sides[from], sides[from + by]] = [sides[from + by], sides[from]];
    this.target = sides.indexOf(next);
    this.arrange();
    this.draw();
  }

  private draw(): void {
    if (!this.opened) return;
    this.sides.forEach((side, i) => {
      const name = side.asset?.name ?? 'No model yet';
      side.caption.replaceChildren(h('span', { class: 'label' }, name));
      side.caption.title = `${side.asset ? `${side.asset.path}\n` : ''}Show the next file you select here`;
      side.caption.setAttribute('aria-pressed', String(i === this.target));
      side.closeButton.title = side.asset ? `Close “${name}”` : 'Close this empty side';
      side.closeButton.setAttribute('aria-label', side.closeButton.title);
      side.pane.setAttribute('aria-label', `Model ${i + 1} of ${this.sides.length}`);
      side.screen.setAttribute('aria-label', `Preview of ${name}. Arrow keys turn it, plus and minus zoom.`);
    });
    const next = this.sides[this.target].asset;
    const { held } = this;
    this.hint.textContent = next ? `Select a file to replace “${next.name}”`
      : held.length === 1 ? `Select a file to compare with “${held[0].name}”` : 'Select a file to see it next to the others';
    this.hint.title = this.hint.textContent;
    this.drawTools();
    this.drawTable();
    this.onChange();
  }

  private drawTools(): void {
    const [{ view }] = this.sides;
    const all = (change: (view: ModelView) => void) => this.sides.forEach((s) => change(s.view));
    const tools: Node[] = [
      choice('Shading', SHADING, view.shadingNow, (s) => all((v) => v.setShading(s)), SHADING_ICONS), divider(),
      lightingMenu(), toolToggle('floor', 'Grid', showGrid.get(), (on) => all((v) => v.setGrid(on))),
    ];
    if (this.bones || this.sides.some((s) => s.ready && s.view.hasSkeleton)) {
      tools.push(toolToggle('bones', 'Bones: draw the skeleton over the model', this.bones, (on) => {
        this.bones = on;
        all((v) => v.setBones(on));
      }));
    }
    const add = labelled(tool('plus', 'Add model', () => this.add(), '⌃⌘T'), 'plus', 'Add model');
    add.disabled = !this.canAdd;
    if (add.disabled) add.title = this.full;
    tools.push(
      toolToggle('spin', 'Spin: turn the models slowly', view.isSpinning, (on) => all((v) => v.setSpin(on))),
      tool('frame', 'Fit all in view', () => this.fit(), 'F'),
      h('span', { class: 'gap' }),
      setting('link', 'Link views', 'Turning or zooming one model does the same to the others', linked.get(), (on) => linked.set(on)),
      setting('ruler', 'Same scale', 'Show all at the same scale, so a bigger model looks bigger', sameScale.get(), (on) => {
        sameScale.set(on);
        this.fit(this.lead?.view.place);
        this.drawTable();
      }),
      tool('swap', this.sides.length > 2 ? 'Swap with the model next to it' : 'Swap sides', () => this.swap(), 'X'),
      add,
    );
    // Drawing the row again would lose the keyboard's place in it.
    const label = this.tools.contains(document.activeElement) ? document.activeElement!.getAttribute('aria-label') : null;
    this.tools.replaceChildren(...tools);
    if (label) this.tools.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.focus();
  }

  /** The details of all, with the ones that differ standing out. */
  private drawTable(): void {
    const { sides } = this;
    // Two models have their values on either side of the names. More of them need a column each, with the model's name on top.
    const between = sides.length === 2;
    const line = (label: Node, cells: Node[]) => (between ? [cells[0], label, cells[1]] : [label, ...cells]);
    const rows = compareDetails(sides.map(details)).map(({ label, values, differs }) =>
      h('tr', { class: differs ? 'differs' : '' }, ...line(h('th', { scope: 'row' }, label), values.map((value) => h('td', {}, value)))));
    const names = sides.map((side) => h('th', { scope: 'col', title: side.asset?.name ?? '' }, side.asset?.name ?? ''));
    this.table.classList.toggle('between', between);
    this.table.replaceChildren(
      h('caption', { class: 'unseen' }, 'Details of the models. The ones that differ are bold.'),
      h('colgroup', {}, ...line(h('col', { class: 'labels' }), sides.map(() => h('col')))),
      // Two models already have their names right above, so only a screen reader needs them again.
      h('thead', { class: between ? 'unseen' : '' }, h('tr', {}, ...line(h('td'), names))),
      h('tbody', {}, ...rows));
    const ready = sides.filter((s) => s.ready);
    const vague = ready.filter((s) => s.shown!.size?.known === false).map((s) => `“${s.asset!.name}”`);
    this.note.textContent = sameScale.get() && ready.length > 1 && vague.length
      ? `${new Intl.ListFormat('en').format(vague)} ${vague.length > 1 ? 'don’t say what unit they’re in' : 'doesn’t say what unit it’s in'}, so the scale assumes metres.`
      : '';
    this.warning.textContent = ready.filter((s) => s.shown!.warning).map((s) => `“${s.asset!.name}”: ${s.shown!.warning}`).join('\n');
  }
}

function details({ asset, shown }: Side): [string, string][] | null {
  if (!asset || !shown) return null;
  return [
    ['Format', asset.ext.toUpperCase()], ['File size', fileSize(asset.size)],
    ...(shown.size ? [['Size', sizeText(shown.size)] as [string, string]] : []),
    ...shown.details,
  ];
}

/** A switch with its name next to the icon, where there's room for it. */
function setting(name: IconName, label: string, title: string, on: boolean, change: (on: boolean) => void): HTMLButtonElement {
  const button = labelled(toolToggle(name, label, on, change), name, label);
  button.title = `${label}: ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
  return button;
}

/** Writes a button's name next to its icon, where there's room for it. */
function labelled(button: HTMLButtonElement, name: IconName, label: string): HTMLButtonElement {
  button.replaceChildren(icon(name), h('span', { class: 'label' }, label));
  return button;
}

const same = (a: Place, b: Place) => a.offset.distanceToSquared(b.offset) < 1e-12 && a.pan.distanceToSquared(b.pan) < 1e-12;
