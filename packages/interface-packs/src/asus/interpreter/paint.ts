import type { InterfaceResources, Rect } from '@aptio/contracts';
import type { Painter, Picture, TextFont } from '@aptio/renderer';
import { FontLibrary, PictureCache, cutText } from '@aptio/renderer';
import { ShapedFont } from './glyphs.ts';
import type { LayoutRules, Placed } from './layout.ts';
import { P } from './style.ts';
import type { Style, WidgetState } from './style.ts';
import type { Widget } from './widget.ts';

/** The parts of drawing that differ between vendors. */
export interface PaintRules {
  /** GUID of the picture pack for styles that name none. */
  defaultPack: string | null;
  /** GUID of the font for styles that name none. */
  defaultFont: string | null;
  defaultFontSize: number;
  /** Used for characters the named font lacks. */
  fallbackFont: string | null;
  ascent(fontSize: number): number;
  /** Rows and buttons fill their focus colour with this distance to their top and bottom edge. */
  focusInset(widget: Widget): { x: number; y: number };
  hinting: 'none' | 'slight' | 'normal' | 'full';
  /** Edge pixels of glyphs are drawn as coverage to this power, by text colour. Null keeps them as they are. */
  glyphGamma: ((argb: number) => number) | null;
  /** Distance from the top of a centred label to its text, when the label's height follows the text. */
  autoLabelTop(fontSize: number): number;
  /** Turns the GUID of a picture into the module and number that hold it. Null when it stands for no picture. */
  resolveFile?(guid: string): { module: string; index: number } | null;
  /** Colour under the stored opacity. Without it, opacity is a share in percent. */
  opacity?(style: Style, argb: number): number;
  /** The box of a button is this much smaller than its rectangle on each side. */
  boxInset?: number;
  /** Where a button puts its icon and text, relative to a plain placement. */
  buttonOffset(style: Style): { icon: { x: number; y: number }; text: { x: number; y: number }; picture?: { x: number; y: number } };
}

/** Pictures and fonts of the image, found the way the styles name them. Nothing is substituted. */
export class Assets {
  readonly #pictures: PictureCache;
  readonly #fonts: FontLibrary;
  readonly #byModule = new Map<string, Map<number, string>>();
  readonly #fontRefs = new Map<string, InterfaceResources['fonts'][number]>();
  readonly #rules: PaintRules;
  readonly #canvasKit: unknown;
  readonly #shaped = new Map<string, ShapedFont>();

