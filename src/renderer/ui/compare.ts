import { Vector3 } from 'three';
import type { Asset } from '../../shared/types.ts';
import { CHANNELS } from '../view/image.ts';
import { onLighting } from '../view/lighting.ts';
import { volumeSlider } from '../view/media.ts';
import { lightingMenu, type ModelView, type Place, SHADING, SHADING_ICONS, showGrid } from '../view/model.ts';
import { Previews } from '../view/previews.ts';
import { actualButton, type Channel, type Spot, type TextureView, tileToggle } from '../view/texture.ts';
import type { Shown, View } from '../view/view.ts';
import { compareDetails, sizeText } from './differences.ts';
import { choice, divider, fileSize, h, icon, type IconName, remembered, tool, toolToggle } from './dom.ts';
import { explainFailure } from './problem.ts';
import { onRightClick, steer } from './steer.ts';

const SETTLE_MS = 70;
const SPINNER_MS = 250;

/** Turning or zooming one model or image does the same to the others of its kind. */
const linked = remembered('compareLinked', true);
/** All models are drawn at the same scale, standing on the same floor, and all images at the same zoom, instead of each filling its side. */
const sameScale = remembered('compareSameScale', false);

/** As many as can still be told apart in one row. */
const MOST = 4;
/** The narrowest a side gets, by adding another or by dragging a divider. */
const NARROWEST = 120;
/** How much an arrow key moves a divider. */
const DIVIDER_STEP = 16;
const EMPTY = 'Select a file in the list to see it here';

/** One of the files. Two canvases can't share a renderer, so each side has previews of its own. */
class Side {
  asset: Asset | null = null;
  shown: Shown | null = null;
  /** The preview for this kind of file. */
  view: View | null = null;
  readonly previews: Previews;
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

  constructor(previews: Previews) {
    this.previews = previews;
    this.screen.append(this.message);
    this.pane = h('div', { class: 'pane', role: 'group' }, this.head, this.screen, this.bar);
  }

  /** There's something to look at, or to listen to. */
  get ready(): boolean {
    return !!this.shown;
  }

  /** The model on show, if it's a model. */
  get model(): ModelView | null {
    const { models } = this.previews;
    return this.shown && this.view === models ? models : null;
  }

  /** The image on show, if it's an image. */
  get image(): TextureView | null {
    const { textures } = this.previews;
    return this.shown && this.view === textures ? textures : null;
  }

  /** Puts a kind of preview on the page. */
  private use(view: View | null): void {
    this.view = view;
    this.previews.mount(this.screen, view);
    this.bar.replaceChildren(view?.transport ?? '');
  }

  /** Takes a file that's already loaded. */
  adopt(asset: Asset, shown: Shown): void {
    this.use(this.previews.for(asset));
    this.asset = asset;
    this.shown = shown;
    this.turn++;
    this.say('');
    this.settle();
  }

  /** Lets go of the file without closing it, since the single preview goes on with it. */
  release(): void {
    this.turn++;
    this.asset = this.shown = this.view = null;
  }

  empty(text: string | HTMLElement): void {
    this.turn++;
    this.asset = null;
    this.shown = null;
    this.view?.clear();
    this.use(null);
    this.say(text);
    this.settle();
  }

