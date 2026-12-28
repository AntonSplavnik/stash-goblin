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

/**
 * Runs on a right-click or Control-click that doesn't move. Dragging with the right button moves the camera, and macOS
 * reports the click before it's known which of the two it is, so this waits for the button to come up.
 */
export function onRightClick(element: HTMLElement, run: () => void): void {
  let pressed: { x: number; y: number } | null = null;
  element.addEventListener('pointerdown', (e) => {
    pressed = e.button === 2 || (e.button === 0 && e.ctrlKey) ? { x: e.clientX, y: e.clientY } : null;
  });
  element.addEventListener('pointerup', (e) => {
    if (pressed && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < 4) run();
    pressed = null;
  });
}
