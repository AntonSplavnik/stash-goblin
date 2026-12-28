import type { Shown } from '../view/view.ts';

export interface Row {
  label: string;
  /** One for each model, in the same order. */
  values: string[];
  /** At least two models are on show, and not all of them have the same value. */
  differs: boolean;
}

/** Details come in this order, whichever model has them. */
const ORDER = ['Format', 'File size', 'Size', 'Triangles', 'Vertices', 'Materials', 'Textures', 'Bones', 'Clips'];

/** Lines up the details of several models. Null stands for a side with nothing on it, which leaves its column empty. */
export function compareDetails(models: ([string, string][] | null)[]): Row[] {
  const sides = models.map((rows) => rows && new Map(rows));
  const labels = [...new Set(sides.flatMap((side) => [...(side?.keys() ?? [])]))];
  const place = (label: string) => (ORDER.indexOf(label) + 1 || ORDER.length + 1);
  labels.sort((x, y) => place(x) - place(y));
  return labels.map((label) => {
    // A model without bones doesn't list any, which is worth saying next to one that has them.
    const values = sides.map((side) => (side ? side.get(label) ?? 'None' : ''));
    return { label, values, differs: new Set(values.filter((_, i) => sides[i])).size > 1 };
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
