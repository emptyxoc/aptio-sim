import type { Rect } from '@aptio/contracts';
import type { TextFont } from '@aptio/renderer';
import { wrapText } from '@aptio/renderer';
import { P } from './style.ts';
import type { Style } from './style.ts';
import type { Widget } from './widget.ts';

/** Measures the toolkit code uses but the layout data does not contain. */
export interface LayoutRules {
  font(style: Style): TextFont | null;
  /** Size of the text of a style, also when it stores none. */
  fontSize(style: Style): number;
  /** Distance of two text lines. */
  lineStep(fontSize: number): number;
  /** Height of a label whose height follows its text. */
  labelHeight(fontSize: number, lines: number): number;
  /** Height of the text itself, for centring in a label of fixed height. */
  fontHeight(fontSize: number): number;
  pictureSize(widget: Widget): { width: number; height: number } | null;
  /** Width of a button that follows its text. */
  buttonWidth(style: Style, textWidth: number): number;
  /** A flow that is aligned to the right as a bar: gaps, distance of the last widget to the edge, and how much lower its pictures sit. */
  bar: { gap: number; end: number; pictureY: number };
  /** MSI: rows and columns take their gap from `gapX` and `gapY`, align their content, and children keep their offset across. */
  axis?: boolean;
  /** Labels whose height follows the text also count `contentY` above and below. */
  padAutoLabel?: boolean;
}

/** A widget with its final rectangle in screen pixels. */
export interface Placed {
  widget: Widget;
  rect: Rect;
  children: Placed[];
  /** Wrapped text of labels. */
  lines: string[];
}

interface Size { width: number; height: number; lines: string[] }

export const isContainer = (w: Widget): boolean => w.kind === 'panel' || w.kind === 'row' || w.kind === 'column' || w.kind === 'flow';

/** `x` and `y` are the top-left corner of the parent. */
export function arrange(w: Widget, x: number, y: number, room: number, rules: LayoutRules): Placed {
  return place(w, x + (w.set?.x ?? w.style.px(P.x)), y + (w.set?.y ?? w.style.px(P.y)), room, rules);
}

/** The parent has already decided the position. */
export function place(w: Widget, x: number, y: number, room: number, rules: LayoutRules): Placed {
  const size = measure(w, room, rules);
  const rect = { x, y, width: size.width, height: size.height };
  const children: Placed[] = [];
  const top = y - (w.scroll ?? 0);
  if (w.kind === 'panel') {
    for (const c of w.children) children.push(arrange(c, x, top, size.width, rules));
  } else if (w.kind === 'column') {
    let at = top + w.style.px(P.paddingTop);
    for (const c of w.children) {
      const p = place(c, x + w.style.px(P.paddingLeft) + (rules.axis ? c.style.px(P.x) : 0), at, size.width, rules);
      children.push(p);
      at += p.rect.height + w.style.px(rules.axis ? P.gapY : P.childGap);
    }
  } else if (w.kind === 'row') {
    let at = x + w.style.px(P.paddingLeft);
    const gap = w.style.px(rules.axis ? P.gapX : P.childGap);
    for (const c of w.children) {
      const p = place(c, at, top + (rules.axis ? c.style.px(P.y) : 0), size.width, rules);
      children.push(p);
      at += p.rect.width + gap;
    }
    const align = rules.axis ? w.style.num(P.align) : null;
    if (align === 1 || align === 2) {
      const free = Math.max(0, x + size.width - (at - gap));
      for (const p of children) move(p, align === 1 ? Math.floor(free / 2) : free, 0);
    }
  } else if (w.kind === 'flow') {
    flow(w, x, top, size.width, rules, children);
  }
  return { widget: w, rect, children, lines: size.lines };
}

