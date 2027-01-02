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
  video: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>',
  folder: '<path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  previous: '<path d="m15 6-6 6 6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L20 9.4M20 4v5.4h-5.4"/>',
  reveal: '<path d="M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.500v-11A1.5 1.5 0 0 1 5.500 6H10"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.3c-.7.4-1.1.9-1.1 1.700M12 16.500v.01"/>',
  play: '<path d="M7 4.500v15l12-7.500z" fill="currentColor"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="3.500"/>',
  back: '<path d="M17.500 6v12l-8.500-6z" fill="currentColor"/><path d="M6 6v12"/>',
  forward: '<path d="M6.500 6v12l8.500-6z" fill="currentColor"/><path d="M18 6v12"/>',
  loop: '<path d="M5 11V9.500A2.500 2.500 0 0 1 7.500 7H19l-3-3M19 13v1.500a2.500 2.500 0 0 1-2.500 2.500H5l3 3"/>',
  frame: '<path d="M4 9V5.500A1.500 1.500 0 0 1 5.500 4H9M15 4h3.500A1.500 1.500 0 0 1 20 5.500V9M20 15v3.500a1.500 1.500 0 0 1-1.500 1.500H15M9 20H5.500A1.500 1.500 0 0 1 4 18.500V15"/><circle cx="12" cy="12" r="2.500"/>',
  sort: '<path d="m3.500 16 3.500 3.500 3.500-3.500M7 19.500v-15M20.500 8 17 4.500 13.500 8M17 4.500v15"/>',
  sidebar: '<rect x="3.500" y="5" width="17" height="14" rx="2"/><path d="M9.500 5v14"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.500 6h.01M4.500 12h.01M4.500 18h.01" stroke-width="2.600"/>',
  textured: '<circle cx="12" cy="12" r="8.500"/><path d="M4 12l8-8M5 16 16 5M8 19.500 19.500 8M12 20l8-8"/>',
  clay: '<circle cx="12" cy="12" r="8.500" fill="currentColor" fill-opacity=".3"/><path d="M7.600 10.200a4.800 4.800 0 0 1 3.400-3.200"/>',
  wireframe: '<circle cx="12" cy="12" r="8.500"/><ellipse cx="12" cy="12" rx="3.600" ry="8.500"/><path d="M3.500 12h17"/>',
  floor: '<path d="M2.500 19.500 7 6.500h10l4.500 13zM4.700 13h14.600M10.300 6.500 9 19.500M13.700 6.500l1.300 13"/>',
  bones: '<path d="M17 10c.700-.700 1.690 0 2.500 0a2.500 2.500 0 1 0 0-5 .5.5 0 0 1-.5-.5 2.500 2.500 0 1 0-5 0c0 .810.700 1.800 0 2.500l-7 7c-.700.700-1.690 0-2.500 0a2.500 2.500 0 0 0 0 5c.280 0 .5.220.5.500a2.500 2.500 0 1 0 5 0c0-.810-.700-1.800 0-2.500z"/>',
  spin: '<path d="M12 3.500v9"/><path d="M8.500 9.700C5.200 10.300 3 11.600 3 13c0 2.200 4 4 9 4 .9 0 1.800-.100 2.600-.200"/><path d="M15.500 9.700c3.300.600 5.500 1.900 5.500 3.300 0 1-.800 1.900-2.200 2.600"/><path d="m12.500 14.700 2.300 2.100-2 2.300"/>',
  bulb: '<path d="M9 17.500h6M10.300 20.500h3.400M9 17.500c0-1.700-.500-2.400-1.300-3.300a5.800 5.800 0 1 1 8.600 0c-.800.900-1.300 1.600-1.300 3.300"/>',
  turn: '<path d="M20 12a8 8 0 1 1-2.400-5.700L20 8.500"/><path d="M20 4v4.500h-4.500"/>',
  copy: '<rect x="8.500" y="8.500" width="12" height="12" rx="2"/><path d="M15.500 5.500V5a1.500 1.500 0 0 0-1.500-1.500H5A1.500 1.500 0 0 0 3.500 5v9A1.500 1.500 0 0 0 5 15.500h.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.500v2M12 19.500v2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M2.500 12h2M19.500 12h2M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400"/>',
  moon: '<path d="M19.500 14.500A7.500 7.500 0 0 1 9.500 4.500a7.500 7.500 0 1 0 10 10z"/>',
  appearance: '<circle cx="12" cy="12" r="8.500"/><path d="M12 3.500a8.500 8.500 0 0 1 0 17z" fill="currentColor"/>',
  compare: '<rect x="3.500" y="5" width="17" height="14" rx="2"/><path d="M12 5v14"/>',
  swap: '<path d="M4.500 8.500h14M15 5l3.500 3.500L15 12M19.500 15.500h-14M9 12l-3.500 3.500L9 19"/>',
  link: '<path d="M10 13.500a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10.500a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"/>',
  ruler: '<rect x="2.500" y="8" width="19" height="8" rx="1.500"/><path d="M6.500 8v3M10 8v4M13.500 8v3M17 8v4"/>',
  tile: '<rect x="3.500" y="3.500" width="17" height="17" rx="2"/><path d="M12 3.500v17M3.500 12h17"/>',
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

