import type { FormRef, HardwareState, LayoutPage, Origin, Rect, Size } from '@aptio/contracts';
import type { Painter } from '@aptio/renderer';
import { cutText, plainText } from '@aptio/renderer';
import { BoardWindow } from '../gigabyte-windows/window.ts';
import type { Control, DropDown } from '../gigabyte-windows/window.ts';
import type { ProgramList } from '../shared/program-list.ts';
import type { PaintTools, Placed, Style, Widget, WidgetState } from './interpreter/index.ts';
import { P, arrange, box, paintAll, placedWalk, walk } from './interpreter/index.ts';
import type { RowBuilder } from './rows.ts';
import { colourCode } from './sheets.ts';
import type { Sheets } from './sheets.ts';

/** Classes of widgets that code fills. */
export const PART = { list: 0x7d2, combo: 0x3f0, switch: 0x3eb, edit: 0x3ee, note: 0x3f6, entries: 0x3ec, line: 0x3fa, gauge: 0x3fc, graph: 0x3f8, clock: 0x3f7, dialog: 0x7da } as const;

/** What every stored window may use. */
export interface WindowKit {
  list(): ProgramList;
  hardware(): HardwareState;
  sheets: Sheets;
  tools: PaintTools;
  rows: RowBuilder;
  size: Size;
  /** Runs what a button of the menu page with this English name does. */
  run(name: string): void;
  missing(name: string): void;
  /** Opens the page of a row in the menus. */
  goTo(ref: FormRef, key: string): void;
  setClock(ms: number): void;
  /** The clock of the header, drawn by code on the board too. */
  clock(p: Painter, r: Rect, s: Style, hot: boolean): void;
  close(): void;
  redraw(): void;
}

/** Newer files store several windows in one list, each as a dialog of its own. */
function windowsOf(page: LayoutPage): LayoutPage[] {
  const tops = page.nodes.filter((n) => n.parentIndex === null);
  if (tops.length < 2 || tops.some((n) => n.widgetClass !== PART.dialog && n.widgetClass !== (PART.dialog | 0xc000))) return [page];
  return tops.map((top, i) => {
    const place = new Map<number, number>();
    for (const n of page.nodes) if (n === top || (n.parentIndex !== null && place.has(n.parentIndex))) place.set(n.index, place.size);
    const nodes = page.nodes.filter((n) => place.has(n.index)).map((n) => ({ ...n, index: place.get(n.index)!, parentIndex: n.parentIndex === null ? null : place.get(n.parentIndex)! }));
    return { ...page, id: `${page.id}+${i}`, nodes };
  });
}

/** The smallest stored window that holds all these English texts. */
export function pageWith(sheets: Sheets, ...texts: (string | RegExp)[]): LayoutPage | null {
  const fits = (p: LayoutPage, t: string | RegExp): boolean => p.nodes.some((n) => {
    const text = n.stringId === undefined ? null : sheets.texts.english(n.stringId);
    if (text === null) return false;
    const plain = colourCode(text).text.trim();
    return typeof t === 'string' ? plain.toLowerCase() === t.toLowerCase() : t.test(plain);
  });
  return sheets.pages.filter((p) => p.role !== 'advanced' && p.role !== 'ez').flatMap(windowsOf).filter((p) => texts.every((t) => fits(p, t))).sort((a, b) => a.nodes.length - b.nodes.length)[0] ?? null;
}

/** Text in two colours: the part up to the first colon is grey. Seen in EZ Mode (hwj-01, tpu-82). */
const GREY = 0xff9fa0a0;

/** A window or page whose layout is a stored tree. Subclasses fill the parts that code fills on the board. */
export abstract class StoredWindow extends BoardWindow {
  protected kit: WindowKit;
  protected readonly page: LayoutPage;
  /** Places of the last frame, for lists that open at a widget. */
  protected placed: Placed[] = [];
  #later: { order: number; widget: Widget; make: (r: Rect) => Control }[] = [];

