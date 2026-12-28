import type { View } from '../view/view.ts';

const STEPS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Arrow keys and zoom keys while a preview is focused, so it doesn't need a mouse. Returns true if the key did something. */
export function steer(view: View | null, e: KeyboardEvent): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target !== e.currentTarget) return false;
  if (STEPS[e.key] && view?.nudge) view.nudge(...STEPS[e.key]);
  else if ((e.key === '+' || e.key === '=') && view?.zoom) view.zoom(1.2);
  else if ((e.key === '-' || e.key === '_') && view?.zoom) view.zoom(1 / 1.2);
  else return false;
  e.preventDefault();
  e.stopPropagation();
  return true;
}
