import { type Asset, type Look, PLAIN_LOOK, THUMB_FAILED, THUMB_READY } from '../../shared/types.ts';
import { h, icon, toggle } from './dom.ts';

const SEARCH_DELAY_MS = 150;

/** The panel beside a model for choosing which image goes on which part. */
export class PainterPanel {
  readonly element: HTMLElement;
  onChange: (look: Look) => void = () => {};
  onPart: (part: string) => void = () => {};
  onClose: () => void = () => {};
  /** Copy the image for the whole model to the rest of the folder. */
  onSpread: () => void = () => {};
  private parts = h('div', { class: 'clips', role: 'group', aria: { label: 'Part to change' } });
  private search = h('input', { type: 'search', placeholder: 'marpat, camo, _D…', spellcheck: false, aria: { label: 'Search textures' } });
  private images = h('div', { class: 'swatches', role: 'group', aria: { label: 'Textures' } });
  private options = h('div', { class: 'tools' });
  private asset: Asset | null = null;
  private look: Look = PLAIN_LOOK;
  private part = '*';
  private found: Asset[] = [];
  private turn = 0;
  /** An image was chosen or removed since the panel opened, so that can be copied to the folder. */
  private changed = false;
  private typing: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const close = h('button', { class: 'small', title: 'Close', aria: { label: 'Close textures' } }, icon('close'));
    close.onclick = () => this.onClose();
    this.element = h('section', { class: 'painter', hidden: true, aria: { label: 'Textures' } },
      h('header', {}, h('h2', {}, 'Textures'), close),
      h('p', {}, 'Pick a part here or click it on the model, then choose an image.'),
      this.parts,
      h('label', { class: 'search' }, icon('search'), this.search),
      this.images,
      this.options);
    this.element.onkeydown = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      this.onClose();
    };
    this.search.oninput = () => {
      clearTimeout(this.typing);
      this.typing = setTimeout(() => this.find(), SEARCH_DELAY_MS);
    };
    window.stash.onThumb((update) => {
      const image = this.found.find((a) => a.id === update.id);
      if (!image) return;
      image.thumb = update.thumb;
      this.drawImages();
    });
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  open(asset: Asset, look: Look, names: string[]): void {
    this.asset = asset;
    this.look = look;
    this.element.hidden = false;
    this.changed = false;
    this.parts.replaceChildren(...['Whole model', ...(names.length > 1 ? names : [])].map((name, i) => {
      const part = i ? String(i - 1) : '*';
      const chip = h('button', { class: 'chip', title: name }, h('span', { class: 'label' }, name));
      chip.dataset.part = part;
      chip.onclick = () => this.choosePart(part);
      return chip;
    }));
    this.search.value = '';
    this.choosePart('*');
    this.find();
  }

  close(): void {
    this.element.hidden = true;
    this.found = [];
    window.stash.wantThumbs([], 'panel');
  }

  choosePart(part: string): void {
    this.part = part;
    for (const chip of this.parts.children as Iterable<HTMLElement> & HTMLCollection) {
      chip.setAttribute('aria-pressed', String((chip as HTMLElement).dataset.part === part));
      if ((chip as HTMLElement).dataset.part === part) chip.scrollIntoView({ block: 'nearest' });
    }
    this.onPart(part);
    this.drawImages();
    this.drawOptions();
  }

  /** Keeps the panel in step when the look changes elsewhere, such as by turning the model. */
  setLook(look: Look): void {
    this.look = look;
    this.drawImages();
    this.drawOptions();
  }

  private change(change: Partial<Look>): void {
    this.changed = true;
    this.setLook({ ...this.look, ...change });
    this.onChange(this.look);
  }

  private async find(): Promise<void> {
    if (!this.asset) return;
    const turn = ++this.turn;
    const found = await window.stash.nearbyTextures(this.asset.id, this.search.value);
    if (turn !== this.turn || !this.isOpen) return;
    this.found = found;
    this.images.scrollTop = 0;
    this.drawImages();
    window.stash.wantThumbs(found.filter((a) => !a.thumb).map((a) => a.id), 'panel');
  }

  private drawImages(): void {
    const { paint } = this.look;
    const chosen = paint[this.part];
    const none = this.swatch('None', h('div', { class: 'placeholder' }, icon('close')), !chosen, () => {
      const { [this.part]: _gone, ...rest } = paint;
      this.change({ paint: rest });
    });
    const tiles = this.found.map((a) => {
      const picture = a.thumb === THUMB_READY
        ? h('img', { alt: '', src: `stash://thumb/${a.key}` })
        : h('div', { class: `placeholder${a.thumb === THUMB_FAILED ? '' : ' waiting'}` }, icon('texture'));
      return this.swatch(a.name.slice(0, -a.ext.length - 1), picture, chosen === a.path, () => this.change({ paint: { ...paint, [this.part]: a.path } }), a.path);
    });
    const focused = [...this.images.children].indexOf(document.activeElement as Element);
    this.images.replaceChildren(none, ...tiles);
    if (focused >= 0) (this.images.children[focused] as HTMLElement | undefined)?.focus();
    if (!this.found.length) this.images.append(h('p', {}, this.search.value ? `No textures match “${this.search.value}”` : 'There are no textures in your library yet'));
  }

  private swatch(name: string, picture: Node, pressed: boolean, pick: () => void, title = 'Use no image on this part'): HTMLElement {
    const button = h('button', { class: 'swatch', title, aria: { pressed: String(pressed) } }, h('span', { class: 'shot' }, picture), h('span', { class: 'label' }, name));
    button.onclick = pick;
    return button;
  }

  private drawOptions(): void {
    const painted = Object.keys(this.look.paint).length > 0;
    const clear = h('button', { class: 'toggle' }, 'Remove all');
    clear.onclick = () => this.change({ paint: {}, flip: false });
    const all = h('button', { class: 'toggle', title: 'Give every model in this folder the same image. Images on single parts aren’t copied.' }, 'Use on whole folder');
    all.onclick = () => this.onSpread();
    // Nothing to copy if only single parts have images.
    const canSpread = this.look.paint['*'] || (this.changed && !painted);
    this.options.replaceChildren(
      ...(painted ? [toggle('Flip', 'Turn the image upside down. Try this if the picture lands in the wrong places.', this.look.flip, (flip) => this.change({ flip })), clear] : []),
      ...(canSpread ? [all] : []),
    );
  }
}
