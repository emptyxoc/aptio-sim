import { Backdrop } from './backdrop.ts';
import type { Rect, SceneRegion } from '@aptio/contracts';
import type { Canvas, CanvasKit, Paint } from 'canvaskit-wasm';
import type { TextFont } from './fonts.ts';
import type { Picture } from './pictures.ts';
import type { Argb } from './colours.ts';
import type { WrapRule } from './text.ts';
import { toSkia } from './colours.ts';
import { cutText, wrapText } from './text.ts';

export interface PictureOptions {
  /** Part of the picture; default all of it. */
  src?: Rect;
  /** Drawn size; default the source size. */
  width?: number;
  height?: number;
  alpha?: number;
  /** Replace the picture's colours, keep its transparency. */
  tint?: Argb;
  /** Sampling when the size changes. Default 'nearest'. */
  filter?: 'nearest' | 'linear';
  flipX?: boolean;
  flipY?: boolean;
}

export interface TextOptions {
  /** 'left' (default): x is the pen start. 'right': x is the edge after the last pixel. 'centre': x is the middle. */
  align?: 'left' | 'right' | 'centre';
  /** Cut to this width with `ellipsis` (default '...'; '' cuts hard). */
  maxWidth?: number;
  ellipsis?: string;
}

export interface GradientStop { at: number; argb: Argb }

/** What happens on a region. Coordinates are native screen pixels. */
export interface RegionHandlers {
  /** Released on the region it was pressed on. */
  click?: (button: 0 | 1 | 2, x: number, y: number) => void;
  press?: (button: 0 | 1 | 2, x: number, y: number) => void;
  /** Pointer moved while pressed on this region: scroll bars, sliders, curve points. */
  drag?: (x: number, y: number) => void;
  release?: () => void;
  /** Pointer came over the region (once per entry). */
  enter?: () => void;
  wheel?: (deltaY: number) => void;
  cursor?: 'default' | 'pointer' | 'text' | 'none';
}

export interface PlacedRegion { region: SceneRegion; handlers: RegionHandlers | null; clip: Rect | null }

/** Records of one frame, shared with `Scene`. */
export interface FrameRecord {
  regions: PlacedRegion[];
  masks: Rect[];
  /** Index in `regions` below which nothing reacts to the pointer (an open dialog). */
  modalFrom: number;
  hoverId: string | null;
  pressedId: string | null;
}

/**
 * Drawing in native pixels for one frame. Rectangles are filled without smoothing, so edges on
 * whole pixels are exact.
 */
export class Painter {
  readonly #canvas: Canvas;
  readonly timeMs: number;
  readonly #ck: CanvasKit;
  readonly #fill: Paint;
  readonly #pic: Paint;
  readonly #record: FrameRecord;
  readonly #backdrop: Backdrop;
  #clip: Rect | null = null;
  #layers = 0;

  constructor(ck: CanvasKit, canvas: Canvas, paints: { fill: Paint; picture: Paint }, record: FrameRecord, timeMs: number, backdrop = new Backdrop(ck)) {
    this.#ck = ck;
    this.#canvas = canvas;
    this.timeMs = timeMs;
    this.#fill = paints.fill;
    this.#pic = paints.picture;
    this.#record = record;
    this.#backdrop = backdrop;
  }

