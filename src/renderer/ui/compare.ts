import { Vector3, type WebGLRenderer } from 'three';
import { PICTURE_ONLY } from '../../shared/formats.ts';
import type { Asset } from '../../shared/types.ts';
import { onLighting } from '../view/lighting.ts';
import { lightingMenu, ModelView, type Place, SHADING, SHADING_ICONS, showGrid } from '../view/model.ts';
import type { Shown } from '../view/view.ts';
import { compareDetails, sizeText } from './differences.ts';
import { choice, divider, fileSize, h, icon, type IconName, remembered, tool, toolToggle } from './dom.ts';
import { explainFailure } from './problem.ts';
import { steer } from './steer.ts';

const SETTLE_MS = 70;
const SPINNER_MS = 250;

/** Turning or zooming one model does the same to the other. */
const linked = remembered('compareLinked', true);
/** Both models are drawn at the same scale, standing on the same floor, instead of each filling its side. */
const sameScale = remembered('compareSameScale', false);

/** Whether the file has a 3D preview. Blender files only have a picture. */
export const canCompare = (asset: Asset | null): asset is Asset => asset?.kind === 'model' && !PICTURE_ONLY.has(asset.ext);

/** One of the two models, with its own view and its own canvas. */
class Side {
  asset: Asset | null = null;
  shown: Shown | null = null;
  readonly view: ModelView;
  readonly renderer: WebGLRenderer;
  /** Its name, and the switch that says the next file goes here. */
  readonly caption = h('button', { class: 'caption', title: 'Show the next file you select here' });
  readonly screen = h('div', { class: 'screen', role: 'application', tabIndex: 0 });
  readonly pane: HTMLElement;
  private message = h('div', { class: 'message', role: 'status' });
  private bar = h('div', { class: 'bar' });
  private turn = 0;

  constructor(view: ModelView, renderer: WebGLRenderer) {
    this.view = view;
    this.renderer = renderer;
    this.pane = h('div', { class: 'pane', role: 'group' }, this.caption, this.screen, this.bar);
    new ResizeObserver(() => this.resize()).observe(this.screen);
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

  resize(): void {
    const { clientWidth, clientHeight } = this.screen;
    if (!clientWidth || !clientHeight) return;
    this.renderer.setSize(clientWidth, clientHeight);
    this.view.resize(clientWidth, clientHeight);
    // Resizing clears the canvas, so draw again before the browser paints it blank.
    this.view.tick(performance.now());
  }
}

/** Two models next to each other, in place of the single preview. One stays while the files you select go to the other. */
export class Comparison {
  readonly element = h('div', { class: 'compare' });
  /** Another file is on show, or the next one goes to the other side. */
  onChange: () => void = () => {};
  onDone: () => void = () => {};
  private primary: Side;
  private makeSecond: () => { view: ModelView; renderer: WebGLRenderer };
  /** In the order they're on show. The second one is only made once it's needed. */
  private sides: Side[] = [];
  private opened = false;
  /** Which side the next file goes to: 0 or 1. */
  private target = 1;
  /** The side that was turned or zoomed last. With linked views the other one follows it. */
  private leader: Side;
  private bones = false;
  private hint = h('p', { class: 'hint', role: 'status' });
  private tools = h('div', { class: 'tools', role: 'toolbar', aria: { label: 'View of both models' } });
  private panes = h('div', { class: 'panes' });
  private table = h('table', { class: 'differences' });
  private note = h('p', { class: 'note' });
  private warning = h('p', { class: 'warning' });

  constructor(view: ModelView, renderer: WebGLRenderer, makeSecond: () => { view: ModelView; renderer: WebGLRenderer }) {
    this.primary = this.leader = this.wire(new Side(view, renderer));
    this.makeSecond = makeSecond;
    const done = h('button', { class: 'button', title: 'Go back to one preview (Esc)' }, 'Done');
    done.onclick = () => this.onDone();
    onLighting(() => this.opened && this.drawTools());
    this.element.append(
      h('header', { class: 'title' }, h('div', { class: 'names' }, h('h1', {}, 'Compare models'), this.hint), done),
      this.tools, this.panes,
      h('div', { class: 'inspector' }, this.table, this.note, this.warning),
    );
  }

  get isOpen(): boolean {
    return this.opened;
  }

  /** The file the menu's commands are for: the one on the side that changes, or the other while that's empty. */
  get asset(): Asset | null {
    return this.sides[this.target]?.asset ?? this.held;
  }

  /** The file that stays when another one is selected. */
  get held(): Asset | null {
    return this.sides[1 - this.target]?.asset ?? null;
  }

