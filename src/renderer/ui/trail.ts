/** The places that were visited, for Back and Forward. There's always one you're at. */
export class Trail<T> {
  private places: T[];
  private at = 0;
  private same: (a: T, b: T) => boolean;

  constructor(start: T, same: (a: T, b: T) => boolean) {
    this.places = [start];
    this.same = same;
  }

  get now(): T {
    return this.places[this.at];
  }

  /** Comes to a new place, after which there's no way forward. With `instead` it takes the place of the one you're at. */
  visit(place: T, instead = false): void {
    if (this.same(place, this.now)) {
      this.places[this.at] = place;
      return;
    }
    this.places.length = instead ? this.at : this.at + 1;
    // Typing something and deleting it again leads nowhere new.
    if (instead && this.at && this.same(place, this.places[this.at - 1])) this.places.pop();
    this.places.push(place);
    this.at = this.places.length - 1;
  }

  can(by: -1 | 1): boolean {
    return this.at + by >= 0 && this.at + by < this.places.length;
  }

  /** Goes back or forward. Stays where it is at the end. */
  go(by: -1 | 1): T {
    if (this.can(by)) this.at += by;
    return this.now;
  }

  /** Changes every place, such as when a folder moved. Null takes one out, except for the one you're at. */
  change(how: (place: T) => T | null): void {
    const { now } = this;
    const kept: T[] = [];
    let at = 0;
    for (const place of this.places) {
      const next = how(place) ?? (place === now ? place : null);
      if (!next) continue;
      // Without what was between them, two places can be the same.
      if (kept.length && this.same(next, kept.at(-1)!)) kept.pop();
      kept.push(next);
      if (place === now) at = kept.length - 1;
    }
    this.places = kept;
    this.at = Math.min(at, kept.length - 1);
  }
}
