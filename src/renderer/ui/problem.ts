import type { Asset, Root } from '../../shared/types.ts';
import { EmptyModel } from '../view/load.ts';
import { h, inside } from './dom.ts';

/** What to show in place of a preview that failed. `otherwise` says how to open the file in another app. */
export async function explainFailure(asset: Asset, e: unknown, otherwise: string): Promise<HTMLElement> {
  const roots = await window.stash.roots();
  const away = roots.find((r) => (r.offline || r.missing) && inside(asset.path, r.path));
  return away ? unreachable(away) : explain(e, otherwise);
}

function explain(e: unknown, otherwise: string): HTMLElement {
  const empty = e instanceof EmptyModel;
  return h('div', { class: 'problem' },
    h('h2', {}, empty ? 'This file is empty' : 'Unable to preview this file'),
    h('p', {}, e instanceof Error ? e.message : ''),
    h('p', {}, empty
      ? 'The model it points to is often in another folder, such as “Mesh”. Try searching for part of its name.'
      : `Another app may still open it. ${otherwise}`));
}

/** The file is fine, but its folder can't be reached right now. */
function unreachable(root: Root): HTMLElement {
  if (root.offline) {
    return h('div', { class: 'problem' },
      h('h2', {}, 'The drive isn’t connected'),
      h('p', {}, `“${root.name}” is on a drive that’s unplugged. Connect it to preview this file. The library shows it again by itself.`));
  }
  const locate = h('button', { class: 'primary' }, 'Locate folder…');
  locate.onclick = () => void window.stash.locateRoot(root.path);
  return h('div', { class: 'problem' },
    h('h2', {}, `Can’t find “${root.name}”`),
    h('p', {}, 'The library folder this file was in was moved, renamed or deleted.'),
    locate);
}