  get assets(): Asset[] {
    return this.opened ? this.sides.flatMap((s) => s.asset ?? []) : [];
  }

  get canFit(): boolean {
    return this.sides.some((s) => s.ready);
  }

  /** Starts with the model that's already on show, and room for another next to it. */
  open(asset: Asset, shown: Shown): void {
    const { primary } = this;
    if (!this.sides.length) {
      const { view, renderer } = this.makeSecond();
      this.sides = [primary, this.wire(new Side(view, renderer))];
    }
    const second = this.sides.find((s) => s !== primary)!;
    this.sides = [primary, second];
    this.opened = true;
    this.target = 1;
    this.leader = primary;
    this.bones = primary.view.bonesShown;
    primary.view.handOver();
    second.view.setShading(primary.view.shadingNow);
    second.view.setSpin(primary.view.isSpinning);
    for (const side of this.sides) side.mount();
    primary.adopt(asset, shown);
    second.empty('Select a model in the list to see it here');
    this.panes.replaceChildren(primary.pane, second.pane);
    this.draw();
  }

  /** Gives the first view back. If it's the one with the file this was about, that stays loaded and its details are returned. */
  close(): Shown | null {
    const { primary, asset } = this;
    const kept = primary.asset === asset ? primary.shown : null;
    this.opened = false;
    this.element.remove();
    for (const side of this.sides) if (side !== primary || !kept) side.empty('');
    // An idle canvas shouldn't hold on to a big picture.
    for (const side of this.sides) if (side !== primary) side.renderer.setSize(1, 1);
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
      side.empty('Select a model in the list to see it here');
      this.target = i;
    });
    if (!this.assets.length) return false;
    this.draw();
    return true;
  }

  /** Shows a model that just arrived the way the other one is shown. If it failed, the other has the scale to itself again. */
  private welcome(side: Side): void {
    const other = this.sides.find((s) => s !== side)!;
    side.view.setBones(this.bones);
    // The playback bar under it may have come or gone, which changes the height of both sides.
    for (const s of this.sides) s.resize();
    const place = other.ready ? other.view.place : null;
    this.fit(place);
    if (other.ready) this.leader = other;
  }

  /** Fits both in view, together or each on its own. Then moves the camera to `place`, or leaves it at the front. */
  private fit(place: Place | null = null): void {
    const ready = this.sides.filter((s) => s.ready);
    const kept = ready.map((s) => (linked.get() ? place : place && s.view.place));
    for (const { view } of ready) {
      view.room = null;
      view.frame();
    }
    if (sameScale.get() && ready.length === 2) {
      const room = new Vector3();
      for (const { view } of ready) room.max(view.size!);
      for (const { view } of ready) {
        view.room = room;
        view.frame();
      }
    }
    ready.forEach(({ view }, i) => kept[i] && (view.place = kept[i]));
  }

  /** The two models change places. The next file still goes to the same side, so this picks which model stays. */
  swap(): void {
    if (!this.opened) return;
    const [first, second] = this.sides;
    this.sides = [second, first];
    // An empty side stays the one to fill.
    if (!this.sides[1 - this.target].asset) this.target = 1 - this.target;
    // Moving an element makes it lose the keyboard, so move the one that doesn't have it.
    if (second.pane.contains(document.activeElement)) second.pane.after(first.pane);
    else first.pane.before(second.pane);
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

  /** Plays or pauses both, so neither runs on alone. */
  private togglePlay(): void {
    const views = this.sides.filter((s) => s.ready && s.view.canPlay).map((s) => s.view);
    const playing = views.some((v) => v.isPlaying);
    for (const view of views) if (view.isPlaying === playing) view.togglePlay();
  }

  tick(now: number): void {
    const lead = this.leader.ready ? this.leader : this.sides.find((s) => s.ready);
    if (!lead) return;
    const other = this.sides.find((s) => s !== lead)!;
    const follows = linked.get() && other.ready;
    lead.view.follows = false;
    other.view.follows = follows;
    lead.view.tick(now);
    if (follows) {
      const place = lead.view.place;
      if (!same(place, other.view.place)) other.view.place = place;
    }
    other.view.tick(now);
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

  /** Listens for a side being chosen or turned. */
  private wire(side: Side): Side {
    side.caption.onclick = () => {
      this.target = this.sides.indexOf(side);
      this.draw();
    };
    const lead = () => (this.leader = side);
    // Before the camera controls hear of it.
    side.screen.addEventListener('pointerdown', lead, { capture: true });
    side.screen.addEventListener('wheel', lead, { capture: true, passive: true });
    side.screen.onkeydown = (e) => {
      if (steer(side.ready ? side.view : null, e)) lead();
    };
    return side;
  }

  private draw(): void {
    if (!this.opened) return;
    const [first, second] = this.sides;
    this.sides.forEach((side, i) => {
      const name = side.asset?.name ?? 'No model yet';
      side.caption.replaceChildren(h('span', { class: 'label' }, name));
      side.caption.title = `${side.asset ? `${side.asset.path}\n` : ''}Show the next file you select here`;
      side.caption.setAttribute('aria-pressed', String(i === this.target));
      side.pane.setAttribute('aria-label', `${i ? 'Second' : 'First'} model`);
      side.screen.setAttribute('aria-label', `Preview of ${name}. Arrow keys turn it, plus and minus zoom.`);
    });
    const next = this.sides[this.target].asset;
    this.hint.textContent = next ? `Select a file to replace “${next.name}”` : `Select a file to compare with “${this.held?.name}”`;
    this.hint.title = this.hint.textContent;
    this.drawTools();
    this.drawTable(first, second);
    this.onChange();
  }

  private drawTools(): void {
    const views = this.sides.map((s) => s.view);
    const [view] = views;
    const both = (change: (view: ModelView) => void) => views.forEach(change);
    const tools: Node[] = [
      choice('Shading', SHADING, view.shadingNow, (s) => both((v) => v.setShading(s)), SHADING_ICONS), divider(),
      lightingMenu(), toolToggle('floor', 'Grid', showGrid.get(), (on) => both((v) => v.setGrid(on))),
    ];
    if (this.bones || this.sides.some((s) => s.ready && s.view.hasSkeleton)) {
      tools.push(toolToggle('bones', 'Bones: draw the skeleton over the model', this.bones, (on) => {
        this.bones = on;
        both((v) => v.setBones(on));
      }));
    }
    tools.push(
      toolToggle('spin', 'Spin: turn the models slowly', view.isSpinning, (on) => both((v) => v.setSpin(on))),
      tool('frame', 'Fit both in view', () => this.fit(), 'F'),
      h('span', { class: 'gap' }),
      setting('link', 'Link views', 'Turning or zooming one model does the same to the other', linked.get(), (on) => linked.set(on)),
      setting('ruler', 'Same scale', 'Show both at the same scale, so a bigger model looks bigger', sameScale.get(), (on) => {
        sameScale.set(on);
        this.fit(this.leader.ready ? this.leader.view.place : null);
        this.drawTable(this.sides[0], this.sides[1]);
      }),
      tool('swap', 'Swap sides', () => this.swap(), 'X'),
    );
    // Drawing the row again would lose the keyboard's place in it.
    const label = this.tools.contains(document.activeElement) ? document.activeElement!.getAttribute('aria-label') : null;
    this.tools.replaceChildren(...tools);
    if (label) this.tools.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.focus();
  }

  /** The details of both, with the ones that differ standing out. */
  private drawTable(first: Side, second: Side): void {
    const rows = compareDetails(details(first), details(second)).map(({ label, values: [a, b], differs }) =>
      h('tr', { class: differs ? 'differs' : '' }, h('td', {}, a), h('th', { scope: 'row' }, label), h('td', {}, b)));
    const heading = (side: Side) => h('th', { scope: 'col' }, side.asset?.name ?? '');
    this.table.replaceChildren(
      h('caption', { class: 'unseen' }, 'Details of both models. The ones that differ are bold.'),
      h('colgroup', {}, h('col'), h('col', { class: 'labels' }), h('col')),
      // The names are already above the two sides, so only a screen reader needs them again.
      h('thead', { class: 'unseen' }, h('tr', {}, heading(first), h('td'), heading(second))),
      h('tbody', {}, ...rows));
    const ready = this.sides.filter((s) => s.ready);
    const vague = ready.filter((s) => s.shown!.size?.known === false);
    this.note.textContent = sameScale.get() && ready.length === 2 && vague.length
      ? `${vague.map((s) => `“${s.asset!.name}”`).join(' and ')} ${vague.length > 1 ? 'don’t say what unit they’re in' : 'doesn’t say what unit it’s in'}, so the scale assumes metres.`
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
  const button = toolToggle(name, label, on, change);
  button.title = `${label}: ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
  button.replaceChildren(icon(name), h('span', { class: 'label' }, label));
  return button;
}

const same = (a: Place, b: Place) => a.offset.distanceToSquared(b.offset) < 1e-12 && a.pan.distanceToSquared(b.pan) < 1e-12;
