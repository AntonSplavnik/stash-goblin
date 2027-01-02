import type { Shown } from '../view/view.ts';

export interface Row {
  label: string;
  /** One for each file, in the same order. */
  values: string[];
  /** At least two files have this detail, and not all of them have the same value. */
  differs: boolean;
}

/** The details of a model. One that lacks any of them has none of those. */
const MODEL = ['Size', 'Triangles', 'Vertices', 'Materials', 'Textures', 'Bones', 'Clips'];
/** Details come in this order, whichever file has them. */
const ORDER = ['Format', 'File size', 'Dimensions', 'Range', 'Length', 'Channels', ...MODEL];
/** What a file has for a detail that its kind doesn't have, such as the triangles of a sound. */
const NOTHING = '–';

/** Lines up the details of several files. Null stands for a side with nothing on it, which leaves its column empty. */
export function compareDetails(files: ([string, string][] | null)[]): Row[] {
  const sides = files.map((rows) => rows && new Map(rows));
  const labels = [...new Set(sides.flatMap((side) => [...(side?.keys() ?? [])]))];
  const place = (label: string) => (ORDER.indexOf(label) + 1 || ORDER.length + 1);
  labels.sort((x, y) => place(x) - place(y));
  return labels.map((label) => {
    // A model without bones doesn't list any, which is worth saying next to one that has them.
    const none = (side: Map<string, string>) => (MODEL.includes(label) && MODEL.some((l) => side.has(l)) ? 'None' : NOTHING);
    const values = sides.map((side) => (side ? side.get(label) ?? none(side) : ''));
    return { label, values, differs: new Set(values.filter((value) => value && value !== NOTHING)).size > 1 };
  });
}

/** Width, height and depth, in metres or centimetres. Files that don't say what their units are just get the numbers. */
export function sizeText({ sides, known }: NonNullable<Shown['size']>): string {
  const small = known && Math.max(...sides) < 1;
  const short = (n: number) => {
    const value = small ? n * 100 : n;
    const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
    return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  };
  return `${sides.map(short).join(' × ')} ${known ? (small ? 'cm' : 'm') : 'units'}`;
}