  constructor(kit: WindowKit, page: LayoutPage) {
    super({ set: (row, value) => { kit.list().session.setValue(row.key, value as never); }, close: () => kit.close(), redraw: () => kit.redraw() });
    // Measured on tpu-01, tpu-14 and tpu-16: texts on the large screen have tighter lines than the menus of the older boards.
    this.kit = kit.size.height > 768 ? { ...kit, tools: { ...kit.tools, layout: { ...kit.tools.layout, lineStep: (s) => Math.ceil(s * 1.164) } } } : kit;
    this.page = page;
  }

  /** Windows keep what is behind them from reacting. */
  protected readonly modal: boolean = true;
  protected readonly label: string = 'Window';
  protected readonly origin: Origin = { tag: 'extracted' };

  protected abstract fill(p: Painter, all: Widget[], roots: Widget[]): void;

  protected english(w: Widget): string { return w.text === undefined ? '' : colourCode(plainText(this.kit.sheets.texts.toEnglish(w.text))).text.trim(); }
  protected t(english: string): string { return this.kit.sheets.texts.find(english) ?? english; }

  protected state(p: Painter, id: string, off = false): WidgetState {
    if (off) return 'disabled';
    const over = p.hovered(id);
    return this.focus === id ? (over ? 'focusHover' : 'focus') : over ? 'hover' : 'normal';
  }

  protected hide(w: Widget): void {
    w.kind = 'unknown';
    w.children = [];
    delete w.paint;
    delete w.text;
  }