  /** Loads a file. Returns false if another one was asked for meanwhile. */
  async load(asset: Asset): Promise<boolean> {
    const turn = ++this.turn;
    const current = () => turn === this.turn;
    this.asset = asset;
    let waiting = 'Loading…';
    const spinner = setTimeout(() => current() && this.say(waiting, true), SPINNER_MS);
    this.previews.videos.onConvert = () => {
      if (!current()) return;
      this.say((waiting = 'Converting for the preview…'), true);
      // That can take a while, so what's left of the last video goes first.
      this.shown = null;
      this.settle();
    };
    try {
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      if (!current()) return false;
      const view = this.previews.for(asset);
      if (view !== this.view) {
        this.view?.clear();
        this.shown = null;
        this.use(view);
        this.settle();
        this.resize();
      }
      const shown = await view.show(asset, current);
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
    this.view?.clear();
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

  /** The size it was last drawn for. */
  private drawn = '';

  /** Whether its place on the page has another size than it was last drawn for. */
  get isStale(): boolean {
    return this.drawn !== this.space;
  }

  private get space(): string {
    return `${this.screen.clientWidth} × ${this.screen.clientHeight}`;
  }

  /** Clears the picture, so it has to be drawn again before the next paint. */
  resize(): void {
    this.drawn = this.space;
    this.previews.resize(this.screen, this.view);
  }
}

/** Two to four files of any kind next to each other, in place of the single preview. The files you select go to one of them, the others stay. */
export class Comparison {
  readonly element = h('div', { class: 'compare' });
  /** Another file is on show, or the next one goes to another side. */
  onChange: () => void = () => {};
  onDone: () => void = () => {};
  /** The folder that one of the files is in was asked for. */
  onFolder: (asset: Asset) => void = () => {};
  /** The one with the single preview's own previews. */
  private primary: Side;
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
  /** The side that was turned or zoomed last. With linked views the others like it follow. */
  private leader: Side;
  /** The sides that played something, the latest last. */
  private played: Side[] = [];
  /** How all models and all images are shown, also ones that come later. */
  private bones = false;
  private channel: Channel = 'RGBA';
  private tile = false;
  private volume = h('label', { class: 'volume', title: 'Volume' }, icon('audio'), volumeSlider());
  private hint = h('p', { class: 'hint', role: 'status' });
  private tools = h('div', { class: 'tools', role: 'toolbar', aria: { label: 'View of all files' } });
  private panes = h('div', { class: 'panes' });
  private table = h('table', { class: 'differences' });
  private note = h('p', { class: 'note' });
  private warning = h('p', { class: 'warning' });

  /** Draws a side again when it gets another size, which a playback bar that comes or goes does to all of them. */
  private sizes = new ResizeObserver(() => {
    if (this.opened && this.sides.some((s) => s.isStale)) this.layout();
  });

  constructor(previews: Previews) {
    this.primary = this.leader = this.wire(new Side(previews));
    const done = h('button', { class: 'button', title: 'Go back to one preview (Esc)' }, 'Done');
    done.onclick = () => this.onDone();
    onLighting(() => this.opened && this.drawTools());
    this.element.append(
      h('header', { class: 'title' }, h('div', { class: 'names' }, h('h1', {}, 'Compare files'), this.hint), done),
      this.tools, this.panes,
      h('div', { class: 'inspector' }, this.table, this.note, this.warning),
    );
    new ResizeObserver(() => {
      if (!this.opened) return;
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
    return this.sides.some((s) => s.model || s.image);
  }

  /** Whether there's a model on show for the lighting to fall on. */
  get isLit(): boolean {
    return this.sides.some((s) => s.model);
  }

  /** Whether another file can be added, or an empty side is still waiting for one. */
  get canAdd(): boolean {
    return this.opened && (this.sides.some((s) => !s.asset) || !this.full);
  }

  /** Why no other side fits. Empty if one does. */
  private get full(): string {
    if (this.sides.length >= MOST) return `${MOST} files are the most that fit`;
    const each = (this.panes.clientWidth - this.sides.length) / (this.sides.length + 1);
    return each < NARROWEST ? 'Make the preview wider to add another file' : '';
  }

  get isUneven(): boolean {
    return this.opened && this.widths.some((w) => Math.abs(w - this.widths[0]) > 1e-3);
  }

  /** Starts with the file that's already on show, and room for another next to it. */
  open(asset: Asset, shown: Shown): void {
    const { primary } = this;
    this.opened = true;
    this.leader = primary;
    this.played = [primary];
    primary.previews.handOver();
    primary.adopt(asset, shown);
    this.bones = !!primary.model?.bonesShown;
    this.channel = primary.image?.channelNow ?? 'RGBA';
    this.tile = !!primary.image?.isTiled;
    this.sides = [primary];
    this.spare = this.spare.filter((s) => s !== primary);
    // Even in a narrow preview: it gets wider for a comparison.
    this.addSide();
    this.draw();
  }

  /** Makes room for another file at the end. The next file goes there. If a side is still empty, that one is used. */
  add(): void {
    if (!this.canAdd) return;
    const empty = this.sides.findIndex((s) => !s.asset);
    if (empty >= 0) this.target = empty;
    else this.addSide();
    this.draw();
  }

  private addSide(): void {
    const [first] = this.sides;
    // The first side has the single preview's own. The others are made when they're needed, and kept.
    const side = this.spare.pop() ?? this.wire(new Side(new Previews()));
    const { models } = side.previews;
    models.setShading(first.previews.models.shadingNow);
    models.setSpin(first.previews.models.isSpinning);
    side.empty(EMPTY);
    this.sides.push(side);
    this.target = this.sides.length - 1;
    this.arrange();
  }

  /** Takes a file off. With one left there's nothing to compare it with, so that goes back to a single preview. */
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
    side.previews.renderer.setSize(1, 1);
  }

  /** Gives the single preview's own back. If it's the one with the file this was about, that stays loaded and its details are returned. */
  close(): Shown | null {
    const { primary, asset } = this;
    const kept = asset && primary.asset === asset ? primary.shown : null;
    this.opened = false;
    this.element.remove();
    for (const side of this.sides) if (side !== primary) this.putAway(side);
    if (kept) primary.release();
    else primary.empty('');
    this.sides = [];
    primary.previews.handOver();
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

  /** Shows a file that just arrived the way the others like it are shown. If it failed, they have the scale to themselves again. */
  private welcome(side: Side): void {
    side.model?.setBones(this.bones);
    side.image?.setChannel(this.channel);
    side.image?.setTile(this.tile);
    // It follows the ones that were there already.
    const alike = (s: Side) => s !== side && ((side.model && s.model) || (side.image && s.image));
    const other = alike(this.leader) && this.sides.includes(this.leader) ? this.leader : this.sides.find(alike);
    if (other) this.leader = other;
    // The playback bar under it may have come or gone, which changes the height of all sides.
    for (const s of this.sides) s.resize();
    this.fit(true, !side.model);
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

  /** Fits everything to the size it has now. Each model is seen from the same side as before, and each image at the same spot. */
  private layout(): void {
    for (const side of this.sides) side.resize();
    this.fit(true, true);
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
      aria: { orientation: 'vertical', label: 'Resize the previews next to it' },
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

  /** Fits all in view. With `keep` they're then seen from where they were, or with linked views from where the leader was. */
  private fit(keep = false, measured = false): void {
    this.fitModels(keep, measured);
    this.fitImages(keep);
  }

  private fitModels(keep: boolean, measured: boolean): void {
    const views = this.sides.flatMap((s) => s.model ?? []);
    const place = this.lead('model')?.place;
    const kept = views.map((view) => (keep ? (linked.get() ? place : view.place) : undefined));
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

  private fitImages(keep: boolean): void {
    const views = this.sides.flatMap((s) => s.image ?? []);
    const spot = this.lead('image')?.spot;
    const kept = views.map((view) => (keep ? (linked.get() ? spot : view.spot) : undefined));
    // At one scale the one that needs the smallest zoom to fit decides for all.
    const most = sameScale.get() && views.length > 1 ? Math.min(...views.map((v) => v.fits)) : Infinity;
    views.forEach((view, i) => {
      view.most = most;
      view.frame();
      if (kept[i]) view.spot = kept[i];
    });
  }

  /**
   * The side that the next file goes to changes places with the one before it. The next file still goes to the same place,
   * so with two files this picks which one stays.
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
    else if (key === ',' || key === '.') for (const side of this.sides) side.ready && side.view!.step?.(key === '.' ? 1 : -1);
    else if (key === 'x') this.swap();
    else if (key === 'Escape') this.onDone();
    else return false;
    return true;
  }

  /** Plays or pauses all, so none runs on alone. Of several sounds only the last one that played is started. */
  private togglePlay(): void {
    const sides = this.sides.filter((s) => s.ready && s.view!.canPlay);
    if (sides.some((s) => s.view!.isPlaying)) {
      for (const { view } of sides) if (view!.isPlaying) view!.togglePlay!();
      return;
    }
    // The one that's started last is the one that's heard, so that stays the same.
    sides.sort((a, b) => this.played.indexOf(a) - this.played.indexOf(b));
    const isSound = (s: Side) => s.view === s.previews.sounds;
    const sound = sides.findLast(isSound);
    for (const side of sides) if (!isSound(side) || side === sound) side.view!.togglePlay!();
  }

  /**
   * Something started or stopped playing on this side. Two sounds at once are just noise, so a sound stops the others. Videos
   * all play on, to be compared, but only the last one that was started is heard. A sound can play to a video.
   */
  private mix(side: Side): void {
    if (!this.opened) return;
    const { sides } = this;
    if (side.view?.isPlaying && sides.includes(side)) {
      this.played = [...this.played.filter((s) => s !== side), side];
      if (side.view === side.previews.sounds) {
        for (const { previews } of sides) if (previews !== side.previews && previews.sounds.isPlaying) previews.sounds.togglePlay();
      }
    }
    const heard = this.played.findLast((s) => sides.includes(s) && s.previews.videos.isPlaying);
    for (const s of sides) s.previews.videos.muted = !!heard && s !== heard;
  }

  /** The model or image that the others of its kind follow. */
  private lead(kind: 'model'): ModelView | null | undefined;
  private lead(kind: 'image'): TextureView | null | undefined;
  private lead(kind: 'model' | 'image') {
    const { leader, sides } = this;
    return (leader[kind] && sides.includes(leader) ? leader : sides.find((s) => s[kind]))?.[kind];
  }

  tick(now: number): void {
    const model = this.lead('model');
    const image = this.lead('image');
    if (model) {
      model.follows = false;
      model.tick(now);
    }
    const place = linked.get() ? model?.place : undefined;
    const spot = linked.get() ? image?.spot : undefined;
    for (const side of this.sides) {
      if (!side.ready || side.view === model) continue;
      if (side.model) {
        side.model.follows = !!place;
        if (place && !same(place, side.model.place)) side.model.place = place;
      } else if (side.image && side.image !== image && spot && !sameSpot(spot, side.image.spot)) side.image.spot = spot;
      side.view!.tick(now);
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
    for (const { playback } of [side.previews.sounds, side.previews.videos]) playback.onState = () => this.mix(side);
    this.sizes.observe(side.screen);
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
        ...(this.canAdd && this.sides.every((s) => s.asset) ? [{ id: 'add', label: 'Add Another File' }] : []),
        ...(this.isUneven ? [{ id: 'even', label: 'Make Widths Equal' }] : []),
      ],
      [
        ...(side.asset ? [{ id: 'folder', label: 'Show in Enclosing Folder' }] : []),
      ],
      [
        { id: 'close', label: 'Close' },
        ...(side.asset ? [{ id: 'others', label: two ? 'Close the Other' : 'Close Others' }] : []),
      ],
    ]);
    if (!this.opened || !this.sides.includes(side)) return;
    if (chosen === 'close') this.closeSide(side);
    else if (chosen === 'folder' && side.asset) this.onFolder(side.asset);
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

  /** Moves a file one place along. The side that the next file goes to moves with it. */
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
      const name = side.asset?.name ?? 'No file yet';
      side.caption.replaceChildren(h('span', { class: 'label' }, name));
      side.caption.title = `${side.asset ? `${side.asset.path}\n` : ''}Show the next file you select here`;
      side.caption.setAttribute('aria-pressed', String(i === this.target));
      side.closeButton.title = side.asset ? `Close “${name}”` : 'Close this empty side';
      side.closeButton.setAttribute('aria-label', side.closeButton.title);
      side.pane.setAttribute('aria-label', `File ${i + 1} of ${this.sides.length}`);
      side.screen.setAttribute('aria-label', `Preview of ${name}. Arrow keys turn or move it, plus and minus zoom.`);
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
    // By the files rather than what's on show, so the buttons don't come and go while one loads.
    const has = (kind: keyof Previews) => this.sides.some((s) => s.asset && s.previews.for(s.asset) === s.previews[kind]);
    const models = has('models');
    const images = has('textures');
    const tools: Node[] = [];
    if (models) tools.push(...this.modelTools());
    if (models && images) tools.push(divider());
    if (images) tools.push(...this.imageTools());
    if (models || images) tools.push(tool('frame', 'Fit all in view', () => this.fit(), 'F'));
    tools.push(h('span', { class: 'gap' }));
    if (has('sounds') || has('videos')) tools.push(this.volume);
    if (models || images) {
      tools.push(
        setting('link', 'Link views', 'Turning or zooming one model or image does the same to the others', linked.get(), (on) => linked.set(on)),
        setting('ruler', 'Same scale', 'Show all at the same scale, so a bigger model or image looks bigger', sameScale.get(), (on) => {
          sameScale.set(on);
          this.fit(true);
          this.drawTable();
        }));
    }
    const add = labelled(tool('plus', 'Add file', () => this.add(), '⌃⌘T'), 'plus', 'Add file');
    add.disabled = !this.canAdd;
    if (add.disabled) add.title = this.full;
    tools.push(
      tool('swap', this.sides.length > 2 ? 'Swap with the file next to it' : 'Swap sides', () => this.swap(), 'X'),
      add,
    );
    // Drawing the row again would lose the keyboard's place in it.
    const label = this.tools.contains(document.activeElement) ? document.activeElement!.getAttribute('aria-label') : null;
    this.tools.classList.toggle('crowded', models && images);
    this.tools.replaceChildren(...tools);
    if (label) this.tools.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.focus();
  }

  /** What goes for every model. */
  private modelTools(): Node[] {
    const all = (change: (view: ModelView) => void) => this.sides.forEach((s) => change(s.previews.models));
    const [{ previews: { models } }] = this.sides;
    return [
      choice('Shading', SHADING, models.shadingNow, (s) => all((v) => v.setShading(s)), SHADING_ICONS), divider(),
      lightingMenu(), toolToggle('floor', 'Grid', showGrid.get(), (on) => all((v) => v.setGrid(on))),
      ...(this.bones || this.sides.some((s) => s.model?.hasSkeleton) ? [toolToggle('bones', 'Bones: draw the skeleton over the model', this.bones, (on) => {
        this.bones = on;
        all((v) => v.setBones(on));
      })] : []),
      toolToggle('spin', 'Spin: turn the models slowly', models.isSpinning, (on) => all((v) => v.setSpin(on))),
    ];
  }

  /** What goes for every image. */
  private imageTools(): Node[] {
    const all = (change: (view: TextureView) => void) => this.sides.forEach((s) => s.image && change(s.image));
    return [
      choice('Channel', CHANNELS, this.channel, (c) => {
        this.channel = c;
        all((v) => v.setChannel(c));
      }),
      tileToggle(this.tile, (on) => {
        this.tile = on;
        all((v) => v.setTile(on));
      }),
      actualButton(() => all((v) => v.actualSize())),
    ];
  }

  /** The details of all, with the ones that differ standing out. */
  private drawTable(): void {
    const { sides } = this;
    // Two files have their values on either side of the names. More of them need a column each, with the file's name on top.
    const between = sides.length === 2;
    const line = (label: Node, cells: Node[]) => (between ? [cells[0], label, cells[1]] : [label, ...cells]);
    const rows = compareDetails(sides.map(details)).map(({ label, values, differs }) =>
      h('tr', { class: differs ? 'differs' : '' }, ...line(h('th', { scope: 'row' }, label), values.map((value) => h('td', {}, value)))));
    const names = sides.map((side) => h('th', { scope: 'col', title: side.asset?.name ?? '' }, side.asset?.name ?? ''));
    this.table.classList.toggle('between', between);
    this.table.replaceChildren(
      h('caption', { class: 'unseen' }, 'Details of the files. The ones that differ are bold.'),
      h('colgroup', {}, ...line(h('col', { class: 'labels' }), sides.map(() => h('col')))),
      // Two files already have their names right above, so only a screen reader needs them again.
      h('thead', { class: between ? 'unseen' : '' }, h('tr', {}, ...line(h('td'), names))),
      h('tbody', {}, ...rows));
    const ready = sides.filter((s) => s.ready);
    const vague = ready.filter((s) => s.shown!.size?.known === false).map((s) => `“${s.asset!.name}”`);
    const notes = ready.filter((s) => s.shown!.note).map((s) => `“${s.asset!.name}”: ${s.shown!.note}`);
    if (sameScale.get() && ready.filter((s) => s.model).length > 1 && vague.length) {
      notes.push(`${new Intl.ListFormat('en').format(vague)} ${vague.length > 1 ? 'don’t say what unit they’re in' : 'doesn’t say what unit it’s in'}, so the scale assumes metres.`);
    }
    this.note.textContent = notes.join('\n');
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

const sameSpot = (a: Spot, b: Spot) => Math.abs(a.zoom / b.zoom - 1) + Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 1e-9;
const same = (a: Place, b: Place) => a.offset.distanceToSquared(b.offset) < 1e-12 && a.pan.distanceToSquared(b.pan) < 1e-12;
