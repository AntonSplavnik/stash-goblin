import { WebGLRenderer } from 'three';
import { PICTURE_ONLY } from '../../shared/formats.ts';
import type { Asset } from '../../shared/types.ts';
import { SoundView } from '../view/audio.ts';
import { ModelView } from '../view/model.ts';
import { TextureView } from '../view/texture.ts';
import type { View } from '../view/view.ts';
import { fileSize, h, icon } from './dom.ts';

/** Holding an arrow key flies past many assets, so wait for a pause before loading one. */
const SETTLE_MS = 70;
const SPINNER_MS = 250;

/** The right-hand panel: one large, interactive preview of the selected asset. */
export class Viewer {
  private name = h('h1');
  private path = h('p', { class: 'path' });
  private reveal = h('button', { class: 'small', title: 'Show in Finder', aria: { label: 'Show in Finder' } }, icon('reveal'));
  private screen = h('div', { class: 'screen' });
  private message = h('div', { class: 'message', role: 'status' });
  private controls = h('div', { class: 'controls' });
  private facts = h('p', { class: 'facts' });
  private warning = h('p', { class: 'warning' });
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
    this.reveal.onclick = () => this.asset && window.stash.reveal(this.asset.id);
    parent.append(
      h('header', {}, h('div', { class: 'title' }, this.name, this.path), this.reveal),
      this.screen, this.controls, h('footer', {}, this.facts, this.warning),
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
    this.reveal.hidden = !asset;
    this.name.textContent = asset?.name ?? '';
    this.name.title = asset?.name ?? '';
    // The marks stop the browser from moving the leading slash when it shortens the start of the path.
    this.path.textContent = asset ? `\u200e${asset.path.slice(0, -asset.name.length - 1)}\u200e` : '';
    this.path.title = asset?.path ?? '';
    if (!asset) {
      this.use(null);
      this.say('Select an asset to see it here');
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
      this.say(`Can’t preview this file. ${e instanceof Error ? e.message : ''}`);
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

  private use(view: View | null): void {
    this.view?.clear();
    this.view = view;
    const drawsSound = view === this.sounds;
    this.renderer.domElement.hidden = drawsSound || !view;
    this.sounds.canvas.hidden = !drawsSound;
    this.screen.classList.toggle('empty', true);
    this.controls.hidden = true;
    this.controls.replaceChildren(...(view ? [view.transport ?? '', view.tools] : []));
    this.resize();
  }

  private say(text: string, busy = false): void {
    this.message.textContent = text;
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