/** Places children left to right with line breaks. Returns the used height with both pads. */
function flow(w: Widget, x: number, y: number, width: number, rules: LayoutRules, out: Placed[]): number {
  const s = w.style;
  const bar = s.num(P.barAlign);
  const padX = s.px(P.paddingLeft);
  const padY = s.px(P.paddingTop);
  const gapX = s.px(P.gapX, bar === null ? 0 : rules.bar.gap);
  const gapY = s.px(P.gapY);
  let cx = x + padX;
  let cy = y + padY;
  let line = 0;
  let first = out.length;
  const endLine = (): void => {
    const last = out.at(-1);
    const shift = bar === 3 && last ? x + width - rules.bar.end - (last.rect.x + last.rect.width) : 0;
    if (shift !== 0) for (const p of out.slice(first)) move(p, shift, 0);
    first = out.length;
  };
  for (const c of w.children) {
    const size = measure(c, width - padX, rules);
    if (out.length > first && cx + size.width > x + width) {
      endLine();
      cx = x + padX;
      cy += line + gapY;
      line = 0;
    }
    out.push(place(c, cx, cy + (bar !== null && c.kind === 'picture' ? rules.bar.pictureY : 0), width - padX, rules));
    cx += size.width + gapX;
    line = Math.max(line, size.height);
  }
  endLine();
  return cy + line + padY - y;
}

function move(p: Placed, dx: number, dy: number): void {
  p.rect = { ...p.rect, x: p.rect.x + dx, y: p.rect.y + dy };
  for (const c of p.children) move(c, dx, dy);
}

export function measure(w: Widget, room: number, rules: LayoutRules): Size {
  const s = w.style;
  let width = w.set?.width ?? s.px(P.width);
  let height = w.set?.height ?? s.px(P.height);
  let lines: string[] = [];
  const text = w.text ?? '';
  if (w.kind === 'label' || w.kind === 'button') {
    const font = rules.font(s);
    if (font && w.kind === 'button' && s.flag(P.textWidth)) width = Math.min(Math.ceil(font.width(text)) + s.px(P.contentX), s.px(P.maxWidth, room) || room);
    else if (font && (s.flag(P.autoWidth) || (w.kind === 'button' && width === 0))) {
      width = Math.min(rules.buttonWidth(s, font.width(text)), s.px(P.maxWidth, room) || room);
    } else if (width === 0 && font) width = Math.min(font.width(text), room);
    if (w.kind === 'button') height ||= s.px(P.iconRoom);
    if (w.kind === 'label') {
      if (text !== '') lines = font ? wrapText(text, font, Math.max(1, width - 2 * s.px(P.contentX))).map((l) => l.text) : [text];
      if (s.flag(P.autoHeight) && w.set?.height === undefined) {
        height = lines.length === 0 ? 0 : Math.max(height, s.px(P.minHeight), rules.labelHeight(rules.fontSize(s), lines.length) + (rules.padAutoLabel ? 2 * s.px(P.contentY) : 0));
      }
    }
  } else if (w.kind === 'picture') {
    const pic = width > 0 && height > 0 ? null : rules.pictureSize(w);
    width ||= pic?.width ?? 0;
    height ||= pic?.height ?? 0;
  } else if (isContainer(w) && s.flag(P.autoHeight) && w.set?.height === undefined) {
    height = contentHeight(w, width || room, rules);
  }
  return { width: Math.max(0, width), height: Math.max(0, height), lines };
}

/** Height a container needs for its children. */
export function contentHeight(w: Widget, width: number, rules: LayoutRules): number {
  if (w.children.length === 0) return 0;
  const heights = w.children.map((c) => measure(c, width, rules).height);
  // A line of empty labels takes no room, not even its pads: only the gap of the list around it.
  if (heights.every((h) => h === 0)) return 0;
  if (w.kind === 'flow') return flow(w, 0, 0, width, rules, []);
  if (w.kind === 'row') return Math.max(...heights);
  if (w.kind === 'panel') return Math.max(...w.children.map((c, i) => c.style.px(P.y) + heights[i]!));
  return 2 * w.style.px(P.paddingTop) + heights.reduce((a, b) => a + b, 0) + w.style.px(rules.axis ? P.gapY : P.childGap) * (heights.length - 1);
}

export function* placedWalk(list: readonly Placed[]): Generator<Placed> {
  for (const p of list) {
    yield p;
    yield* placedWalk(p.children);
  }
}