  constructor(canvasKit: unknown, resources: InterfaceResources, rules: PaintRules) {
    this.#rules = rules;
    this.#canvasKit = canvasKit;
    this.#pictures = new PictureCache(canvasKit as never, resources);
    this.#fonts = new FontLibrary(canvasKit);
    for (const p of resources.pictures) {
      const guid = (p.origin.moduleGuid ?? p.packId.slice(0, 36)).toUpperCase();
      let pack = this.#byModule.get(guid);
      if (!pack) this.#byModule.set(guid, pack = new Map());
      if (!pack.has(p.index)) pack.set(p.index, p.id);
    }
    for (const f of resources.fonts) {
      const guid = (f.origin.moduleGuid ?? '').toUpperCase();
      if ((f.kind === 'truetype' || f.kind === 'opentype') && !this.#fontRefs.has(guid)) this.#fontRefs.set(guid, f);
    }
  }

  font(style: Style): TextFont | null { return this.fontAt(style.guid(P.font), style.px(P.fontSize) || this.#rules.defaultFontSize); }

  fontAt(guid: string | null, size: number): TextFont | null {
    // B850-I Neo names a title font (C4D1172F) that is not in the file: the main font stands in.
    const ref = this.#fontRefs.get(guid ?? '') ?? this.#fontRefs.get(this.#rules.defaultFont ?? '');
    if (!ref || size < 4 || size > 200) return null;
    const options = { size, hinting: this.#rules.hinting, ascent: this.#rules.ascent(size) };
    const second = this.#fontRefs.get(this.#rules.fallbackFont ?? '');
    const fallback = second && second !== ref ? this.#fonts.outline(second, options) : null;
    const font = this.#fonts.outline(ref, { ...options, ...(fallback ? { fallback } : {}) });
    if (!font || !this.#rules.glyphGamma) return font;
    let shaped = this.#shaped.get(font.id);
    if (!shaped) this.#shaped.set(font.id, shaped = new ShapedFont(this.#canvasKit, font, this.#rules.glyphGamma));
    return shaped;
  }

  /** Picture number `index` of the pack a style names. */
  picture(index: number, pack: string | null = null): Picture | null {
    const id = this.#byModule.get(pack ?? this.#rules.defaultPack ?? '')?.get(index);
    return id === undefined ? null : this.#pictures.get(id);
  }

  /** A picture that is a file of its own. */
  file(guid: string): Picture | null | undefined {
    if (this.#rules.resolveFile) {
      const at = this.#rules.resolveFile(guid);
      return at ? this.picture(at.index, at.module) : undefined;
    }
    const first = this.#byModule.get(guid)?.values().next().value;
    return first === undefined ? null : this.#pictures.get(first);
  }

  /** The picture of a widget in a state, `undefined` when the style names none. */
  of(style: Style, state: WidgetState): Picture | null | undefined {
    const index = style.state(P.picture, state);
    if (index) return this.picture(index, style.guid(P.picturePack));
    const file = (state === 'focus' ? style.guid(P.pictureFileFocus) : state === 'hover' ? style.guid(P.pictureFileHover) : state === 'focusHover' ? style.guid(P.pictureFileFocusHover) ?? style.guid(P.pictureFileFocus) : null) ?? style.guid(P.pictureFile);
    return file === null ? undefined : this.file(file);
  }

  icon(style: Style, state: WidgetState): Picture | null | undefined {
    const index = style.state(P.icon, state);
    return index ? this.picture(index, null) : undefined;
  }

  dispose(): void {
    this.#pictures.dispose();
    for (const f of this.#shaped.values()) f.dispose();
    this.#shaped.clear();
    this.#fonts.dispose();
  }
}

export interface PaintTools { assets: Assets; layout: LayoutRules; rules: PaintRules }

const opaque = (argb: number): boolean => argb >>> 24 !== 0;

export function paintAll(p: Painter, placed: readonly Placed[], tools: PaintTools): void {
  for (const x of placed) paintOne(p, x, tools);
}

function paintOne(p: Painter, x: Placed, tools: PaintTools): void {
  const { widget: w, rect } = x;
  const id = w.region?.id;
  const state = w.state ?? (id !== undefined && p.hovered(id) ? 'hover' : 'normal');
  let back = w.style.state(P.background, state);
  // Percent. Seen on the black layer behind windows.
  if (back !== null && tools.rules.opacity) back = tools.rules.opacity(w.style, back);
  else if (back !== null && w.style.has(P.opacity)) back = ((Math.round((back >>> 24) * Math.min(100, Math.max(0, w.style.px(P.opacity))) / 100) << 24) | (back & 0xffffff)) >>> 0;
  if (back !== null && opaque(back) && w.kind !== 'label') {
    const inset = tools.rules.focusInset(w);
    p.rect({ x: rect.x + inset.x, y: rect.y + inset.y, width: rect.width - 2 * inset.x, height: rect.height - 2 * inset.y }, back);
  }
  if (w.region) p.region({ ...w.region, rect, ...(w.origin && !w.region.origin ? { origin: w.origin } : {}) }, w.handlers ?? null);
  if (w.kind === 'picture') {
    const pic = tools.assets.of(w.style, state);
    if (pic) stretch(p, pic, { ...rect, y: rect.y + w.style.px(P.contentY) });
    else if (pic === null) missing(p, w, rect);
  } else if (w.kind === 'label') label(p, x, state, tools);
  else if (w.kind === 'button') button(p, x, state, tools);
  const children = (): void => { for (const c of x.children) paintOne(p, c, tools); };
  if (w.scroll === undefined) children(); else p.clip(rect, children);
  w.paint?.(p, rect);
}

/**
 * A box as the toolkit draws it: a one pixel line centred on the edge of the box, so half of it falls
 * on the pixels outside and half on those inside, and then the fill, which covers the inner half.
 */
export function box(p: Painter, r: Rect, border: number | null, fill: number | null): void {
  if (border !== null && opaque(border)) {
    const part = (share: number): number => ((Math.round((border >>> 24) * share) << 24) | (border & 0xffffff)) >>> 0;
    const right = r.x + r.width;
    const bottom = r.y + r.height;
    for (const [x, y, width, height] of [
      [r.x, r.y - 1, r.width, 1], [r.x, bottom, r.width, 1], [r.x - 1, r.y, 1, r.height], [right, r.y, 1, r.height],
      [r.x + 1, r.y, r.width - 2, 1], [r.x + 1, bottom - 1, r.width - 2, 1], [r.x, r.y + 1, 1, r.height - 2], [right - 1, r.y + 1, 1, r.height - 2],
    ] as const) if (width > 0 && height > 0) p.rect({ x, y, width, height }, part(0.5));
    for (const x of [r.x - 1, right]) for (const y of [r.y - 1, bottom]) p.rect({ x, y, width: 1, height: 1 }, part(0.25));
    for (const x of [r.x, right - 1]) for (const y of [r.y, bottom - 1]) p.rect({ x, y, width: 1, height: 1 }, part(0.75));
  }
  if (fill !== null && opaque(fill)) p.rect(r, fill);
}

/** A picture the image names but does not contain: a plain box, and a region that says so. */
function missing(p: Painter, w: Widget, rect: Rect): void {
  p.frame(rect, 0xff808080);
  p.region({ id: `missing-picture-${w.widgetId}-${rect.x}-${rect.y}`, rect, role: 'picture', label: `Picture ${w.style.num(P.picture)?.toString(16) ?? ''} is not in the file`, ...(w.origin ? { origin: w.origin } : {}) });
}

/** The toolkit scales without smoothing: the 18 x 15 monitor icon in its 18 x 18 box fits hwj-41 only this way. */
function stretch(p: Painter, pic: Picture, r: Rect): void {
  if (pic.width === r.width && pic.height === r.height) p.picture(pic, r.x, r.y);
  else p.picture(pic, r.x, r.y, { width: r.width, height: r.height, filter: 'nearest' });
}

export function textColour(w: Widget, state: WidgetState): number {
  return w.set?.colour ?? w.style.state(P.colour, state) ?? 0xffffffff;
}

function label(p: Painter, x: Placed, state: WidgetState, tools: PaintTools): void {
  const { widget: w, rect, lines } = x;
  const font = tools.assets.font(w.style);
  if (!font || lines.length === 0) return;
  const s = w.style;
  const size = tools.layout.fontSize(s);
  const step = tools.layout.lineStep(size);
  const down = s.num(P.alignVertical) !== 1 ? 0
    : tools.layout.padAutoLabel ? Math.max(0, Math.round((rect.height - tools.layout.fontHeight(size) - (lines.length - 1) * step) / 2))
    : s.flag(P.autoHeight) ? tools.rules.autoLabelTop(size) : Math.max(0, Math.round((rect.height - tools.layout.fontHeight(size)) / 2));
  const align = s.num(P.align);
  const inset = s.px(P.contentX);
  const tx = align === 1 ? rect.x + Math.floor(rect.width / 2) : align === 2 ? rect.x + rect.width - inset : rect.x + inset;
  let y = rect.y + s.px(P.contentY) + down;
  for (const line of lines) {
    p.text(font, line, tx, y + tools.rules.ascent(size), textColour(w, state), { align: align === 1 ? 'centre' : align === 2 ? 'right' : 'left' });
    y += step;
  }
}

/** Picture or box, icon on the left (1) or right (2), and text. */
function button(p: Painter, x: Placed, state: WidgetState, tools: PaintTools): void {
  const { widget: w, rect } = x;
  const s = w.style;
  const pic = tools.assets.of(s, state);
  const offset = tools.rules.buttonOffset(s);
  if (pic) stretch(p, pic, offset.picture ? { ...rect, x: rect.x + offset.picture.x, y: rect.y + offset.picture.y } : rect);
  else if (pic === null) missing(p, w, rect);
  const fill = s.state(P.fieldFill, state);
  const n = s.has(P.fieldBorder) ? tools.rules.boxInset ?? 0 : 0;
  box(p, n === 0 ? rect : { x: rect.x + n, y: rect.y + n, width: rect.width - 2 * n, height: rect.height - 2 * n }, s.state(P.fieldBorder, state), fill);
  const font = tools.assets.font(s);
  if (!font) return;
  const size = tools.layout.fontSize(s);
  const lines = (w.text ?? '').split(/\r?\n/);
  const text = cutText(lines[0]!, font, rect.width + 8, '');
  const icon = tools.assets.icon(s, state);
  const space = icon ? s.px(P.iconRoom) : 0;
  const down = s.num(P.alignVertical) === 1 || icon ? Math.round((rect.height - tools.layout.fontHeight(size)) / 2) : s.num(P.alignVertical) === 2 ? rect.height - tools.layout.fontHeight(size) : 0;
  let tx = rect.x + s.px(P.contentX);
  if (icon) {
    const right = s.num(P.iconSide) === 2;
    const ix = right ? rect.x + rect.width - space : rect.x;
    p.picture(icon, ix + offset.icon.x, rect.y + Math.round((rect.height - icon.height) / 2) + offset.icon.y);
    if (!right) tx += space;
  } else if (s.num(P.align) === 1) tx = rect.x + Math.floor((rect.width - font.width(text)) / 2);
  p.text(font, text, tx + offset.text.x, rect.y + down + tools.rules.ascent(size) + offset.text.y, textColour(w, state));
  // Chapters of the AI OC Guide (hwj-03, tpu-16).
  lines.slice(1).forEach((line, i) => p.text(font, line, tx + offset.text.x, rect.y + down + (i + 1) * tools.layout.lineStep(size) + tools.rules.ascent(size) + offset.text.y, textColour(w, state)));
}
