import type { PointerInput, Rect, SceneRegion } from '@aptio/contracts';
import type { Canvas, CanvasKit, Paint } from 'canvaskit-wasm';
import { Backdrop } from './backdrop.ts';
import type { FrameRecord, PlacedRegion } from './painter.ts';
import { Painter, contains, intersect } from './painter.ts';

/** Tells a double click from two single ones. */
export class DoubleClick {
  readonly #now: () => number;
  readonly #limit: number;
  #id: string | null = null;
  #at = 0;

  constructor(limitMs = 500, now: () => number = () => performance.now()) { this.#limit = limitMs; this.#now = now; }

  /** Call it for every click. True on the second click on the same element in time. */
  hit(id: string): boolean {
    const t = this.#now();
    const double = this.#id === id && t - this.#at <= this.#limit;
    this.#id = double ? null : id;
    this.#at = t;
    return double;
  }
}

/**
 * Keeps what the last frame drew and routes the pointer to it. A pack owns one Scene and calls
 * `frame` from `PackView.draw`, `pointer` from `PackView.pointer`, and so on.
 */
export class Scene {
  readonly #ck: CanvasKit;
  readonly #redraw: () => void;
  readonly #fill: Paint;
  readonly #picture: Paint;
  readonly #backdrop: Backdrop;
  #record: FrameRecord = { regions: [], masks: [], modalFrom: 0, hoverId: null, pressedId: null };
  #pointer: { x: number; y: number } | null = null;

  constructor(canvasKit: unknown, requestRedraw: () => void) {
    this.#ck = canvasKit as CanvasKit;
    this.#redraw = requestRedraw;
    this.#backdrop = new Backdrop(this.#ck);
    this.#fill = new this.#ck.Paint();
    this.#fill.setAntiAlias(false);
    this.#picture = new this.#ck.Paint();
    this.#picture.setAntiAlias(false);
  }

  frame(canvas: unknown, timeMs: number, draw: (p: Painter) => void): void {
    const next: FrameRecord = {
      regions: [], masks: [], modalFrom: 0, hoverId: this.#record.hoverId, pressedId: this.#record.pressedId,
    };
    this.#backdrop.begin();
    draw(new Painter(this.#ck, canvas as Canvas, { fill: this.#fill, picture: this.#picture }, next, timeMs, this.#backdrop));
    this.#record = next;
    // What lies under a resting pointer changes when a page or dialog opens.
    if (this.#pointer && this.#hover(this.#pointer.x, this.#pointer.y)) this.#redraw();
  }

  regions(): SceneRegion[] { return this.#record.regions.map((r) => r.region); }
  masks(): Rect[] { return this.#record.masks; }

  /** The top region that reacts at this point. */
  hit(x: number, y: number): PlacedRegion | null {
    const { regions, modalFrom } = this.#record;
    for (let i = regions.length - 1; i >= modalFrom; i--) {
      const r = regions[i]!;
      if (r.handlers && contains(r.region.rect, x, y) && (!r.clip || contains(r.clip, x, y))) return r;
    }
    return null;
  }

  pointer(e: PointerInput): void {
    if (e.type === 'leave') {
      this.#pointer = null;
      if (this.#record.hoverId !== null || this.#record.pressedId !== null) {
        this.#find(this.#record.pressedId)?.handlers?.release?.();
        this.#record.hoverId = null;
        this.#record.pressedId = null;
        this.#redraw();
      }
      return;
    }
    this.#pointer = { x: e.x, y: e.y };
    let changed = this.#hover(e.x, e.y);
    const top = this.hit(e.x, e.y);
    if (e.type === 'move') {
      const held = this.#find(this.#record.pressedId);
      if (held?.handlers?.drag) {
        held.handlers.drag(e.x, e.y);
        changed = true;
      }
    } else if (e.type === 'down') {
      this.#record.pressedId = top?.region.id ?? null;
      top?.handlers?.press?.(e.button, e.x, e.y);
      changed = true;
    } else if (e.type === 'up') {
      const held = this.#find(this.#record.pressedId);
      this.#record.pressedId = null;
      held?.handlers?.release?.();
      if (held && top && held.region.id === top.region.id) top.handlers?.click?.(e.button, e.x, e.y);
      changed = true;
    } else if (e.type === 'wheel') {
      this.#wheel(e.x, e.y, e.deltaY ?? 0);
      changed = true;
    }
    if (changed) this.#redraw();
  }

  cursor(): 'default' | 'pointer' | 'text' | 'none' {
    return this.#find(this.#record.hoverId)?.handlers?.cursor ?? 'default';
  }

  dispose(): void {
    this.#backdrop.dispose();
    this.#fill.delete();
    this.#picture.delete();
    this.#record = { regions: [], masks: [], modalFrom: 0, hoverId: null, pressedId: null };
  }

  #wheel(x: number, y: number, delta: number): void {
    const { regions, modalFrom } = this.#record;
    for (let i = regions.length - 1; i >= modalFrom; i--) {
      const r = regions[i]!;
      const area = r.clip ? intersect(r.region.rect, r.clip) : r.region.rect;
      if (r.handlers?.wheel && contains(area, x, y)) {
        r.handlers.wheel(delta);
        return;
      }
    }
  }

  #hover(x: number, y: number): boolean {
    const id = this.hit(x, y)?.region.id ?? null;
    if (id === this.#record.hoverId) return false;
    this.#record.hoverId = id;
    this.#find(id)?.handlers?.enter?.();
    return true;
  }

  #find(id: string | null): PlacedRegion | undefined {
    return id === null ? undefined : this.#record.regions.findLast((r) => r.region.id === id);
  }
}
