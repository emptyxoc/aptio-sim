import type { PageRow, Rect } from '@aptio/contracts';
import type { Painter, RegionHandlers } from '@aptio/renderer';
import type { PaintTools, Style, Widget, WidgetState } from './interpreter/index.ts';
import { P, box, make } from './interpreter/index.ts';
import { MEASURED, ROW, YELLOW_LINES } from './profile.ts';
import type { Sheets } from './sheets.ts';
import { ICON_MARK, colourCode } from './sheets.ts';

const two = (n: number): string => String(n).padStart(2, '0');

/** Right-hand text of a row, in the form the board shows it. */
export function valueText(row: PageRow): string {
  if (Array.isArray(row.value) && row.value.length >= 3) {
    const [a, b, c] = row.value as [number, number, number];
    if (row.kind === 'date') return `${two(b)}/${two(c)}/${a}`;
    if (row.kind === 'time') return `${two(a)}:${two(b)}:${two(c)}`;
  }
  return colourCode(row.valueText).text;
}

/** `plain` is a value that can take the focus but not be changed: no border, and a fill only with the focus. */
/**
 * Rows of the Monitor page: a question `Monitor` or `Ignore` whose place the setup code uses to show
 * the measured value (hwj-62). Recognised by that value or by its two English choices.
 */
const isSensor = (row: PageRow): boolean => row.kind === 'text' ? row.selectable && row.valueText !== ''
  : row.kind === 'oneOf' && row.options !== undefined && (['Monitor', 'Ignore'].every((t) => row.options!.some((o) => o.text === t))
    || (row.valueOrigin.tag === 'simulated' && row.valueOrigin.rule !== 'asus-memory-profile' && !row.options.some((o) => o.text === row.valueText)));

/** Submenus that are filled in at start-up and have no name yet do not appear (hwj-63). */
export const isBlank = (row: PageRow): boolean => row.kind === 'ref' && row.prompt.trim() === '';

/** `boxed` gives colours to a field whose style stores none. */
export interface ControlLook { text: string; state: WidgetState; caret: boolean; plain?: boolean; boxed?: { border: number; fill: number }; arrowRight?: number; colour?: number | null }

/** Makes the widgets of menu rows from the row styles of the image. */
export class RowBuilder {
  readonly #sheets: Sheets;
  readonly #tools: PaintTools;
  readonly #arrow: Style | null;
  readonly #separator: Style | null;

  constructor(sheets: Sheets, tools: PaintTools) {
    this.#sheets = sheets;
    this.#tools = tools;
    this.#arrow = sheets.rowStyle((s) => s.has(P.picture) && s.px(P.width) > 0 && s.px(P.width) <= 40);
    this.#separator = sheets.rowStyle((s) => s.has(P.colour) && !s.has(P.font) && s.px(P.width) > 500 && s.px(P.height) <= 20);
  }

