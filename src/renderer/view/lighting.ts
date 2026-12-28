import { DataTexture, DataUtils, EquirectangularReflectionMapping, HalfFloatType, LinearFilter, RGBAFormat, Vector3 } from 'three';
import { type Lighting, LIGHTINGS } from '../../shared/types.ts';
import { remembered } from '../ui/dom.ts';

type Color = readonly [r: number, g: number, b: number];

/** A place to look at a model in. The colours belong to the scene, so they're the same in the light and dark appearance. */
export interface Setup {
  /** What the surroundings look like in a direction, in linear light. Shiny surfaces mirror it, and it fills the shadows. */
  around(direction: Vector3): Color;
  /** The one light that casts a shadow: where it comes from, and how soft and dark the shadow is. */
  key: { from: Vector3; color: string; intensity: number; blur: number; shadow: number };
  /** Behind the model, from the middle to the edges. */
  backdrop: [string, string];
  /** Lines that show up against the backdrop: the floor grid's and the wireframe's. */
  lines: { major: string; minor: string; wire: string };
}

const direction = (x: number, y: number, z: number) => new Vector3(x, y, z).normalize();
const mix = (a: Color, b: Color, t: number): Color => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const add = (a: Color, b: Color, amount: number): Color => [a[0] + b[0] * amount, a[1] + b[1] * amount, a[2] + b[2] * amount];
const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** A sky over a floor, with an edge at the horizon that a glossy surface shows as a line. */
function sky(up: number, zenith: Color, horizon: Color, ground: Color): Color {
  return mix(ground, mix(horizon, zenith, Math.max(0, up) ** 0.6), smooth(-0.03, 0.03, up));
}

/** A rectangular lamp in the direction `at`. Returns how much of it a direction hits, from 0 to 1. */
function panel(at: Vector3, width: number, height: number): (d: Vector3) => number {
  const right = new Vector3(0, 1, 0).cross(at).normalize();
  const up = at.clone().cross(right);
  return (d) => {
    const ahead = d.dot(at);
    if (ahead <= 0) return 0;
    const x = Math.abs(d.dot(right) / ahead) / width;
    const y = Math.abs(d.dot(up) / ahead) / height;
    return (1 - smooth(0.9, 1.1, x)) * (1 - smooth(0.9, 1.1, y));
  };
}

const DARK_LINES = { major: '#4a4a4d', minor: '#2a2a2c', wire: '#c4c4c4' };

function daylight(): Setup {
  const from = direction(0.6, 1, 0.55);
  return {
    around(d) {
      const near = Math.max(0, d.dot(from));
      return add(sky(d.y, [0.16, 0.32, 0.72], [0.72, 0.84, 1], [0.27, 0.25, 0.22]), [1, 0.93, 0.8], near ** 40 * 0.8 + near ** 1500 * 40);
    },
    key: { from, color: '#fff3e0', intensity: 3.6, blur: 1.5, shadow: 0.42 },
    backdrop: ['#d3dfeb', '#a3b6c9'],
    lines: { major: '#7f90a1', minor: '#b0c0cf', wire: '#33414f' },
  };
}

function overcast(): Setup {
  return {
    around: (d) => sky(d.y, [1.05, 1.08, 1.12], [0.62, 0.65, 0.68], [0.2, 0.2, 0.19]),
    key: { from: direction(0.15, 1, 0.2), color: '#ffffff', intensity: 0.5, blur: 14, shadow: 0.2 },
    backdrop: ['#d5d8da', '#adb1b5'],
    lines: { major: '#8b9095', minor: '#bbbfc3', wire: '#3c4044' },
  };
}