/** A small button that only shows an icon. Its name and shortcut show on hover. */
export function tool(name: IconName, label: string, run: () => void, key = ''): HTMLButtonElement {
  const button = h('button', { class: 'tool', title: key ? `${label} (${key})` : label, aria: { label } }, icon(name));
  button.onclick = run;
  return button;
}

/** An icon button that stays pressed. */
export function toolToggle(name: IconName, label: string, pressed: boolean, change: (on: boolean) => void): HTMLButtonElement {
  const button = tool(name, label, () => {
    const on = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(on));
    change(on);
  });
  button.setAttribute('aria-pressed', String(pressed));
  return button;
}

/** A native menu behind an icon. It looks pressed while something other than the first option, the usual one, is chosen. */
export function toolMenu<T extends string>(name: IconName, label: string, options: readonly T[], chosen: T, change: (value: T) => void, key = ''): HTMLElement {
  const select = h('select', { aria: { label } });
  for (const option of options) select.append(h('option', { value: option, selected: option === chosen }, option));
  select.onchange = () => change(select.value as T);
  const title = `${label}: ${chosen}${key && ` (${key})`}`;
  return h('label', { class: `tool menu${chosen === options[0] ? '' : ' chosen'}`, title }, icon(name), select);
}

/** An on/off switch. The knob moves, so on and off differ by more than colour. */
export function onOff(label: string, title: string, on: boolean, change: (on: boolean) => void): HTMLButtonElement {
  const button = h('button', { class: 'switch', role: 'switch', title, aria: { checked: String(on), label } }, h('span', { class: 'knob' }));
  button.onclick = () => {
    const next = button.getAttribute('aria-checked') !== 'true';
    button.setAttribute('aria-checked', String(next));
    change(next);
  };
  return button;
}

/** One labelled line of the settings under the preview. */
export function option(label: string, ...controls: Child[]): HTMLElement {
  return h('div', { class: 'option' }, h('span', { class: 'option-label' }, label), h('div', { class: 'option-controls' }, ...controls));
}

/** A thin line between groups of tools. */
export const divider = () => h('span', { class: 'divider', aria: { hidden: 'true' } });

/** A row of buttons where exactly one is chosen. With icons, the names show on hover. */
export function choice<T extends string>(name: string, options: readonly T[], chosen: T, change: (value: T) => void, icons?: Record<T, IconName>): HTMLElement {
  const group = h('div', { class: `choice${icons ? ' icons' : ''}`, role: 'group', aria: { label: name } });
  for (const option of options) {
    const button = icons
      ? h('button', { class: 'tool', title: option, aria: { label: option, pressed: String(option === chosen) } }, icon(icons[option]))
      : h('button', { aria: { pressed: String(option === chosen) } }, option);
    button.onclick = () => {
      for (const b of group.children) b.setAttribute('aria-pressed', String(b === button));
      change(option);
    };
    group.append(button);
  }
  return group;
}

/** A colour from the stylesheet, for drawing on a canvas or in 3D. Pages without the stylesheet get the fallback. */
export function themeColor(name: string, fallback = '#888888'): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim() || fallback;
}

const themeWatchers: (() => void)[] = [];

/** Runs when the app switches between light and dark. */
export const onTheme = (run: () => void) => themeWatchers.push(run);

/** Draws the page light or dark: style.css keys its colours to data-theme. */
export function setTheme(dark: boolean): void {
  const theme = dark ? 'dark' : 'light';
  if (document.documentElement.dataset.theme === theme) return;
  document.documentElement.dataset.theme = theme;
  for (const run of themeWatchers) run();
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

/** The folder a file is in. */
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/'));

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