  /** Lists a control once its place is known. The keyboard goes through them by `order`. */
  protected later(order: number, widget: Widget, make: (r: Rect) => Control): void { this.#later.push({ order, widget, make }); }

  /** A stored button. `press` null: it cannot be used now. */
  protected button(p: Painter, w: Widget, id: string, order: number, press: (() => void) | null): void {
    w.kind = 'button';
    if (w.text) w.text = colourCode(w.text).text;
    w.state = this.state(p, id, press === null);
    if (press) this.later(order, w, (rect) => ({ id, rect, label: plainText(w.text ?? '').trim() || id, press }));
  }

  /** Replaces the text of a label. Lines "caption: value" get a grey caption. */
  protected captioned(w: Widget, lines: string[]): void {
    w.text = lines.join('\n');
    w.set = { ...w.set, colour: 0 };
    w.paint = (p, r) => {
      const font = this.kit.tools.assets.font(w.style);
      if (!font) return;
      const size = this.kit.tools.layout.fontSize(w.style);
      const white = w.style.num(P.colour) ?? 0xffffffff;
      lines.forEach((line, i) => {
        const base = r.y + w.style.px(P.contentY) + this.kit.tools.rules.ascent(size) + i * this.kit.tools.layout.lineStep(size);
        const cut = /^([^:]+: )(?=.)/.exec(line)?.[1] ?? '';
        const x = r.x + w.style.px(P.contentX);
        if (cut) p.text(font, cut, x, base, GREY);
        p.text(font, line.slice(cut.length), x + (cut ? font.width(cut) : 0), base, white, { maxWidth: Math.max(1, r.width - font.width(cut)) });
      });
    };
  }

  protected paint(p: Painter): void {
    const { size, sheets, tools } = this.kit;
    if (this.modal) {
      p.modal();
      p.region({ id: 'window', role: 'dialog', rect: { x: 0, y: 0, ...size }, label: this.label, origin: this.origin }, { click: (b) => { if (b === 2) { this.back(); this.actions.redraw(); } } });
    }
    this.#later = [];
    const roots = sheets.tree(this.page);
    const all = [...walk(roots)];
    this.fill(p, all, roots);
    this.placed = roots.map((r) => arrange(r, 0, 0, size.width, tools.layout));
    paintAll(p, this.placed, tools);
    const at = new Map<Widget, Rect>();
    for (const x of placedWalk(this.placed)) at.set(x.widget, x.rect);
    for (const l of [...this.#later].sort((a, b) => a.order - b.order)) {
      const rect = at.get(l.widget);
      if (rect) this.control(p, l.make(rect));
    }
  }

  /** Lines of a stored list widget (class 3EC). */
  protected entries(w: Widget, texts: string[], prefix: string, press: ((i: number) => void) | null, order = 1): void {
    const s = w.style;
    const { tools } = this.kit;
    const size = tools.layout.fontSize(s);
    // 22 pixels with 14 pixel text, as in the option lists of the menu (hwj-16).
    const line = tools.layout.lineStep(size) + 4;
    const room = Math.max(1, Math.floor(s.px(P.height) / line));
    const at = Number(new RegExp(`^${prefix}:(\\d+)$`).exec(this.focus)?.[1] ?? 0);
    const first = Math.max(0, Math.min(texts.length - room, at - room + 1));
    w.paint = (p, r) => {
      const font = tools.assets.font(s);
      texts.slice(first, first + room).forEach((text, n) => {
        const i = first + n;
        const id = `${prefix}:${i}`;
        const state = this.state(p, id);
        const rect = { x: r.x, y: r.y + n * line, width: r.width, height: line };
        const back = s.state(P.entryBackground, state);
        if (back && press) p.rect(rect, back);
        if (font) p.text(font, cutText(text, font, r.width - 12, '...'), r.x + s.px(P.contentX) + s.px(P.innerPad) + 4, rect.y + 1 + tools.rules.ascent(size), s.state(P.entryColour, state) ?? s.num(P.colour) ?? 0xffffffff);
      });
    };
    texts.forEach((text, i) => {
      if (i < first || i >= first + room) {
        // Out of sight, but the arrow keys still reach it.
        if (press) this.later(order + i / 1000, w, (r) => ({ id: `${prefix}:${i}`, rect: { ...r, width: 0, height: 0 }, label: text, role: 'row', press: () => press(i) }));
        return;
      }
      this.later(order + i / 1000, w, (r) => ({ id: `${prefix}:${i}`, rect: { x: r.x, y: r.y + (i - first) * line, width: r.width, height: line }, label: text, role: 'row', press: () => press?.(i) }));
    });
  }

  readonly #scrolls = new Map<string, { top: number; focus: string }>();

  /** Scroll position of a list: follows the focus when it moves, and the wheel. */
  protected scrollOf(prefix: string, view: number, total: number, focused: { top: number; height: number } | null): { top: number; by(delta: number): void } {
    let s = this.#scrolls.get(prefix);
    if (!s) this.#scrolls.set(prefix, s = { top: 0, focus: '' });
    if (focused && s.focus !== this.focus) {
      if (focused.top < s.top) s.top = focused.top;
      else if (focused.top + focused.height > s.top + view) s.top = focused.top + focused.height - view;
    }
    s.focus = this.focus;
    s.top = Math.max(0, Math.min(Math.max(0, total - view), s.top));
    const kept = s;
    return { top: s.top, by: (d) => { kept.top += d; this.actions.redraw(); } };
  }

  /** A list with lines of one height, cut at the edges of the widget. */
  protected lines(w: Widget, o: { prefix: string; count: number; height: number; order: number; label(i: number): string; paint(p: Painter, i: number, r: Rect, state: WidgetState): void; press(i: number): void; step?(i: number, d: 1 | -1): void }): void {
    const at = Number(new RegExp(`^${o.prefix}:(\\d+)$`).exec(this.focus)?.[1] ?? -1);
    const view = w.style.px(P.height);
    const s = this.scrollOf(o.prefix, view, o.count * o.height, at < 0 ? null : { top: at * o.height, height: o.height });
    const place = (r: Rect, i: number): Rect => ({ x: r.x, y: r.y + i * o.height - s.top, width: r.width, height: o.height });
    const wheel = (d: number): void => s.by(Math.sign(d) * 3 * o.height);
    w.region = { id: `${o.prefix}-list`, role: 'region', label: '' };
    w.handlers = { wheel };
    w.paint = (p, r) => p.clip(r, () => {
      for (let i = Math.floor(s.top / o.height); i < o.count && i * o.height < s.top + r.height; i++) o.paint(p, i, place(r, i), this.state(p, `${o.prefix}:${i}`));
      if (o.count * o.height > r.height) p.rect({ x: r.x + r.width - 4, y: r.y + Math.round((s.top * r.height) / (o.count * o.height)), width: 3, height: Math.max(12, Math.round((r.height * r.height) / (o.count * o.height))) }, 0xffffffff);
    });
    for (let i = 0; i < Math.min(o.count, 5000); i++) {
      const id = `${o.prefix}:${i}`;
      this.later(o.order + i / 10000, w, (r) => {
        const t = place(r, i);
        const y = Math.max(r.y, t.y);
        const height = Math.min(r.y + r.height, t.y + t.height) - y;
        return { id, rect: height > 0 ? { ...t, y, height } : { x: r.x, y: r.y, width: 0, height: 0 }, label: o.label(i), role: 'row', press: () => o.press(i), wheel, ...(o.step ? { step: (d: 1 | -1) => o.step!(i, d) } : {}) };
      });
    }
  }

  protected text(p: Painter, s: Style, text: string, x: number, y: number, colour: number, width?: number): void {
    const font = this.kit.tools.assets.font(s);
    if (font) p.text(font, width === undefined ? text : cutText(text, font, width, '...'), x, y + this.kit.tools.rules.ascent(this.kit.tools.layout.fontSize(s)), colour);
  }

  protected dropStyle(): Style | null { return this.kit.sheets.row(0x1000a); }

  protected paintDrop(p: Painter, d: DropDown): void {
    const s = this.dropStyle();
    if (s) paintDropList(p, d, s, this.kit.tools, this.kit.size, (i, r) => { this.entry(p, d, i, r); });
  }
}

/** The open list under a field: 22 pixels per line with 14 pixel text (hwj-16), 26 with 18 (tpu-15). */
export function paintDropList(p: Painter, d: DropDown, s: Style, tools: PaintTools, size: Size, entry: (index: number, r: Rect) => void): void {
  const font = tools.assets.font(s);
  const letters = tools.layout.fontSize(s);
  const line = letters + 8;
  const seen = d.popup.list.visible();
  const inset = 3;
  const gap = 6;
  const height = seen.length * line + 2;
  const wanted = Math.max(0, ...d.popup.options.map((o) => font?.width(o.text) ?? 0)) + 24;
  const width = Math.max(d.rect.width - 2 * inset, Math.min(wanted, size.width / 2));
  const x = Math.min(d.rect.x + inset, size.width - width - 4);
  const under = d.rect.y + d.rect.height - inset + gap;
  const y = under + height <= size.height ? under : Math.max(0, d.rect.y + inset - gap - height);
  p.rect({ x, y, width, height }, 0xff000000);
  box(p, { x, y, width, height }, s.state(P.fieldBorder, 'normal') ?? 0xffffffff, s.state(P.fieldFill, 'normal'));
  for (const v of seen) {
    const option = d.popup.options[v.index]!;
    const r = { x, y: y + 1 + v.top * line, width, height: line };
    const state: WidgetState = v.index === d.popup.list.index ? 'focus' : p.hovered(`option:${v.index}`) ? 'hover' : 'normal';
    const back = s.state(P.entryBackground, state);
    if (back) p.rect(r, back);
    if (font) p.text(font, cutText(option.text.trim(), font, width - 12, ''), x + Math.max(6, s.px(P.contentX)), r.y + tools.rules.ascent(letters) + 1, s.state(P.entryColour, state) ?? 0xffffffff);
    entry(v.index, r);
  }
}