function sunset(): Setup {
  const from = direction(0.95, 0.55, 0.35);
  const side = direction(from.x, 0, from.z);
  return {
    around(d) {
      const toward = smooth(-0.6, 1, d.dot(side));
      const near = Math.max(0, d.dot(from));
      const horizon = mix([0.2, 0.17, 0.28], [1.5, 0.55, 0.16], toward);
      return add(sky(d.y, [0.12, 0.17, 0.36], horizon, [0.07, 0.055, 0.05]), [1, 0.5, 0.18], near ** 30 * 1.5 + near ** 1200 * 40);
    },
    key: { from, color: '#ffa766', intensity: 3.6, blur: 2.5, shadow: 0.5 },
    backdrop: ['#7d6067', '#2f2738'],
    lines: { major: '#9a7f86', minor: '#66525c', wire: '#e2d3d3' },
  };
}

/** One lamp and next to nothing else, so all there is to see on the far side is what the surface mirrors. */
function darkRoom(): Setup {
  const from = direction(0.85, 0.9, 0.45);
  const lamp = panel(from, 0.22, 0.22);
  const pane = panel(direction(-0.9, 0.25, 0.3), 0.25, 0.5);
  return {
    around: (d) => add(add([0.012, 0.012, 0.014], [1, 0.86, 0.68], lamp(d) * 22), [0.45, 0.65, 1], pane(d) * 1.4),
    key: { from, color: '#ffe2bd', intensity: 2, blur: 4, shadow: 0.6 },
    backdrop: ['#1e1d1c', '#080808'],
    lines: DARK_LINES,
  };
}

/** Long lamps, as in a car studio. Their reflections are sharp streaks on polish and wide smears on rough parts. */
function stripLights(): Setup {
  const strips = [panel(direction(-1, 0.35, 0.45), 0.12, 1.6), panel(direction(1, 0.35, 0.1), 0.12, 1.6), panel(direction(0.25, 1, 0.3), 1.6, 0.14)];
  return {
    around: (d) => add([0.03, 0.03, 0.033], [1, 1, 1], strips.reduce((sum, strip) => sum + strip(d), 0) * 5.5),
    key: { from: direction(0.25, 1, 0.3), color: '#ffffff', intensity: 0.7, blur: 8, shadow: 0.45 },
    backdrop: ['#2a2b2e', '#0d0d0e'],
    lines: DARK_LINES,
  };
}

/** Every lighting but Studio, which `Stage` has itself because thumbnails are always made in it. */
export const SETUPS: Record<Exclude<Lighting, 'Studio'>, Setup> = {
  Daylight: daylight(), Overcast: overcast(), Sunset: sunset(), 'Dark room': darkRoom(), 'Strip lights': stripLights(),
};

/** Draws the surroundings as a picture of the whole sphere around the model, for three to light it with. */
export function panorama({ around }: Setup, width = 1024): DataTexture {
  const height = width / 2;
  const pixels = new Uint16Array(width * height * 4);
  const d = new Vector3();
  for (let row = 0, i = 0; row < height; row++) {
    // Rows go from the bottom up, and columns the way three reads such a picture.
    const lift = ((row + 0.5) / height - 0.5) * Math.PI;
    for (let column = 0; column < width; column++, i += 4) {
      const turn = ((column + 0.5) / width - 0.5) * Math.PI * 2;
      d.set(Math.cos(lift) * Math.cos(turn), Math.sin(lift), Math.cos(lift) * Math.sin(turn));
      around(d).forEach((value, channel) => (pixels[i + channel] = DataUtils.toHalfFloat(value)));
      pixels[i + 3] = DataUtils.toHalfFloat(1);
    }
  }
  const texture = new DataTexture(pixels, width, height, RGBAFormat, HalfFloatType, EquirectangularReflectionMapping);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// ---- the setting, which every model view, its toolbar and the menu bar share

const setting = remembered<Lighting>('lighting', 'Studio');
if (!LIGHTINGS.includes(setting.get())) setting.set('Studio');
const watchers: (() => void)[] = [];

export const lightingNow = () => setting.get();
export const nextLighting = () => LIGHTINGS[(LIGHTINGS.indexOf(setting.get()) + 1) % LIGHTINGS.length];
/** Runs when another lighting is chosen. */
export const onLighting = (run: () => void) => watchers.push(run);

export function setLighting(lighting: Lighting): void {
  if (lighting === setting.get()) return;
  setting.set(lighting);
  for (const run of watchers) run();
}
