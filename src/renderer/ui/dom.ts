type Child = Node | string | null | undefined | false;
type Props<K extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[K], 'style' | 'dataset'>> & {
  class?: string;
  aria?: Record<string, string>;
};

/** Creates an element. Text is always added as text, so file names can't inject markup. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props<K> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  const { class: className, aria, ...rest } = props;
  if (className) element.className = className;
  for (const [name, value] of Object.entries(aria ?? {})) element.setAttribute(`aria-${name}`, value);
  Object.assign(element, rest);
  element.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return element;
}

const ICONS = {
  all: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
  model: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>',
  animation: '<circle cx="13.5" cy="4.5" r="2"/><path d="m6 10 4-2 3.5 1L12 14l3.5 2.5L15 21M12 14l-2 3.5L6 19M13.5 9l2 3H19"/>',
  texture: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="m4 16 4.5-4.5L13 16M12 15l3-3 5 5"/><circle cx="15" cy="8.5" r="1.2"/>',
  audio: '<path d="M4 10v4M8 6v12M12 9v6M16 4v16M20 10v4"/>',
  folder: '<path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L20 9.4M20 4v5.4h-5.4"/>',
  reveal: '<path d="M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.500v-11A1.5 1.5 0 0 1 5.500 6H10"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.3c-.7.4-1.1.9-1.1 1.700M12 16.500v.01"/>',
  play: '<path d="M7 4.500v15l12-7.500z" fill="currentColor"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="3.500"/>',
  loop: '<path d="M5 11V9.500A2.500 2.500 0 0 1 7.500 7H19l-3-3M19 13v1.500a2.500 2.500 0 0 1-2.500 2.500H5l3 3"/>',
  frame: '<path d="M4 9V5.500A1.500 1.500 0 0 1 5.500 4H9M15 4h3.500A1.500 1.500 0 0 1 20 5.500V9M20 15v3.500a1.500 1.500 0 0 1-1.500 1.500H15M9 20H5.500A1.500 1.500 0 0 1 4 18.500V15"/>',
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName): HTMLElement {
  const span = h('span', { class: 'icon', aria: { hidden: 'true' } });
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return span;
}

/** A button that stays pressed. */
export function toggle(label: string, title: string, pressed: boolean, change: (on: boolean) => void): HTMLButtonElement {
  const button = h('button', { class: 'toggle', title, aria: { pressed: String(pressed) } }, label);
  button.onclick = () => {
    const on = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(on));
    change(on);
  };
  return button;
}

/** A row of buttons where exactly one is chosen. */
export function choice<T extends string>(name: string, options: readonly T[], chosen: T, change: (value: T) => void): HTMLElement {
  const group = h('div', { class: 'choice', role: 'group', aria: { label: name } });
  for (const option of options) {
    const button = h('button', { aria: { pressed: String(option === chosen) } }, option);
    button.onclick = () => {
      for (const b of group.children) b.setAttribute('aria-pressed', String(b === button));
      change(option);
    };
    group.append(button);
  }
  return group;
}

export function fileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** "1 file", "2 files". */
export const plural = (n: number, word: string) => `${number(n)} ${word}${n === 1 ? '' : 's'}`;

export const number = (n: number) => n.toLocaleString('en-US');

/** Whether a path is a folder or lies inside it. */
export const inside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** A path for reading, with the home folder written as ~. */
export const tidyPath = (path: string) => path.replace(/^\/Users\/[^/]+(?=\/|$)/, '~');

/** A setting that survives restarts. */
export function remembered<T>(key: string, fallback: T): { get(): T; set(value: T): void } {
  let value = fallback;
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null) value = JSON.parse(saved);
  } catch {}
  return {
    get: () => value,
    set(next) {
      value = next;
      localStorage.setItem(key, JSON.stringify(next));
    },
  };
}
