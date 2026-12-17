import { WebGLRenderer } from 'three';
import { PICTURE_ONLY } from '../../shared/formats.ts';
import type { Asset } from '../../shared/types.ts';
import { SoundView } from '../view/audio.ts';
import { ModelView } from '../view/model.ts';
import { TextureView } from '../view/texture.ts';
import { EmptyModel } from '../view/load.ts';
import type { View } from '../view/view.ts';
import { fileSize, h } from './dom.ts';
import { welcomeTips } from './tips.ts';
import { toast } from './toast.ts';

/** Holding an arrow key flies past many assets, so wait for a pause before loading one. */
const SETTLE_MS = 70;
const SPINNER_MS = 250;

/** The right-hand panel: one large, interactive preview of the selected asset. */
export class Viewer {
  private name = h('h1');
  private path = h('p', { class: 'path' });
  private screen = h('div', {
    class: 'screen', role: 'application', tabIndex: 0,
    aria: { label: 'Preview. Arrow keys turn or move it, plus and minus zoom.' },
  });
  /** The preview and any panel that opens over it. */
  private stage = h('div', { class: 'stage' }, this.screen);
  private message = h('div', { class: 'message', role: 'status' });
  private controls = h('div', { class: 'controls' });
  private facts = h('p', { class: 'facts' });
  private warning = h('p', { class: 'warning' });
  private actions = this.fileActions();
  private renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  private models: ModelView;
  private textures: TextureView;
  private sounds = new SoundView();
  private view: View | null = null;
  private asset: Asset | null = null;
  private turn = 0;

  constructor(parent: HTMLElement) {
    this.renderer.setPixelRatio(devicePixelRatio);
    this.renderer.setClearColor(0, 0);
    this.models = new ModelView(this.renderer);
    this.textures = new TextureView(this.renderer);
    this.screen.append(this.renderer.domElement, this.sounds.canvas, this.message);
    this.screen.onkeydown = (e) => this.move(e);
    parent.append(
      h('header', { class: 'title' }, this.name, this.path),
      this.stage, this.controls, h('footer', {}, this.facts, this.warning, this.actions),
    );
    new ResizeObserver(() => this.resize()).observe(this.screen);
    const loop = (now: number) => {
      this.view?.tick(now);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    this.show(null);
  }

  async show(asset: Asset | null): Promise<void> {
    const turn = ++this.turn;
    const current = () => turn === this.turn;
    this.asset = asset;
    this.actions.hidden = !asset;
    this.name.textContent = asset?.name ?? '';
    this.name.title = asset?.name ?? '';
    // The marks stop the browser from moving the leading slash when it shortens the start of the path.
    this.path.textContent = asset ? `\u200e${asset.path.slice(0, -asset.name.length - 1)}\u200e` : '';
    this.path.title = asset?.path ?? '';
    if (!asset) {
      this.use(null);
      this.say(welcomeTips());
      this.facts.textContent = '';
      this.warning.textContent = '';
      return;
    }

    const spinner = setTimeout(() => current() && this.say('Loading…', true), SPINNER_MS);
    await new Promise((r) => setTimeout(r, SETTLE_MS));
    if (!current()) return clearTimeout(spinner);
    const view = asset.kind === 'audio' ? this.sounds : asset.kind === 'texture' || PICTURE_ONLY.has(asset.ext) ? this.textures : this.models;
    if (view !== this.view) this.use(view);
    try {
      const shown = await view.show(asset, current);
      if (!shown || !current()) return;
      this.say('');
      this.screen.classList.remove('empty');
      this.facts.textContent = [asset.ext.toUpperCase(), fileSize(asset.size), ...shown.facts].join('  ·  ');
      this.warning.textContent = shown.warning ?? '';
      this.controls.hidden = false;
    } catch (e) {
      if (!current()) return;
      console.warn('Preview failed', asset.path, e);
      view.clear();
      this.controls.hidden = true;
      this.screen.classList.add('empty');
      this.say(this.explain(e));
      this.facts.textContent = `${asset.ext.toUpperCase()}  ·  ${fileSize(asset.size)}`;
      this.warning.textContent = '';
    } finally {
      clearTimeout(spinner);
    }
  }

  /** Returns true if the key did something. */
  key(key: string): boolean {
    if (key === ' ' && this.view?.togglePlay) this.view.togglePlay();
    else if (key === 'f' && this.view?.frame) this.view.frame();
    else return false;
    return true;
  }

  private fileActions(): HTMLElement {
    const action = (label: string, run: (id: number) => void) => {
      const button = h('button', { class: 'link' }, label);
      button.onclick = () => this.asset && run(this.asset.id);
      return button;
    };
    return h('div', { class: 'actions' },
      action('Show in Finder', (id) => void window.stash.reveal(id)),
      action('Open in default app', (id) => void window.stash.open(id)),
      action('Copy path', async (id) => {
        await window.stash.copyPath(id);
        toast('Path copied');
      }));
  }

  private explain(e: unknown): HTMLElement {
    const empty = e instanceof EmptyModel;
    return h('div', { class: 'problem' },
      h('h2', {}, empty ? 'This file is empty' : 'Unable to preview this file'),
      h('p', {}, e instanceof Error ? e.message : ''),
      h('p', {}, empty
        ? 'The model it points to is often in another folder, such as “Mesh”. Try searching for part of its name.'
        : 'Another app may still open it. Use “Open in default app” below.'));
  }

  /** Arrow keys and zoom keys, so the preview doesn't need a mouse. */
  private move(e: KeyboardEvent): void {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target !== this.screen) return;
    const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (step[e.key] && this.view?.nudge) this.view.nudge(...step[e.key]);
    else if ((e.key === '+' || e.key === '=') && this.view?.zoom) this.view.zoom(1.2);
    else if ((e.key === '-' || e.key === '_') && this.view?.zoom) this.view.zoom(1 / 1.2);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  private use(view: View | null): void {
    this.view?.clear();
    this.view = view;
    const drawsSound = view === this.sounds;
    this.renderer.domElement.hidden = drawsSound || !view;
    this.sounds.canvas.hidden = !drawsSound;
    this.screen.classList.toggle('empty', true);
    this.controls.hidden = true;
    this.stage.replaceChildren(this.screen, ...(view?.panel ? [view.panel] : []));
    this.controls.replaceChildren(...(view ? [view.transport ?? '', view.tools] : []));
    this.resize();
  }

  private say(text: string | HTMLElement, busy = false): void {
    this.message.replaceChildren(text);
    this.message.classList.toggle('busy', busy);
    this.message.hidden = !text;
  }

  private resize(): void {
    const { clientWidth, clientHeight } = this.screen;
    if (!clientWidth || !clientHeight) return;
    this.renderer.setSize(clientWidth, clientHeight);
    const { canvas } = this.sounds;
    this.view?.resize(this.view === this.sounds ? canvas.clientWidth : clientWidth, this.view === this.sounds ? canvas.clientHeight : clientHeight);
    // Resizing clears the canvas, so draw again before the browser paints it blank.
    this.view?.tick(performance.now());
  }
}
