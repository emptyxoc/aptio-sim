import type { Rect } from '@aptio/contracts';
import type { Painter } from '@aptio/renderer';
import { BoardWindow } from './window.ts';

export interface Face { font: Parameters<Painter['text']>[0]; baseline: number; line: number; measure(text: string): number }

export const middle = (room: number, used: number): number => Math.trunc((room - used) / 2);

/** A window that writes in the letters of the board. */
export abstract class DrawnWindow extends BoardWindow {
  protected abstract face(size: number): Face | null;
  /** Colour of ordinary text. */
  protected get ink(): number { return 0xffffffff; }

  /** `y` is the top of the line. */
  protected write(p: Painter, text: string, x: number, y: number, argb = this.ink, size = 18): void {
    const f = this.face(size);
    if (f) p.text(f.font, text, x, y + f.baseline, argb);
  }

  protected right(p: Painter, text: string, x: number, y: number, argb = this.ink, size = 18): void {
    const f = this.face(size);
    if (f) p.text(f.font, text, x - f.measure(text), y + f.baseline, argb);
  }

  protected centre(p: Painter, text: string, r: Rect, argb = this.ink, size = 18): void {
    const f = this.face(size);
    if (f) p.text(f.font, text, r.x + middle(r.width, f.measure(text)), r.y + middle(r.height, f.line) + f.baseline, argb);
  }
}
