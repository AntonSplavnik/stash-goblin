import { h, icon } from './dom.ts';

const KEYS: [keys: string[], does: string][] = [
  [['←', '→', '↑', '↓'], 'Move through your files'],
  [['Space'], 'Play or pause'],
  [[',', '.'], 'Step a video back or on by a frame'],
  [['F'], 'Fit the preview in view'],
  [['L'], 'Change the lighting'],
  [['⌘', 'F'], 'Search'],
  [['⌘', '1'], 'Show as a grid'],
  [['⌘', '2'], 'Show as a list'],
  [['⌘', 'R'], 'Show the file’s folder'],
  [['⌘', '['], 'Go back to where you were'],
  [['⌘', ']'], 'Go forward again'],
  [['⌃', '⌘', 'S'], 'Hide or show the sidebar'],
  [['⇧', '⌘', 'C'], 'Compare the file with another'],
  [['?'], 'Show all shortcuts'],
];
const PREVIEW_KEYS: [keys: string[], does: string][] = [
  [['←', '→', '↑', '↓'], 'Turn the model, move the image, skip through the sound, or step through the video'],
  [['+', '−'], 'Zoom in or out'],
];
const COMPARE_KEYS: [keys: string[], does: string][] = [
  [['⌃', '⌘', 'T'], 'Add another file'],
  [['⌃', '⌘', 'W'], 'Close the highlighted file'],
  [['X'], 'Swap the sides'],
  [['Esc'], 'Go back to one preview'],
];

const list = (rows: typeof KEYS) =>
  h('dl', { class: 'keys' }, ...rows.flatMap(([keys, does]) => [h('dt', {}, ...keys.map((k) => h('kbd', {}, k))), h('dd', {}, does)]));

/** Shown in the preview until a file is selected. */
export function welcomeTips(): HTMLElement {
  return h('div', { class: 'tips' },
    h('h2', {}, 'Select a file to preview it'),
    list(KEYS),
    h('p', {}, 'Drag any file from the list into Blender, Unity or Finder to use it there.'));
}

const dialog = h('dialog', { class: 'help', aria: { labelledby: 'help-title' } });
const done = h('button', { class: 'primary' }, 'Done');
done.onclick = () => dialog.close();
const title = h('h2', { id: 'help-title' }, 'Keyboard shortcuts');
dialog.append(title, list(KEYS.slice(0, -1)), h('h3', {}, 'While the preview is focused'), list(PREVIEW_KEYS), h('h3', {}, 'While comparing files'), list(COMPARE_KEYS), done);
// A click on the backdrop lands on the dialog itself.
dialog.onclick = (e) => e.target === dialog && dialog.close();
document.body.append(dialog);

export function showHelp(): void {
  if (!dialog.open) dialog.showModal();
}

export function helpButton(): HTMLButtonElement {
  const button = h('button', { class: 'small', title: 'Keyboard shortcuts (?)', aria: { label: 'Show keyboard shortcuts' } }, icon('help'));
  button.onclick = showHelp;
  return button;
}
