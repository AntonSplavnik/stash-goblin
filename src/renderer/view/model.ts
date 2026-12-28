import { type Box3, BoxHelper, type Material, type Mesh, type Object3D, Raycaster, Spherical, Vector2, Vector3, type WebGLRenderer } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { type Asset, LIGHTINGS, type Look as ChosenLook, PLAIN_LOOK } from '../../shared/types.ts';
import { choice, divider, h, icon, number, onOff, onTheme, option, plural, remembered, themeColor, tool, toolMenu, toolToggle } from '../ui/dom.ts';
import { PainterPanel } from '../ui/painter.ts';
import { toast } from '../ui/toast.ts';
import { Transport } from '../ui/transport.ts';
import { Cast } from './cast.ts';
import { firstClip, isStill } from './clips.ts';
import { lightingNow, onLighting, setLighting } from './lighting.ts';
import { clayMaterial, describeModel, disposeModel, loadModel, wireMaterial } from './load.ts';
import { Paint } from './paint.ts';
import type { Character } from './retarget.ts';
import { type Look, LOOKS, Rig } from './rig.ts';
import { Stage } from './stage.ts';
import { assetUrl } from '../../shared/formats.ts';
import type { Shown, View } from './view.ts';

const TURN = Math.PI / 24;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

export const SHADING = ['Textured', 'Clay', 'Wireframe'] as const;
export type Shading = (typeof SHADING)[number];
export const SHADING_ICONS = { Textured: 'textured', Clay: 'clay', Wireframe: 'wireframe' } as const;

const keepInPlace = remembered('keepInPlace', true);
export const showGrid = remembered('showGrid', true);
const speedSetting = remembered('speed', 1);
const loopSetting = remembered('loopAnimation', true);
const lookSetting = remembered<Look>('look', 'Character');
/** Your own characters, by asset id, and the one animations play on. Zero means the file's own body. */
const castSetting = remembered<number[]>('characters', []);
const playOnSetting = remembered<number>('playOn', 0);
const OWN_BODY = 'own';

/** Where the camera is, measured from where it would be with the model fitted in view, so another model can be seen the same way. */
export interface Place {
  offset: Vector3;
  pan: Vector3;
}