  /** Every drawing outside `picture` reports its place, or an old backdrop could cover it. */
  #touch(x: number, y: number, width: number, height: number, margin = 0): void {
    const r = { x: x - margin, y: y - margin, width: width + 2 * margin, height: height + 2 * margin };
    this.#backdrop.touch(this.#clip ? intersect(this.#clip, r) : r);
  }

  // ----- shapes

  clear(argb: Argb): void {
    this.#canvas.clear(toSkia(argb));
    if (this.#clip || this.#layers > 0) this.#touch(-1e6, -1e6, 2e6, 2e6); else this.#backdrop.cleared(argb);
  }

  rect(r: Rect, argb: Argb): void {
    if (r.width <= 0 || r.height <= 0) return;
    this.#touch(r.x, r.y, r.width, r.height, 1);
    this.#fill.setColor(toSkia(argb));
    this.#canvas.drawRect4f(r.x, r.y, r.x + r.width, r.y + r.height, this.#fill);
  }

  /** Outline inside `r`, `line` pixels thick. */
  frame(r: Rect, argb: Argb, line = 1): void {
    this.rect({ ...r, height: line }, argb);
    this.rect({ ...r, y: r.y + r.height - line, height: line }, argb);
    this.rect({ x: r.x, y: r.y + line, width: line, height: r.height - 2 * line }, argb);
    this.rect({ x: r.x + r.width - line, y: r.y + line, width: line, height: r.height - 2 * line }, argb);
  }

  /** Smoothed corners. */
  roundRect(r: Rect, radius: number, argb: Argb): void {
    this.#touch(r.x, r.y, r.width, r.height, 1);
    this.#fill.setColor(toSkia(argb));
    this.#fill.setAntiAlias(true);
    this.#canvas.drawRRect(this.#ck.RRectXY(this.#ck.XYWHRect(r.x, r.y, r.width, r.height), radius, radius), this.#fill);
    this.#fill.setAntiAlias(false);
  }

  gradient(r: Rect, stops: GradientStop[], direction: 'down' | 'right' = 'down'): void {
    if (r.width <= 0 || r.height <= 0 || stops.length === 0) return;
    const ck = this.#ck;
    this.#touch(r.x, r.y, r.width, r.height, 1);
    const end = direction === 'down' ? [r.x, r.y + r.height] : [r.x + r.width, r.y];
    const shader = ck.Shader.MakeLinearGradient([r.x, r.y], end, stops.map((s) => toSkia(s.argb)), stops.map((s) => s.at), ck.TileMode.Clamp);
    this.#fill.setColor(ck.BLACK);
    this.#fill.setShader(shader);
    this.#canvas.drawRect4f(r.x, r.y, r.x + r.width, r.y + r.height, this.#fill);
    this.#fill.setShader(null);
    shader.delete();
  }

  /** Straight line; smoothed unless it is horizontal or vertical. */
  line(x0: number, y0: number, x1: number, y1: number, argb: Argb, thickness = 1): void {
    if (x0 === x1 || y0 === y1) {
      this.rect({
        x: Math.min(x0, x1), y: Math.min(y0, y1),
        width: x0 === x1 ? thickness : Math.abs(x1 - x0), height: y0 === y1 ? thickness : Math.abs(y1 - y0),
      }, argb);
      return;
    }
    this.polyline([{ x: x0, y: y0 }, { x: x1, y: y1 }], argb, thickness);
  }

  polyline(points: { x: number; y: number }[], argb: Argb, thickness = 1): void {
    this.#touchPoints(points, thickness + 1);
    const ck = this.#ck;
    const p = this.#fill;
    p.setColor(toSkia(argb));
    p.setAntiAlias(true);
    p.setStyle(ck.PaintStyle.Stroke);
    p.setStrokeWidth(thickness);
    for (let i = 1; i < points.length; i++) {
      this.#canvas.drawLine(points[i - 1]!.x, points[i - 1]!.y, points[i]!.x, points[i]!.y, p);
    }
    p.setStyle(ck.PaintStyle.Fill);
    p.setAntiAlias(false);
  }

  /** Filled, smoothed shape through the points. */
  #touchPoints(points: { x: number; y: number }[], margin: number): void {
    if (points.length === 0) return;
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    this.#touch(x, y, Math.max(...xs) - x, Math.max(...ys) - y, margin);
  }

  polygon(points: { x: number; y: number }[], argb: Argb): void {
    this.#touchPoints(points, 1);
    if (points.length < 3) return;
    const path = this.#ck.Path.MakeFromSVGString(`M${points.map((p) => `${p.x} ${p.y}`).join('L')}Z`);
    if (!path) return;
    this.#fill.setColor(toSkia(argb));
    this.#fill.setAntiAlias(true);
    this.#canvas.drawPath(path, this.#fill);
    this.#fill.setAntiAlias(false);
    path.delete();
  }

  circle(x: number, y: number, radius: number, argb: Argb): void {
    this.#touch(x, y, 0, 0, radius + 1);
    this.#fill.setColor(toSkia(argb));
    this.#fill.setAntiAlias(true);
    this.#canvas.drawCircle(x, y, radius, this.#fill);
    this.#fill.setAntiAlias(false);
  }

  // ----- pictures

  /** Returns false when there is no picture, so the caller can show the gap. */
  picture(pic: Picture | null | undefined, x: number, y: number, o: PictureOptions = {}): boolean {
    if (!pic) return false;
    const src = o.src ?? { x: 0, y: 0, width: pic.width, height: pic.height };
    const w = o.width ?? src.width;
    const h = o.height ?? src.height;
    const draw = (): void => this.#withPicturePaint(o, (paint) => {
      const ck = this.#ck;
      const linear = o.filter === 'linear' && (w !== src.width || h !== src.height);
      const flip = o.flipX === true || o.flipY === true;
      if (flip) {
        this.#canvas.save();
        this.#canvas.translate(o.flipX ? x + w : x, o.flipY ? y + h : y);
        this.#canvas.scale(o.flipX ? -1 : 1, o.flipY ? -1 : 1);
      }
      this.#canvas.drawImageRectOptions(pic.image, ck.XYWHRect(src.x, src.y, src.width, src.height),
        flip ? ck.XYWHRect(0, 0, w, h) : ck.XYWHRect(x, y, w, h),
        linear ? ck.FilterMode.Linear : ck.FilterMode.Nearest, ck.MipmapMode.None, paint);
      if (flip) this.#canvas.restore();
    });
    if (this.#layers > 0) {
      draw();
      this.#touch(x, y, w, h, 1);
    } else {
      const how = [src.x, src.y, src.width, src.height, o.alpha ?? 1, o.tint ?? '', o.filter ?? '', o.flipX === true, o.flipY === true].join();
      this.#backdrop.picture(this.#canvas, pic.image, { x, y, width: w, height: h }, this.#clip, how, draw);
    }
    return true;
  }

  /**
   * Corners keep their size; edges and middle are stretched, or repeated with `middle: 'tile'`.
   * `insets` are the border widths inside the picture.
   */
  ninePatch(
    pic: Picture | null | undefined, r: Rect,
    insets: { left: number; top: number; right: number; bottom: number },
    o: Pick<PictureOptions, 'alpha' | 'tint' | 'filter' | 'src'> & { middle?: 'stretch' | 'tile' } = {},
  ): boolean {
    if (!pic) return false;
    const s = o.src ?? { x: 0, y: 0, width: pic.width, height: pic.height };
    const left = Math.min(insets.left, r.width);
    const top = Math.min(insets.top, r.height);
    const right = Math.min(insets.right, r.width - left);
    const bottom = Math.min(insets.bottom, r.height - top);
    const xs = [[s.x, insets.left, r.x, left], [s.x + insets.left, s.width - insets.left - insets.right, r.x + left, r.width - left - right], [s.x + s.width - insets.right, insets.right, r.x + r.width - right, right]] as const;
    const ys = [[s.y, insets.top, r.y, top], [s.y + insets.top, s.height - insets.top - insets.bottom, r.y + top, r.height - top - bottom], [s.y + s.height - insets.bottom, insets.bottom, r.y + r.height - bottom, bottom]] as const;
    for (const [sy, sh, dy, dh] of ys) {
      for (const [sx, sw, dx, dw] of xs) {
        if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) continue;
        const src = { x: sx, y: sy, width: sw, height: sh };
        if (o.middle === 'tile') this.tile(pic, { x: dx, y: dy, width: dw, height: dh }, { ...o, src });
        else this.picture(pic, dx, dy, { ...o, src, width: dw, height: dh });
      }
    }
    return true;
  }

  /** Repeats the picture from the top-left corner of `r`, cut at its edges. */
  tile(pic: Picture | null | undefined, r: Rect, o: Pick<PictureOptions, 'alpha' | 'tint' | 'src'> = {}): boolean {
    if (!pic) return false;
    const s = o.src ?? { x: 0, y: 0, width: pic.width, height: pic.height };
    if (s.width <= 0 || s.height <= 0) return true;
    this.#touch(r.x, r.y, r.width, r.height, 1);
    this.#withPicturePaint(o, (paint) => {
      const ck = this.#ck;
      for (let y = 0; y < r.height; y += s.height) {
        for (let x = 0; x < r.width; x += s.width) {
          const w = Math.min(s.width, r.width - x);
          const h = Math.min(s.height, r.height - y);
          this.#canvas.drawImageRectOptions(pic.image, ck.XYWHRect(s.x, s.y, w, h),
            ck.XYWHRect(r.x + x, r.y + y, w, h), ck.FilterMode.Nearest, ck.MipmapMode.None, paint);
        }
      }
    });
    return true;
  }

  #withPicturePaint(o: Pick<PictureOptions, 'alpha' | 'tint'>, fn: (paint: Paint) => void): void {
    const ck = this.#ck;
    const filter = o.tint === undefined ? null : ck.ColorFilter.MakeBlend(toSkia(o.tint), ck.BlendMode.SrcIn);
    this.#pic.setAlphaf(o.alpha ?? 1);
    if (filter) this.#pic.setColorFilter(filter);
    fn(this.#pic);
    if (filter) {
      this.#pic.setColorFilter(null);
      filter.delete();
    }
  }

  // ----- text

  /** Draws one line with its baseline at `baseline`. Returns the drawn width. */
  text(font: TextFont, text: string, x: number, baseline: number, argb: Argb, o: TextOptions = {}): number {
    const t = o.maxWidth === undefined ? text : cutText(text, font, o.maxWidth, o.ellipsis);
    if (t === '') return 0;
    const w = font.width(t);
    const left = o.align === 'right' ? x - w : o.align === 'centre' ? x - Math.floor(w / 2) : x;
    // Letters can reach beyond their line.
    this.#touch(left, baseline - font.lineHeight, w, 2 * font.lineHeight, font.lineHeight);
    font.draw(this.#canvas, t, left, baseline, argb);
    return w;
  }

  /** Wrapped text from the top edge of `r`. Returns the height of all lines, also of those outside `r`. */
  textBlock(font: TextFont, text: string, r: Rect, argb: Argb, o: WrapRule & { lineHeight?: number; align?: TextOptions['align']; scrollY?: number } = {}): number {
    const lines = wrapText(text, font, r.width, o);
    const step = o.lineHeight ?? font.lineHeight;
    const x = o.align === 'right' ? r.x + r.width : o.align === 'centre' ? r.x + Math.floor(r.width / 2) : r.x;
    this.clip(r, () => {
      let y = r.y - (o.scrollY ?? 0);
      for (const line of lines) {
        if (y + step > r.y && y < r.y + r.height) this.text(font, line.text, x, y + font.ascent, argb, { align: o.align ?? 'left' });
        y += step;
      }
    });
    return lines.length * step;
  }

  // ----- state

  /** Limits drawing and pointer reaction to `r` while `fn` runs. */
  clip(r: Rect, fn: () => void): void {
    const before = this.#clip;
    const next = before ? intersect(before, r) : r;
    this.#canvas.save();
    this.#canvas.clipRect(this.#ck.XYWHRect(r.x, r.y, r.width, r.height), this.#ck.ClipOp.Intersect, false);
    this.#clip = next;
    try {
      fn();
    } finally {
      this.#clip = before;
      this.#canvas.restore();
    }
  }

  /** Everything drawn in `fn` becomes one layer with this opacity: fades and disabled dialogs. */
  fade(alpha: number, fn: () => void): void {
    this.#pic.setAlphaf(alpha);
    this.#canvas.saveLayer(this.#pic);
    this.#layers++;
    try {
      fn();
    } finally {
      this.#layers--;
      this.#canvas.restore();
      this.#pic.setAlphaf(1);
    }
  }

  // ----- bookkeeping

  /** Registers a drawn element. Later regions lie on top of earlier ones. */
  region(region: SceneRegion, handlers: RegionHandlers | null = null): void {
    this.#record.regions.push({ region, handlers, clip: this.#clip });
  }

  /** From here on only new regions react to the pointer. Call it before drawing a dialog. */
  modal(): void { this.#record.modalFrom = this.#record.regions.length; }

  /** Excluded from the pixel comparison: clock, animation, pointer. */
  mask(r: Rect): void { this.#record.masks.push(r); }

  /** State from the previous frame's hit test, for hover and pressed looks. */
  hovered(id: string): boolean { return this.#record.hoverId === id; }
  pressed(id: string): boolean { return this.#record.pressedId === id && this.#record.hoverId === id; }
}

export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x, y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}

export function contains(r: Rect, x: number, y: number): boolean {
  return x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height;
}