  /** `state` is that of the whole row; `look` replaces what the control shows while it is edited. */
  build(row: PageRow, state: WidgetState, look: Partial<ControlLook> = {}, control: { region?: Widget['region']; handlers?: RegionHandlers } = {}): Widget {
    const s = this.#sheets;
    const prompt = colourCode(row.prompt);
    const part: WidgetState = row.grayed ? 'disabled' : state;
    const marked = prompt.colour === null ? {} : { set: { colour: prompt.colour } };
    const label = (id: number, more: Partial<Widget> = {}): Widget => make('label', s.row(id), { text: prompt.text, state: part, ...marked, ...more });
    if (isSensor(row)) {
      const look: ControlLook = { text: colourCode(row.valueText).text, state: part, caret: false, plain: true };
      return make('flow', s.row(ROW.question), { state, children: [
        label(ROW.submenuLabel, { set: { width: s.row(ROW.label).px(P.width), ...marked.set } }),
        make('control', s.row(ROW.edit), { ...control, paint: (p, r) => this.#field(p, r, s.row(ROW.edit), false, look) }),
      ] });
    }
    if (row.prompt.includes(ICON_MARK) && s.row(ROW.icon).has(P.picture)) {
      return make('flow', s.row(ROW.iconLine), { children: [make('picture', s.row(ROW.icon)), label(ROW.iconText)], origin: { tag: 'inferred', rule: 'heading-icon-styles' } });
    }
    if (row.kind === 'subtitle' || row.kind === 'text') {
      if (row.kind === 'text' && prompt.text === ':--:') return this.#separatorRow();
      const flow = make('flow', s.row(row.kind === 'text' && row.selectable ? ROW.question : ROW.text), { state });
      if (row.kind === 'subtitle') flow.children = [label(YELLOW_LINES.test(prompt.text) ? ROW.marked : ROW.subtitle, { set: { width: s.row(ROW.subtitle).px(P.width), ...marked.set } })];
      else {
        const value = colourCode(row.valueText);
        const width = s.row(ROW.label).px(P.width);
        flow.children = [label(ROW.prompt, { set: { width, ...marked.set } }), make('label', s.row(ROW.value), { text: value.text, ...(value.colour === null ? {} : { set: { colour: value.colour } }) })];
        // Without a value the text may use the whole line.
        if (value.text === '') flow.children = [label(ROW.subtitle)];
      }
      return flow;
    }
    if (row.kind === 'ref' || row.kind === 'action' || row.kind === 'resetButton') {
      const arrow = this.#arrow && row.kind === 'ref' ? [make('picture', this.#arrow, { state: part })] : [];
      return make('flow', s.row(arrow.length > 0 ? ROW.submenu : ROW.question), { state, children: [...arrow, label(ROW.submenuLabel)] });
    }
    const text = look.text ?? valueText(row);
    const shown: ControlLook = { text, state: look.state ?? part, caret: look.caret ?? false, ...(look.text === undefined && row.numeric ? { colour: colourCode(row.valueText).colour } : {}) };
    return make('flow', s.row(ROW.question), { state, children: [label(ROW.label), this.#control(row, shown, control)] });
  }

  #separatorRow(): Widget {
    const style = this.#separator;
    const flow = make('flow', this.#sheets.row(ROW.text));
    const m = MEASURED.separator;
    if (style) flow.children = [make('control', style, { paint: (p, r) => p.rect({ x: r.x, y: r.y + m.y, width: r.width, height: m.height }, style.num(P.colour) ?? 0xffffffff) })];
    return flow;
  }

  /** A field or drop-down of another page, in one of its own styles. */
  field(p: Painter, r: Rect, s: Style, look: ControlLook, top?: number): void { this.#field(p, r, s, true, look, top); }
  /** The two halves of a switch with other words than On and Off. */
  switch(p: Painter, r: Rect, s: Style, left: boolean, state: WidgetState, words: [string, string]): void { this.#toggle(p, r, s, left, state, words); }

  #control(row: PageRow, look: ControlLook, more: { region?: Widget['region']; handlers?: RegionHandlers }): Widget {
    const s = this.#sheets;
    if (row.kind === 'checkbox') {
      return make('control', s.row(ROW.toggle), { ...more, paint: (p, r) => this.#toggle(p, r, s.row(ROW.toggle), row.value === true || row.value === 1, look.state) });
    }
    if (row.kind === 'date' || row.kind === 'time') {
      const style = s.row(ROW.edit);
      return make('control', style, { ...more, set: { height: s.row(ROW.label).px(P.height) }, paint: (p, r) => {
        const font = this.#tools.assets.font(style);
        if (font) p.text(font, look.text, r.x + style.px(P.contentX), r.y + this.#tools.rules.ascent(style.px(P.fontSize)), style.state(P.colour, look.state) ?? 0xffffffff);
      } });
    }
    const list = row.kind === 'oneOf' || row.kind === 'orderedList';
    const style = s.row(list ? ROW.combo : ROW.edit);
    return make('control', style, { ...more, paint: (p, r) => this.#field(p, r, style, list, look) });
  }

  #field(p: Painter, r: Rect, s: Style, list: boolean, look: ControlLook, top?: number): void {
    const { state } = look;
    const inset = MEASURED.controlInset;
    const inner = { x: r.x + inset, y: r.y + inset, width: r.width - 2 * inset, height: r.height - 2 * inset };
    if (look.boxed) box(p, inner, look.boxed.border, look.boxed.fill);
    else box(p, inner, look.plain ? null : s.state(P.fieldBorder, state), look.plain && state === 'normal' ? null : s.state(P.fieldFill, state));
    const { assets, layout, rules } = this.#tools;
    const size = s.px(P.fontSize);
    const font = assets.font(s);
    if (!font) return;
    let right = inner.x + inner.width - 1;
    if (list) {
      const own = look.arrowRight === undefined ? s.state(P.arrowPicture, state) : null;
      const arrow = own ? assets.picture(own) : assets.of(s, state);
      right = r.x + r.width - s.px(P.arrowGap) - s.px(P.arrowWidth);
      if (arrow && look.arrowRight !== undefined) right = r.x + r.width - look.arrowRight - arrow.width;
      if (arrow) p.picture(arrow, right, r.y + Math.floor((r.height - arrow.height) / 2));
      right -= look.arrowRight === undefined ? s.px(P.arrowGap) : 1;
    }
    const x = r.x + s.px(P.contentX) + s.px(P.innerPad);
    const base = r.y + (top ?? Math.floor((r.height - layout.lineStep(size)) / 2)) + rules.ascent(size);
    const colour = look.colour ?? s.state(P.colour, state) ?? 0xffffffff;
    p.clip({ x: inner.x, y: inner.y, width: Math.max(0, right - inner.x), height: inner.height }, () => {
      const w = p.text(font, look.text, x, base, colour);
      if (look.caret) p.rect({ x: x + w + 1, y: base - rules.ascent(size), width: 1, height: layout.lineStep(size) - 2 }, colour);
    });
  }

  /** The ten pictures 0x225 to 0x22E: on (left half lit) and off, each in five states. */
  #toggle(p: Painter, r: Rect, s: Style, on: boolean, state: WidgetState, words = [this.#sheets.texts.find('On') ?? 'On', this.#sheets.texts.find('Off') ?? 'Off']): void {
    const slot = TOGGLE[state][on ? 0 : 1];
    const index = s.num(slot);
    const pic = index === null ? null : this.#tools.assets.picture(index);
    if (pic) p.picture(pic, r.x, r.y);
    else p.frame(r, 0xff808080);
    const { assets, layout, rules } = this.#tools;
    const size = s.px(P.fontSize) || 14;
    const font = assets.fontAt(s.guid(P.font), size);
    if (!font) return;
    const base = r.y + Math.round((r.height - layout.fontHeight(size)) / 2) + rules.ascent(size);
    words.forEach((word, i) => p.text(font, word, r.x + Math.floor((r.width * (2 * i + 1)) / 4), base, s.state(P.colour, state === 'hover' ? 'normal' : state === 'focusHover' ? 'focus' : state) ?? 0xffffffff, { align: 'centre' }));
  }
}

/** Picture property by state, for on and off. Order read from the pictures: grey or red half, white or red frame. */
const TOGGLE: Record<WidgetState, readonly [number, number]> = {
  normal: [P.switchPicture1, P.switchPicture2], focus: [P.switchPicture7, P.switchPicture8], hover: [P.switchPicture9, P.switchPicture10],
  focusHover: [P.switchPicture5, P.switchPicture6], disabled: [P.switchPicture3, P.switchPicture4],
};