/** Orbit, zoom and pan around a model, and play its animations. */
export class ModelView implements View {
  readonly tools = h('div', { class: 'tools', role: 'toolbar', aria: { label: 'View' } });
  readonly options = h('div', { class: 'options' });
  readonly transport: HTMLElement;
  readonly panel: HTMLElement;
  private painter = new PainterPanel();
  private paint: Paint | null = null;
  private asset: Asset | null = null;
  private chosen: ChosenLook = PLAIN_LOOK;
  private outline: BoxHelper | null = null;
  private renderer: WebGLRenderer;
  private stage: Stage;
  private controls: OrbitControls;
  private player: Transport;
  private clips = h('select', { aria: { label: 'Animation' } });
  private rig: Rig | null = null;
  private cast: Cast;
  /** Your characters that are still in the library, for the Show as menu. */
  private characters: Asset[] = [];
  /** A character that failed to load is only reported once. */
  private failed = new Set<number>();
  private shading: Shading = 'Textured';
  private originals = new Map<Mesh, Material | Material[]>();
  private clay = clayMaterial();
  private wire = wireMaterial();
  private spinning = false;
  private last = 0;
  private followed = 0;
  private dirty = true;
  private refit = false;
  /** Fitting again after a change of size keeps the angle and zoom. */
  private keepPlace = false;
  /** In a comparison at one scale: the space to show, in metres, which all models fit in, and the narrowest shape it has to fit. */
  room: { size: Vector3; aspect: number } | null = null;
  /** In a comparison with linked views: another model leads, so this one doesn't spin by itself. */
  follows = false;

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer;
    this.cast = new Cast(renderer);
    this.stage = new Stage(renderer);
    this.controls = new OrbitControls(this.stage.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.zoomToCursor = true;
    this.controls.autoRotateSpeed = 2.5;
    this.controls.enabled = false;
    // Zooming moves the camera straight away, outside tick(), so listen for it too.
    this.controls.addEventListener('change', () => (this.dirty = true));

    const speed = h('select', { title: 'Speed', aria: { label: 'Speed' } });
    for (const s of [0.25, 0.5, 1, 1.5, 2]) speed.append(h('option', { value: String(s), selected: s === speedSetting.get() }, `${s}×`));
    speed.onchange = () => speedSetting.set(Number(speed.value));
    const loop = toolToggle('loop', 'Loop. When off, the animation plays once and stops.', loopSetting.get(), (on) => loopSetting.set(on));
    this.player = new Transport(speed, loop);
    this.clips.onchange = () => this.play(Number(this.clips.value));
    this.player.onPlay = (playing) => {
      // Pressing play at the end means "again".
      if (playing && this.rig && this.rig.time >= this.rig.duration) this.seek(0);
    };
    this.player.onSeek = (time) => {
      this.player.setPlaying(false);
      this.seek(time);
    };
    this.panel = this.painter.element;
    this.painter.onChange = (look) => this.choose(look);
    this.painter.onSpread = () => this.spreadPaint();
    this.painter.onPart = (part) => this.outlinePart(part);
    this.painter.onClose = () => this.closePainter();
    let pressed = { x: 0, y: 0 };
    const canvas = renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => (pressed = { x: e.clientX, y: e.clientY }));
    canvas.addEventListener('pointerup', (e) => {
      // A press that travelled was for turning the model, not for picking a part.
      if (this.painter.isOpen && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < 4) this.pickPart(e);
    });
    this.transport = this.player.element;
    onTheme(() => {
      this.stage.restyle();
      this.outlinePart(this.outlined);
      this.shade();
    });
    onLighting(() => {
      this.dirty = true;
      this.buildTools();
    });
  }

  async show(asset: Asset, current: () => boolean): Promise<Shown | null> {
    // Your character loads alongside, so the file never shows up on the wrong body first.
    const actor = asset.anim ? this.actor(asset) : Promise.resolve(null);
    const [model] = await Promise.all([loadModel(assetUrl(asset.path), asset.ext, this.renderer), this.listCharacters()]);
    const character = await actor;
    if (!current()) {
      disposeModel(model.root);
      return null;
    }
    // Dressing a row of models goes faster when the panel stays open between them.
    const painting = this.painter.isOpen;
    this.clear();
    const rig = (this.rig = new Rig(model, lookSetting.get()));
    this.asset = asset;
    // The list may not have caught up with a change to the whole folder yet, so ask for the latest.
    const [latest] = await window.stash.assets([asset.id]);
    this.chosen = latest?.look ?? PLAIN_LOOK;
    this.paint = new Paint(model.root, asset.ext, this.renderer);
    const facts = describeModel(model.root, rig.poseBounds());
    const { x, y, z } = facts.size.multiplyScalar(model.metres ?? 1);
    rig.setTurn(this.chosen.turn);
    await this.paint.apply(this.chosen);
    if (!current()) {
      this.clear();
      return null;
    }
    rig.holdInPlace(keepInPlace.get());
    rig.addTo(this.stage.holder);
    if (character && rig.canRetarget) rig.setCharacter(character);
    this.cast.keep(playOnSetting.get());
    this.shade();

    const { clips } = model;
    this.clips.replaceChildren(...clips.map((clip, i) => {
      const length = isStill(clip) ? 'pose' : `${clip.duration.toFixed(clip.duration < 10 ? 1 : 0)} s`;
      return h('option', { value: String(i) }, `${clip.name || `Clip ${i + 1}`}  ·  ${length}`);
    }));
    this.transport.hidden = !clips.length;
    if (clips.length) this.play(firstClip(clips));
    else this.frame();
    this.controls.enabled = true;
    this.buildTools();
    if (painting && !model.bonesOnly && !rig.character) this.openPainter();

    const details: [string, string][] = [];
    if (!model.bonesOnly) {
      details.push(
        ['Triangles', number(facts.triangles)], ['Vertices', number(facts.vertices)],
        ['Materials', number(facts.materials)], ['Textures', number(facts.textures)],
      );
    }
    if (facts.bones) details.push(['Bones', number(facts.bones)]);
    if (clips.length) details.push(['Clips', number(clips.length)]);
    const missing = [...model.missing, ...this.paint.missing];
    return {
      details,
      // Standing the model upright swaps its height and depth.
      size: model.bonesOnly ? undefined : { sides: this.chosen.turn % 2 ? [x, z, y] : [x, y, z], known: model.metres !== undefined },
      warning: missing.length ? `Can’t find ${plural(missing.length, 'texture')}: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}` : '',
    };
  }

  clear(): void {
    this.controls.enabled = false;
    this.player.setPlaying(false);
    this.closePainter();
    if (!this.rig) return;
    this.restore();
    this.paint?.dispose();
    this.paint = null;
    this.rig.dispose();
    disposeModel(this.rig.model.root);
    this.rig = null;
  }

  /** Puts the whole model back in view. With `measured`, it hasn't changed since `measure()`, which takes a while for an animation. */
  frame(measured = false): void {
    if (!this.rig) return;
    if (!measured || !this.box) this.measure();
    const { room } = this;
    this.stage.fit(this.box!, this.aspect, undefined, room?.size.clone().divideScalar(this.metres), room?.aspect);
    this.stage.showFloor(showGrid.get(), true);
    this.controls.target.copy(this.stage.target);
    this.followed = 0;
    this.follow();
    this.controls.update();
    this.dirty = true;
  }

  /** The space the model took up when it was last measured. */
  private box: Box3 | null = null;

  measure(): void {
    this.box = this.rig?.bounds() ?? null;
  }

  /** Width to height of the picture. */
  get aspect(): number {
    const size = this.renderer.getSize(new Vector2());
    return size.x / Math.max(1, size.y);
  }

  private get metres(): number {
    return this.rig?.model.metres ?? 1;
  }

  /** How big the model is over its whole clip, in metres as far as the file says. Null if there's none on show. */
  get size(): Vector3 | null {
    return this.rig && this.box ? this.box.getSize(new Vector3()).multiplyScalar(this.metres) : null;
  }

  get place(): Place {
    const { stage, controls } = this;
    const pan = controls.target.clone().sub(stage.target);
    pan.y -= this.followed;
    return {
      offset: stage.camera.position.clone().sub(controls.target).divideScalar(stage.distance),
      pan: pan.divideScalar(stage.distance),
    };
  }

  set place({ offset, pan }: Place) {
    const { stage, controls } = this;
    controls.target.copy(stage.target).addScaledVector(pan, stage.distance);
    controls.target.y += this.followed;
    stage.camera.position.copy(controls.target).addScaledVector(offset, stage.distance);
    stage.camera.lookAt(controls.target);
    this.dirty = true;
  }

  /** A comparison takes this view over, or gives it back. The model stays loaded and is seen from the same side. */
  handOver(): void {
    this.closePainter();
    this.room = null;
    this.follows = false;
    this.refit = this.keepPlace = true;
    this.buildTools();
  }

  get shadingNow(): Shading {
    return this.shading;
  }

  setShading(shading: Shading): void {
    this.shading = shading;
    this.shade();
  }

  setGrid(on: boolean): void {
    showGrid.set(on);
    this.stage.showFloor(on, true);
    this.dirty = true;
  }

  /** Whether there's a skeleton to draw over the model. */
  get hasSkeleton(): boolean {
    return !!this.rig && !this.rig.model.bonesOnly && this.rig.hasBones;
  }

  get bonesShown(): boolean {
    return this.hasSkeleton && !!this.rig!.bones;
  }

  setBones(on: boolean): void {
    if (this.hasSkeleton) this.rig!.showBones(on);
    this.dirty = true;
  }

  get isSpinning(): boolean {
    return this.spinning;
  }

  setSpin(on: boolean): void {
    this.spinning = on;
  }

  get canPlay(): boolean {
    return !!this.rig?.clip;
  }

  get isPlaying(): boolean {
    return this.player.isPlaying;
  }

  /** Moves the camera up or down with a character that climbs or falls a long way. */
  private follow(): void {
    const rise = this.rig?.rise ?? 0;
    this.stage.camera.position.y += rise - this.followed;
    this.controls.target.y += rise - this.followed;
    this.followed = rise;
  }

  nudge(x: number, y: number): void {
    this.moveCamera((s) => {
      s.theta -= x * TURN;
      s.phi = Math.min(Math.PI - 0.05, Math.max(0.05, s.phi + y * TURN));
    });
  }

  zoom(factor: number): void {
    this.moveCamera((s) => (s.radius /= factor));
  }

  private moveCamera(change: (around: Spherical) => void): void {
    const { target } = this.controls;
    const { camera } = this.stage;
    const around = new Spherical().setFromVector3(camera.position.clone().sub(target));
    change(around);
    camera.position.copy(target).add(new Vector3().setFromSpherical(around));
    camera.lookAt(target);
    this.dirty = true;
  }

  togglePlay(): void {
    if (this.rig?.clip) this.player.toggle();
  }

  resize(width: number, height: number): void {
    this.stage.camera.aspect = width / Math.max(1, height);
    this.stage.camera.updateProjectionMatrix();
    this.dirty = true;
    if (!this.refit) return;
    const place = this.keepPlace && this.rig ? this.place : null;
    this.refit = this.keepPlace = false;
    this.frame();
    if (place) this.place = place;
  }

  tick(now: number): void {
    const { rig, player } = this;
    const step = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (!rig) return;
    if (player.isPlaying && rig.duration > 0) {
      const time = rig.time + step * speedSetting.get();
      const ended = time >= rig.duration && !loopSetting.get();
      this.seek(ended ? rig.duration : time % rig.duration);
      if (ended) player.setPlaying(false);
    }
    this.controls.autoRotate = this.spinning && !this.follows;
    this.controls.update(step);
    if (!this.dirty) return;
    this.dirty = false;
    this.outline?.update();
    // Here rather than when it's chosen, so a view nobody sees doesn't build surroundings.
    this.stage.light(lightingNow());
    this.wire.color.set(this.stage.wireColor);
    this.renderer.render(this.stage.scene, this.stage.camera);
  }

  /** Shows a new look straight away and remembers it for next time. */
  private async choose(look: ChosenLook): Promise<void> {
    const { rig, paint, asset } = this;
    if (!rig || !paint || !asset) return;
    const turned = look.turn !== this.chosen.turn;
    this.chosen = look;
    window.stash.setLook(asset.id, look);
    if (turned) {
      rig.setTurn(look.turn);
      this.frame();
    }
    this.restore();
    await paint.apply(look);
    // Something else may have been chosen while the image was loading.
    if (this.paint === paint && this.chosen === look) this.shade();
  }

  /** Copies the image on the whole model to every other model in this folder. */
  private async spreadPaint(): Promise<void> {
    const { asset } = this;
    if (!asset) return;
    const { folder, others, changed } = await window.stash.spreadPaint(asset.id);
    if (!others) return toast(`There are no other models in “${folder}”`);
    if (!changed) return toast(`The other models in “${folder}” already match`);
    toast(`Changed ${plural(changed, 'other model')} in “${folder}”`, { label: 'Undo', run: () => this.undoSpread() });
  }

  /** Turns every model in this folder, this one too, a quarter turn further. */
  private async turnFolder(): Promise<void> {
    const { asset } = this;
    if (!asset) return;
    const { folder, changed } = await window.stash.turnFolder(asset.id);
    await this.catchUp();
    toast(`Turned ${plural(changed, 'model')} in “${folder}”`, { label: 'Undo', run: () => this.undoSpread() });
  }

  private async undoSpread(): Promise<void> {
    await window.stash.undoSpread();
    this.catchUp();
  }

  /** The model on screen may be one of those an undo just changed. */
  private async catchUp(): Promise<void> {
    const { asset } = this;
    const [latest] = asset ? await window.stash.assets([asset.id]) : [];
    if (!latest || latest.id !== this.asset?.id) return;
    const look = latest.look ?? PLAIN_LOOK;
    this.painter.setLook(look);
    this.choose(look);
    this.buildTools();
  }

  private openPainter(): void {
    const { asset, paint } = this;
    if (!asset || !paint) return;
    this.painter.open(asset, this.chosen, paint.parts.map((part, i) => part.name || `Part ${i + 1}`));
    this.buildTools();
    // The panel takes some of the width, so fit the model into what's left once that's known.
    this.refit = true;
  }

  private closePainter(): void {
    if (!this.painter.isOpen) return;
    this.painter.close();
    this.outlinePart('*');
    this.buildTools();
  }

  /** The part the texture picker outlines. */
  private outlined = '*';

  private outlinePart(part: string): void {
    this.outlined = part;
    this.outline?.removeFromParent();
    this.outline?.dispose();
    this.outline = null;
    const mesh = part === '*' ? undefined : this.paint?.parts[Number(part)];
    if (mesh) this.stage.scene.add((this.outline = new BoxHelper(mesh, themeColor('select-line'))));
    this.dirty = true;
  }

  private pickPart(e: PointerEvent): void {
    const { paint } = this;
    if (!paint) return;
    const box = this.renderer.domElement.getBoundingClientRect();
    const at = new Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
    const ray = new Raycaster();
    ray.setFromCamera(at, this.stage.camera);
    const hit = ray.intersectObjects(paint.parts, false)[0];
    this.painter.choosePart(hit && paint.parts.length > 1 ? String(paint.parts.indexOf(hit.object as Mesh)) : '*');
  }

  private seek(time: number): void {
    if (!this.rig) return;
    this.rig.pose(time);
    this.follow();
    this.player.setTime(time, this.rig.duration);
    this.dirty = true;
  }

  /** The character the user wants animations played on, loaded and ready. Null for the file's own body. */
  private async actor(asset: Asset): Promise<Character | null> {
    const id = playOnSetting.get();
    if (!id || id === asset.id || !castSetting.get().includes(id)) return null;
    const [who] = await window.stash.assets([id]);
    if (!who) return null;
    try {
      const character = await this.cast.load(who);
      if (!character) throw new Error('no body found');
      return character;
    } catch (e) {
      console.warn('Could not load the character', who.path, e);
      if (!this.failed.has(id)) toast(`Couldn’t load “${who.name}”, so this plays on the file’s own body`);
      this.failed.add(id);
      return null;
    }
  }

  /** Your characters that are still in the library. Ones that were taken out are forgotten. */
  private async listCharacters(): Promise<void> {
    const ids = castSetting.get();
    this.characters = ids.length ? await window.stash.assets(ids) : [];
    if (this.characters.length === ids.length) return;
    castSetting.set(this.characters.map((a) => a.id));
    if (!castSetting.get().includes(playOnSetting.get())) playOnSetting.set(0);
  }

  /** Who acts out the clips: the file's own body, its skeleton, or one of your characters. */
  private bodyMenu(rig: Rig): HTMLElement {
    const select = h('select', { title: 'Who plays the animation', aria: { label: 'Show as' } });
    const own: [string, string][] = rig.mannequin
      ? [['Character', 'Mannequin'], ['Bones', 'Bones'], ['Both', 'Mannequin and bones']]
      : [[OWN_BODY, rig.model.bonesOnly ? 'Bones' : 'Its own model']];
    const chosen = rig.character ? String(playOnSetting.get()) : rig.mannequin ? lookSetting.get() : OWN_BODY;
    for (const [value, label] of own) select.append(h('option', { value, selected: value === chosen }, label));
    const mine = h('optgroup', { label: 'Your characters' });
    for (const a of this.characters) {
      if (a.id !== this.asset?.id) mine.append(h('option', { value: String(a.id), selected: String(a.id) === chosen }, a.name.replace(/\.[^.]+$/, '')));
    }
    if (!mine.children.length) mine.append(h('option', { disabled: true }, 'Open a character, turn on “Use for animations”'));
    select.append(mine);
    select.onchange = () => void this.playOn(select.value);
    return select;
  }

  private async playOn(value: string): Promise<void> {
    const { rig, asset } = this;
    if (!rig || !asset) return;
    const id = Number(value) || 0;
    playOnSetting.set(id);
    const character = id ? await this.actor(asset) : null;
    if (this.rig !== rig) return;
    if (!id && value !== OWN_BODY) lookSetting.set(value as Look);
    // Clay and wireframe were put on whichever body was showing, so take them off first.
    this.restore();
    this.closePainter();
    rig.setCharacter(character);
    rig.setLook(lookSetting.get());
    this.cast.keep(playOnSetting.get());
    this.shade();
    this.frame();
    this.buildTools();
  }

  /** Marks this model as one of your characters, which animations then play on. */
  private adopt(on: boolean): void {
    const { asset } = this;
    if (!asset) return;
    const name = asset.name.replace(/\.[^.]+$/, '');
    const ids = castSetting.get().filter((id) => id !== asset.id);
    castSetting.set(on ? [...ids, asset.id] : ids);
    if (on) playOnSetting.set(asset.id);
    else if (playOnSetting.get() === asset.id) playOnSetting.set(0);
    this.listCharacters();
    toast(on ? `Animations now play on “${name}”. Change it under any animation, in Show as.` : `“${name}” no longer plays animations`);
  }

  private play(index: number): void {
    if (!this.rig) return;
    this.rig.play(index);
    this.frame();
    this.seek(0);
    // People who ask their system for less motion press play themselves.
    this.player.setPlaying(!!this.rig.clip && !isStill(this.rig.clip) && !reducedMotion.matches);
    this.clips.value = String(index);
    this.buildTools();
  }

  /** Fills the toolbar over the preview, and the settings under it, for the model on show. */
  private buildTools(): void {
    const { rig, asset } = this;
    if (!rig || !asset) return;
    const tools: Node[] = [];
    if (!rig.model.bonesOnly) {
      tools.push(choice('Shading', SHADING, this.shading, (s) => this.setShading(s), SHADING_ICONS), divider());
    }
    tools.push(lightingMenu(), toolToggle('floor', 'Grid', showGrid.get(), (on) => this.setGrid(on)));
    if (this.hasSkeleton) tools.push(toolToggle('bones', 'Bones: draw the skeleton over the model', this.bonesShown, (on) => this.setBones(on)));
    tools.push(
      toolToggle('spin', 'Spin: turn the model slowly', this.spinning, (on) => this.setSpin(on)),
      divider(),
      tool('frame', 'Fit in view', () => this.frame(), 'F'),
    );

    const options: Node[] = [];
    if (rig.model.clips.length > 1) options.push(option('Animation', this.clips));
    if (rig.canRetarget && (rig.mannequin || this.characters.some((a) => a.id !== asset.id))) {
      options.push(option('Show as', this.bodyMenu(rig)));
    } else if (rig.mannequin) {
      options.push(option('Show as', choice('Show as', LOOKS, lookSetting.get(), (look) => {
        lookSetting.set(look);
        rig.setLook(look);
        this.dirty = true;
      })));
    }
    if (rig.travels) {
      options.push(option('In place', onOff('In place', 'Stop the character from walking away', keepInPlace.get(), (on) => {
        keepInPlace.set(on);
        rig.holdInPlace(on);
        this.frame();
      })));
    }
    if (rig.isCharacter) {
      options.push(option('Use for animations', onOff('Use for animations', 'Play the animations you open on this character', castSetting.get().includes(asset.id), (on) => this.adopt(on))));
    }
    const upright = h('button', { class: 'button', title: 'Turn a model that was saved lying down. Each click turns it 90° more.' }, icon('turn'), 'This model');
    upright.onclick = () => {
      const look = { ...this.chosen, turn: (this.chosen.turn + 1) % 4 };
      this.painter.setLook(look);
      this.choose(look);
      this.buildTools();
    };
    const folder = h('button', { class: 'button', title: 'Turn every model in this folder 90° more, this one too. Each click turns them again.' }, icon('turn'), 'Whole folder');
    folder.onclick = () => void this.turnFolder();
    const angle = h('span', { class: 'count' }, this.chosen.turn ? `${this.chosen.turn * 90}°` : '');
    options.push(option('Stand upright', upright, folder, angle));
    if (!rig.model.bonesOnly && !rig.character) {
      const open = this.painter.isOpen;
      const textures = h('button', { class: 'button', title: 'Put images from your library on a model that came without them', aria: { pressed: String(open) } }, icon('texture'), 'Choose images');
      textures.onclick = () => (open ? this.closePainter() : this.openPainter());
      options.push(option('Textures', textures));
    }
    keepFocus(this.tools, () => this.tools.replaceChildren(...tools));
    keepFocus(this.options, () => this.options.replaceChildren(...options));
  }

  private shade(): void {
    this.restore();
    if (this.shading !== 'Textured') {
      const replacement = this.shading === 'Clay' ? this.clay : this.wire;
      for (const root of [this.rig?.model.root, this.rig?.character?.root]) {
        root?.traverse((o: Object3D) => {
          const mesh = o as Mesh;
          if (!mesh.isMesh) return;
          this.originals.set(mesh, mesh.material);
          mesh.material = replacement;
        });
      }
    }
    this.dirty = true;
  }

  private restore(): void {
    for (const [mesh, material] of this.originals) mesh.material = material;
    this.originals.clear();
  }
}

/** Chooses the light both here and in a comparison, since it's one setting for every model. */
export const lightingMenu = () => toolMenu('bulb', 'Lighting', LIGHTINGS, lightingNow(), setLighting, 'L');

/** Rebuilding a row of controls would lose the keyboard's place in it, so put it back on the same control. */
function keepFocus(row: HTMLElement, rebuild: () => void): void {
  const controls = () => [...row.querySelectorAll<HTMLElement>('button, select, input')];
  const at = controls().indexOf(document.activeElement as HTMLElement);
  rebuild();
  if (at >= 0) controls()[at]?.focus();
}
