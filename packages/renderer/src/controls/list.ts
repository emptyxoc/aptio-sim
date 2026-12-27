export interface ListOptions {
  /** Height of the visible area, in the unit of `height` (rows by default). */
  viewport: number;
  /** Height of one entry. Default 1: the list then counts in rows. */
  height?: (index: number) => number;
  selectable?: (index: number) => boolean;
  /** Down on the last entry goes to the first one, and back. Default false. */
  wrap?: boolean;
  /** Scroll far enough to show the unselectable lines before the first and after the last entry. Default true. */
  revealEnds?: boolean;
}

/** Focus and scrolling of a list. Unselectable entries are skipped by the keyboard. */
export class ListModel {
  count = 0;
  /** Focused entry, -1 when nothing can be focused. */
  index = -1;
  /** Hidden height above the visible area. */
  scroll = 0;
  options: ListOptions;

  constructor(options: ListOptions) { this.options = options; }

  /**
   * New contents. Keeps `index` when it is still allowed, otherwise takes the nearest entry.
   * With `reveal` false the scroll position stays, even when the focus is out of view.
   */
  setCount(count: number, index = this.index, reveal = true): void {
    this.count = count;
    this.index = this.#nearest(index);
    if (reveal) this.reveal();
    else this.scroll = Math.max(0, Math.min(this.maxScroll(), this.scroll));
  }

  /** True when the focused entry is completely in view. */
  focusVisible(): boolean {
    if (this.index < 0) return false;
    const top = this.offsetOf(this.index) - this.scroll;
    return top >= 0 && top + this.height(this.index) <= this.options.viewport;
  }

  selectable(i: number): boolean {
    return i >= 0 && i < this.count && (this.options.selectable?.(i) ?? true);
  }

  height(i: number): number { return this.options.height?.(i) ?? 1; }

  total(): number {
    if (!this.options.height) return this.count;
    let h = 0;
    for (let i = 0; i < this.count; i++) h += this.height(i);
    return h;
  }

  maxScroll(): number { return Math.max(0, this.total() - this.options.viewport); }

  move(direction: 1 | -1): boolean {
    let i = this.index;
    for (let n = 0; n < this.count; n++) {
      i += direction;
      if (i < 0 || i >= this.count) {
        if (!this.options.wrap) break;
        i = i < 0 ? this.count - 1 : 0;
      }
      if (this.selectable(i)) return this.select(i);
    }
    // Nothing left to focus: show the unselectable rest, line by line.
    return this.scrollBy(direction * (this.count > 0 ? this.height(Math.max(0, Math.min(this.count - 1, this.index))) : 1));
  }

  page(direction: 1 | -1): boolean {
    if (this.index < 0) return this.scrollBy(direction * this.options.viewport);
    const target = this.offsetOf(this.index) + direction * Math.max(1, this.options.viewport - this.height(this.index));
    let best = this.index;
    for (let i = this.index + direction; i >= 0 && i < this.count; i += direction) {
      const past = direction > 0 ? this.offsetOf(i) > target : this.offsetOf(i) < target;
      if (past && best !== this.index) break;
      if (this.selectable(i)) best = i;
      if (past) break;
    }
    return best === this.index ? this.scrollBy(direction * this.options.viewport) : this.select(best);
  }

  /** First entry; when it has the focus already, the unselectable lines above it. */
  home(): boolean { return this.#edge(0, 1) || this.scrollTo(0); }
  end(): boolean { return this.#edge(this.count - 1, -1) || this.scrollTo(this.maxScroll()); }

  /** Focuses an entry. Returns true when something changed. */
  select(i: number): boolean {
    if (!this.selectable(i)) return false;
    const before = `${this.index}/${this.scroll}`;
    this.index = i;
    this.reveal();
    return before !== `${this.index}/${this.scroll}`;
  }

  /** Scrolls without moving the focus (wheel, scroll bar). */
  scrollBy(delta: number): boolean { return this.scrollTo(this.scroll + delta); }

  scrollTo(value: number): boolean {
    const next = Math.max(0, Math.min(this.maxScroll(), value));
    if (next === this.scroll) return false;
    this.scroll = next;
    return true;
  }

  /** Scrolls the least needed to show the focused entry. */
  reveal(): void {
    if (this.index >= 0) {
      const top = this.offsetOf(this.index);
      const bottom = top + this.height(this.index);
      if (top < this.scroll) this.scroll = top;
      if (bottom > this.scroll + this.options.viewport) this.scroll = bottom - this.options.viewport;
      if (this.options.revealEnds ?? true) {
        if (this.#edgeIndex(0, 1) === this.index && bottom <= this.options.viewport) this.scroll = 0;
        if (this.#edgeIndex(this.count - 1, -1) === this.index && this.total() - top <= this.options.viewport) this.scroll = this.maxScroll();
      }
    }
    this.scroll = Math.max(0, Math.min(this.maxScroll(), this.scroll));
  }

  offsetOf(i: number): number {
    if (!this.options.height) return i;
    let h = 0;
    for (let k = 0; k < i; k++) h += this.height(k);
    return h;
  }

  /** Entries that touch the visible area; `top` is relative to it and can be negative. */
  visible(): { index: number; top: number; height: number }[] {
    const out: { index: number; top: number; height: number }[] = [];
    let top = -this.scroll;
    for (let i = 0; i < this.count && top < this.options.viewport; i++) {
      const height = this.height(i);
      if (top + height > 0) out.push({ index: i, top, height });
      top += height;
    }
    return out;
  }

  #edge(from: number, step: 1 | -1): boolean {
    const i = this.#edgeIndex(from, step);
    return i < 0 ? this.scrollTo(step > 0 ? 0 : this.maxScroll()) : this.select(i);
  }

  #edgeIndex(from: number, step: 1 | -1): number {
    for (let i = from; i >= 0 && i < this.count; i += step) if (this.selectable(i)) return i;
    return -1;
  }

  #nearest(index: number): number {
    const at = Math.max(0, Math.min(this.count - 1, index));
    for (let d = 0; d < this.count; d++) {
      if (this.selectable(at + d)) return at + d;
      if (this.selectable(at - d)) return at - d;
    }
    return -1;
  }
}

/** Position of a scroll bar's thumb, in whole pixels (or cells). */
export function scrollThumb(track: { start: number; length: number }, total: number, viewport: number, scroll: number, minLength = 1): { start: number; length: number } {
  if (total <= viewport || total <= 0) return { start: track.start, length: track.length };
  const length = Math.max(minLength, Math.floor((track.length * viewport) / total));
  const start = track.start + Math.round(((track.length - length) * scroll) / (total - viewport));
  return { start, length };
}

/** Scroll value for a thumb dragged to `start`. */
export function scrollFromThumb(track: { start: number; length: number }, thumbLength: number, total: number, viewport: number, start: number): number {
  const room = track.length - thumbLength;
  if (room <= 0) return 0;
  return Math.round((Math.max(0, Math.min(room, start - track.start)) * Math.max(0, total - viewport)) / room);
}
