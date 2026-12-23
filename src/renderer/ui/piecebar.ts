import type { Interact } from '../view/interact.ts';
import { MovingPiece, StatePiece } from '../view/pieces.ts';
import { choice, h } from './dom.ts';

/** Picks one of a model's pieces and moves it, for pieces that are hard to reach in the preview and for the keyboard. */
export class PieceBar {
  readonly elements: HTMLElement[];
  private interact: Interact;
  private select = h('select', { aria: { label: 'Piece' } });
  private control = h('span', { class: 'piece-control' });
  private amount = h('span', { class: 'count' });
  private restore = h('button', { class: 'button', title: 'Put every piece back where it was' }, 'Put back');
  private slider: HTMLInputElement | null = null;
  private shownState = -1;

  constructor(interact: Interact) {
    this.interact = interact;
    this.select.onchange = () => interact.choose(interact.pieces[Number(this.select.value)]);
    this.restore.onclick = () => interact.reset();
    this.elements = [this.select, this.control, this.amount, this.restore];
  }

  /** Lists the pieces of the model on show. */
  rebuild(): void {
    this.select.replaceChildren(...this.interact.pieces.map((piece, i) => h('option', { value: String(i) }, piece.name)));
    this.choose();
  }

  /** Shows the controls for the chosen piece. */
  choose(): void {
    const { chosen, pieces } = this.interact;
    this.slider = null;
    this.shownState = -1;
    this.control.replaceChildren();
    if (!chosen) return;
    this.select.value = String(pieces.indexOf(chosen));
    if (chosen instanceof MovingPiece) {
      const { min, max } = chosen.motion;
      const slider = (this.slider = h('input', { type: 'range', min: String(min), max: String(max), step: 'any', aria: { label: chosen.name } }));
      slider.oninput = () => this.interact.set(chosen, Number(slider.value));
      this.control.append(slider);
    }
    this.update();
  }

  /** Follows pieces as they move. */
  update(): void {
    const { chosen, isChanged } = this.interact;
    this.restore.disabled = !isChanged;
    if (chosen instanceof StatePiece && chosen.value !== this.shownState) {
      this.shownState = chosen.value;
      this.amount.textContent = '';
      const focused = this.control.contains(document.activeElement);
      this.control.replaceChildren(choice(chosen.name, chosen.states, chosen.states[chosen.value], (state) => this.interact.set(chosen, chosen.states.indexOf(state))));
      if (focused) this.control.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    }
    if (!this.slider || !(chosen instanceof MovingPiece)) return;
    const { kind, min, max } = chosen.motion;
    // A wheel may have gone around more than once, or backwards.
    const value = kind === 'spin' && (chosen.value < 0 || chosen.value > max) ? ((chosen.value % max) + max) % max : chosen.value;
    this.slider.value = String(value);
    this.slider.style.setProperty('--done', `${((value - min) / (max - min)) * 100}%`);
    const amount = kind === 'slide' ? `${Math.round((value / max) * 100)}%` : `${Math.round(Math.abs((value * 180) / Math.PI))}°`;
    this.amount.textContent = amount;
    this.slider.setAttribute('aria-valuetext', amount);
  }
}
