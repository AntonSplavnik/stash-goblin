import { h, icon } from './dom.ts';

const SHOW_MS = 4000;

// Screen readers only announce changes inside a region that was already on the page.
const region = h('div', { class: 'toasts', role: 'status' });
document.body.append(region);
let timer: ReturnType<typeof setTimeout> | undefined;

/** Confirms something that just happened. With an action, such as Undo, it stays until it's dismissed. */
export function toast(text: string, action?: { label: string; run: () => void }): void {
  clearTimeout(timer);
  const close = () => region.replaceChildren();
  if (!action) {
    region.replaceChildren(h('div', { class: 'toast' }, text));
    timer = setTimeout(close, SHOW_MS);
    return;
  }
  const act = h('button', { class: 'link' }, action.label);
  act.onclick = () => {
    close();
    action.run();
  };
  const dismiss = h('button', { class: 'small', title: 'Dismiss', aria: { label: 'Dismiss' } }, icon('close'));
  dismiss.onclick = close;
  region.replaceChildren(h('div', { class: 'toast' }, text, act, dismiss));
}
