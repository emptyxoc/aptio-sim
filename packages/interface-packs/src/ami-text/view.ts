import type { KeyBarEntry, KeyInput, Origin, PackContext, PackView, PageRow, Rect } from '@aptio/contracts';
import type { Argb, DialogButton, ListModel, Painter, RegionHandlers, SetupOverlay, TextFont } from '@aptio/renderer';
import {
  BitmapFont, DoubleClick, FontLibrary, OptionPopup, Scene, SetupController, consoleFontData, cutText, formatNumber,
  plainText, scrollFromThumb, scrollThumb, uefiFontData, weekday, wrapText,
} from '@aptio/renderer';
import type { TextLayout } from './layout.ts';
import { CELL_HEIGHT, CELL_WIDTH, COLOURS, EFI, POPUP_ORIGIN, chooseLayout } from './layout.ts';
import type { TseStrings } from './strings.ts';
import { readTseStrings } from './strings.ts';

/** Font of the setup browser: file DAC2B117-B5FB-4964-A312-0DCC77061B9B in the image. */
const SETUP_FONT = 'uefi:DAC2B117';
/** Measured on 'mb10' at one numeric row; longer numbers get the room they need. */
const NUMBER_FIELD = 6;
const FALLBACK_TITLE = 'Aptio Setup Utility';

/** Cells before the first field of "[Thu 01/01/2015]" and "[00:42:09]", and of each field. */
const DATE_FIELDS = [5, 8, 11] as const;
const TIME_FIELDS = [1, 4, 7] as const;

export interface RowText { prompt: string[]; value: string[]; height: number }

export function createAmiTextView(ctx: PackContext): PackView {
  const view = new AmiTextView(ctx);
  return {
    draw: (canvas, timeMs) => view.scene.frame(canvas, timeMs, (p) => view.draw(p)),
    pointer: (e) => view.scene.pointer(e),
    key: (k) => view.key(k),
    keyBar: () => view.keyBar(),
    regions: () => view.scene.regions(),
    masks: () => view.scene.masks(),
    cursor: () => view.scene.cursor(),
    dispose: () => view.dispose(),
  };
}

/** Exposed for tests; the app only sees the PackView. */
export class AmiTextView {
  readonly scene: Scene;
  readonly setup: SetupController;
  readonly layout: TextLayout;
  readonly #ctx: PackContext;
  readonly #fonts: FontLibrary;
  readonly #font: TextFont;
  readonly #left: number;
  readonly #top: number;
  readonly #clicks = new DoubleClick();
  #rowText = new WeakMap<PageRow, RowText>();
  #strings: TseStrings;
  #language: string;

  constructor(ctx: PackContext) {
    this.#ctx = ctx;
    this.scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#fonts = new FontLibrary(ctx.canvasKit);
    this.#font = this.#fonts.add(new BitmapFont(ctx.canvasKit, setupFont(ctx)));
    const place = chooseLayout(ctx.size);
    this.layout = place.layout;
    this.#left = place.x;
    this.#top = place.y;
    this.#language = ctx.session.language;
    this.#strings = readTseStrings(ctx.session.model, this.#language);
    this.setup = new SetupController(ctx, {
      keyMap: this.#strings.keyMap,
      viewport: this.#listRows,
      rowHeight: (row) => this.lines(row).height,
      popupViewport: this.layout.rows - 14,
      texts: { ...this.#strings.texts, helpText: this.#strings.helpText },
      wrap: true,
      onActivate: (row, c) => {
        if (row.kind !== 'checkbox' || row.options || !c.canEdit(row)) return false;
        // Shown like a list of two options, so it opens like one.
        const options = [{ value: false, text: this.#strings.disabled }, { value: true, text: this.#strings.enabled }];
        c.overlay = { kind: 'options', row, popup: new OptionPopup(options, row.value, options.length) };
        ctx.requestRedraw();
        return true;
      },
    });
  }

  dispose(): void {
    this.setup.dispose();
    this.scene.dispose();
    this.#fonts.dispose();
  }

  key(k: KeyInput): boolean {
    if (this.setup.key(k)) return true;
    // A key of the legend whose work is outside this simulation, such as "F8: Q-Flash".
    const named = this.setup.overlay || k.shift || k.ctrl || k.alt ? undefined : this.#strings.legendKeys.find((e) => e.key === k.key);
    if (named) this.#ctx.request({ type: 'blocked-function', name: named.label });
    return named !== undefined;
  }

  /** The keys that the legend on the screen names, with its words. */
  keyBar(): KeyBarEntry[] {
    this.#checkLanguage();
    return this.#strings.legendKeys;
  }

  get #listRows(): number { return this.layout.listLast - this.layout.listFirst + 1; }

  draw(p: Painter): void {
    this.#checkLanguage();
    p.clear(EFI.black);
    this.#frame(p);
    this.#tabs(p);
    this.#list(p);
    this.#help(p);
    if (this.setup.overlay) this.#overlay(p, this.setup.overlay);
  }

  #checkLanguage(): void {
    if (this.#ctx.session.language === this.#language) return;
    this.#rowText = new WeakMap();
    this.#language = this.#ctx.session.language;
    this.#strings = readTseStrings(this.#ctx.session.model, this.#language);
    Object.assign(this.setup.texts, this.#strings.texts, { helpText: this.#strings.helpText });
  }

  // ----- cells

  #cells(column: number, row: number, width: number, height = 1): Rect {
    return { x: this.#left + column * CELL_WIDTH, y: this.#top + row * CELL_HEIGHT, width: width * CELL_WIDTH, height: height * CELL_HEIGHT };
  }

  #write(p: Painter, column: number, row: number, text: string, argb: Argb): void {
    p.text(this.#font, text, this.#left + column * CELL_WIDTH, this.#top + row * CELL_HEIGHT + this.#font.ascent, argb);
  }

  // All text that reaches the screen passes one of these three, so none of its codes do.
  #width(text: string): number { return Math.ceil(this.#font.width(plainText(text)) / CELL_WIDTH); }
  #cut(text: string, cells: number): string { return cutText(plainText(text), this.#font, cells * CELL_WIDTH); }
  #wrap(text: string, cells: number, spaceMustFit = false): string[] {
    return wrapText(plainText(text), this.#font, cells * CELL_WIDTH, { spaceMustFit }).map((l) => l.text);
  }

  // ----- fixed parts

  #frame(p: Painter): void {
    const l = this.layout;
    p.rect(this.#cells(0, l.titleRow, l.columns, l.topRow), COLOURS.bar);
    p.rect(this.#cells(0, l.topRow, l.columns, l.bottomRow - l.topRow + 1), COLOURS.panel);
    p.rect(this.#cells(0, l.versionRow, l.columns), COLOURS.bar);
    p.region({ id: 'screen', rect: this.#cells(0, 0, l.columns, l.rows), role: 'region', origin: l.origin }, { click: (button) => this.#back(button) });

    this.#centred(p, 'title', l.titleRow, this.#strings.title ?? FALLBACK_TITLE,
      this.#strings.title === null ? { tag: 'inferred', rule: 'ami-text-builtin-strings' } : this.#strings.origin);
    if (this.#strings.version) this.#centred(p, 'version', l.versionRow, this.#strings.version, this.#strings.origin);

    const left = '\u2500'.repeat(l.middleColumn - 1);
    const right = '\u2500'.repeat(l.columns - l.middleColumn - 2);
    this.#write(p, 0, l.topRow, `\u250c${left}\u252c${right}\u2510`, COLOURS.frame);
    this.#write(p, 0, l.bottomRow, `\u2514${left}\u2534${right}\u2518`, COLOURS.frame);
    for (let row = l.topRow + 1; row < l.bottomRow; row++) {
      for (const column of [0, l.middleColumn, l.columns - 1]) this.#write(p, column, row, '\u2502', COLOURS.frame);
    }
    this.#write(p, l.helpColumn, l.separatorRow, right, COLOURS.frame);

    let row = l.legendRow;
    const width = l.columns - 1 - l.helpColumn;
    for (const [i, line] of this.#strings.legend.entries()) {
      for (const part of this.#wrap(line, width)) {
        if (row >= l.bottomRow) break;
        this.#write(p, l.helpColumn, row, part, COLOURS.help);
        p.region({ id: `legend:${i}`, rect: this.#cells(l.helpColumn, row, width), role: 'text', label: part, origin: this.#strings.origin });
        row++;
      }
    }
  }

  #centred(p: Painter, id: string, row: number, text: string, origin: Origin): void {
    const l = this.layout;
    const shown = this.#cut(text, l.columns);
    const width = this.#width(shown);
    const column = (l.columns - width) >> 1;
    this.#write(p, column, row, shown, COLOURS.title);
    p.region({ id, rect: this.#cells(column, row, width), role: 'text', label: shown, origin });
  }

  #tabs(p: Painter): void {
    const l = this.layout;
    const { tabs, tabBar, depth } = this.setup;
    const widths = tabs.map((t) => this.#width(t.title) + 2);
    // More tabs than fit: the row starts later, so that the active one is in view.
    let first = 0;
    const end = (from: number): number => widths.slice(from, tabBar.index + 1).reduce((a, b) => a + b, l.firstTabColumn);
    while (first < tabBar.index && end(first) > l.columns) first++;
    let column = l.firstTabColumn;
    for (let i = first; i < tabs.length; i++) {
      const tab = tabs[i]!;
      const width = Math.min(widths[i]!, l.columns - column);
      if (width < 3) break;
      const active = i === tabBar.index;
      if (active || depth === 0) {
        const title = this.#cut(tab.title, width - 2);
        if (active) p.rect(this.#cells(column, l.tabRow, width), COLOURS.activeTabBack);
        this.#write(p, column + 1, l.tabRow, title, active ? COLOURS.activeTab : COLOURS.tab);
        p.region({ id: `tab:${i}`, rect: this.#cells(column, l.tabRow, width), role: 'tab', label: plainText(tab.title), origin: tab.origin, focused: active }, {
          click: (button) => {
            if (button !== 0) this.#back(button);
            else if (active) while (this.setup.back());
            else this.setup.selectTab(i);
          },
        });
      }
      column += width;
    }
  }

  // ----- rows

  /** The lines of one row. Page rows are replaced when they change, so the cache only depends on the language. */
  lines(row: PageRow): RowText {
    const known = this.#rowText.get(row);
    if (known) return known;
    const l = this.layout;
    const text = valueText(row, this.#strings);
    let value: string[] = [];
    if (text !== '') {
      const brackets = row.kind === 'oneOf' || row.kind === 'checkbox';
      if (l.valueOverflow === 'wrap') value = this.#wrap(brackets ? `[${text}]` : text, l.valueWidth);
      else value = text.split('\n').map((t) => (brackets ? `[${this.#cut(t, l.valueWidth - 2)}]` : this.#cut(t, l.valueWidth)));
    }
    const width = value.length > 0 ? l.valueColumn - l.promptColumn - 1 : l.scrollColumn - l.promptColumn;
    const prompt = this.#wrap(row.prompt, width);
    const made = { prompt, value, height: Math.max(1, prompt.length, value.length) };
    this.#rowText.set(row, made);
    return made;
  }

  #list(p: Painter): void {
    const l = this.layout;
    const { list, rows } = this.setup;
    const area = this.#cells(l.arrowColumn, l.listFirst, l.scrollColumn - l.arrowColumn, this.#listRows);
    p.region({ id: 'page', rect: area, role: 'region', label: plainText(this.setup.page?.title ?? '') }, {
      wheel: (d) => list.scrollBy(Math.sign(d) * 3),
      click: (button) => this.#back(button),
    });
    p.clip(area, () => {
      for (const { index, top, height } of list.visible()) {
        const row = rows[index];
        if (row) this.#row(p, row, index, l.listFirst + top, height);
      }
    });
    if (list.total() > this.#listRows) {
      this.#scrollBar(p, 'scroll', list, l.scrollColumn, l.listFirst, this.#listRows, COLOURS.frame);
    }
  }

  #row(p: Painter, row: PageRow, index: number, top: number, height: number): void {
    const l = this.layout;
    const focused = index === this.setup.list.index;
    const colour = row.grayed || !row.visible ? COLOURS.grayed : focused ? COLOURS.focus : row.selectable ? COLOURS.item : COLOURS.text;
    const { prompt, value } = this.lines(row);
    const act: RegionHandlers = {
      click: (button) => {
        if (button !== 0) { this.#back(button); return; }
        if (!row.selectable) return;
        this.setup.focus(index);
        if (this.#clicks.hit(row.key)) this.setup.activate(row);
      },
    };
    p.region({
      id: `row:${row.key}`, rect: this.#cells(l.arrowColumn, top, l.scrollColumn - l.arrowColumn, height), role: 'row',
      label: plainText(row.prompt), rowKey: row.key, origin: row.origin, focused,
    }, act);
    // 'mb10': "Save Changes and Exit" (points to its own page, no callback flag) has no arrow, but
    // "Enroll all Factory Default keys" (own page, with callback flag) has one.
    if (row.kind === 'ref' && !(this.setup.opensNothing(row) && !row.question?.flags.interactive)) this.#write(p, l.arrowColumn, top, '\u25ba', colour);
    prompt.forEach((line, i) => { if (line !== '') this.#write(p, l.promptColumn, top + i, line, colour); });
    if (value.length === 0) return;

    const valueRect = this.#cells(l.valueColumn, top, l.valueWidth, Math.max(1, value.length));
    const editable = focused && this.setup.canEdit(row) && (row.kind === 'numeric' || row.kind === 'date' || row.kind === 'time');
    p.region({ id: `value:${row.key}`, rect: valueRect, role: 'value', label: value.join(' '), rowKey: row.key, origin: row.valueOrigin }, {
      ...act, ...(editable ? { wheel: (d: number) => this.setup.step(row, d < 0 ? 1 : -1) } : {}),
    });
    if (row.kind === 'date' || row.kind === 'time') p.mask(valueRect);
    if (focused && this.setup.dateTime) this.#dateTime(p, row, value[0]!, top);
    else if (focused && row.kind === 'numeric' && !row.grayed) this.#number(p, row, top);
    else value.forEach((line, i) => this.#write(p, l.valueColumn, top + i, line, colour));
  }

  /** Only the field being edited is white; brackets and the other fields keep the item colour. */
  #dateTime(p: Painter, row: PageRow, text: string, top: number): void {
    const l = this.layout;
    const input = this.setup.dateTime!;
    const fields = input.kind === 'date' ? DATE_FIELDS : TIME_FIELDS;
    const at = fields[input.field]!;
    const shown = input.fieldText(input.field);
    this.#write(p, l.valueColumn, top, text.slice(0, at) + ' '.repeat(shown.length) + text.slice(at + shown.length), COLOURS.item);
    this.#write(p, l.valueColumn + at, top, shown, COLOURS.focus);
    fields.forEach((column, position) => {
      p.region({ id: `field:${row.key}:${position}`, rect: this.#cells(l.valueColumn + column, top, input.fieldInfo(position).digits), role: 'button', rowKey: row.key, focused: position === input.field }, {
        click: (button) => {
          if (button !== 0) { this.#back(button); return; }
          while (this.setup.dateTime && this.setup.dateTime.field !== position) this.setup.dateTime.nextField();
        },
      });
    });
  }

  #number(p: Painter, row: PageRow, top: number): void {
    const l = this.layout;
    const o = this.setup.overlay;
    const editing = o?.kind === 'number' && o.row.key === row.key ? o.input : null;
    const text = editing ? editing.text : this.lines(row).value[0]!;
    const width = Math.min(l.valueWidth, Math.max(NUMBER_FIELD, this.#width(text) + 1));
    p.rect(this.#cells(l.valueColumn, top, width), COLOURS.field);
    this.#write(p, l.valueColumn, top, text, COLOURS.fieldText);
  }

  #help(p: Painter): void {
    const l = this.layout;
    const row = this.setup.focused;
    const height = l.separatorRow - l.topRow - 1;
    const rect = this.#cells(l.helpColumn, l.topRow + 1, l.helpWidth, height);
    if (!row || row.help === '') return;
    p.region({ id: 'help', rect, role: 'help', label: plainText(row.help), rowKey: row.key, origin: row.origin });
    this.#wrap(row.help, l.helpWidth, true).slice(0, height).forEach((line, i) => this.#write(p, l.helpColumn, l.topRow + 1 + i, line, COLOURS.help));
  }

  /** Arrows in the first and last cell; the thumb covers at least one cell. */
  #scrollBar(p: Painter, id: string, list: ListModel, column: number, top: number, height: number, argb: Argb): void {
    const total = list.total();
    const view = list.options.viewport;
    const track = { start: top + 1, length: height - 2 };
    const thumb = scrollThumb(track, total, view, list.scroll, Math.max(1, Math.ceil((track.length * view) / total)));
    this.#write(p, column, top, '\u25b2', argb);
    this.#write(p, column, top + height - 1, '\u25bc', argb);
    for (let row = track.start; row < track.start + track.length; row++) {
      this.#write(p, column, row, row >= thumb.start && row < thumb.start + thumb.length ? '\u2588' : '\u2591', argb);
    }
    const rowAt = (y: number): number => Math.floor((y - this.#top) / CELL_HEIGHT);
    const jump = (y: number): void => { list.scrollTo(scrollFromThumb(track, thumb.length, total, view, rowAt(y) - (thumb.length >> 1))); };
    p.region({ id, rect: this.#cells(column, top, 1, height), role: 'button' }, {
      press: (button, _x, y) => {
        if (button !== 0) return;
        const row = rowAt(y);
        if (row <= top) list.scrollBy(-1);
        else if (row >= top + height - 1) list.scrollBy(1);
        else if (row < thumb.start || row >= thumb.start + thumb.length) jump(y);
      },
      drag: (_x, y) => { if (rowAt(y) > top && rowAt(y) < top + height - 1) jump(y); },
    });
  }

  #back(button: number): void { if (button === 2) this.setup.run('back'); }

  // ----- popups and dialogs

  #overlay(p: Painter, o: SetupOverlay): void {
    p.modal();
    const l = this.layout;
    const inPlace = o.kind === 'number';
    p.region({ id: 'outside', rect: this.#cells(0, 0, l.columns, l.rows), role: 'region' }, {
      click: (button) => {
        if (button === 2) this.setup.cancel();
        else if (inPlace) this.setup.commit();
      },
      ...(inPlace ? { wheel: (d: number) => { this.setup.cancel(); this.setup.step(o.row, d < 0 ? 1 : -1); } } : {}),
    });
    switch (o.kind) {
      case 'number': break;
      case 'options': {
        const { popup, row } = o;
        this.#listPopup(p, row.prompt, popup.options.map((x) => x.text), popup.list, {
          grayed: (i) => popup.options[i]?.grayed === true, pick: () => this.setup.commit(),
        });
        break;
      }
      case 'ordered': {
        const { editor, row } = o;
        this.#listPopup(p, row.prompt, editor.items.map((x) => x.text), editor.list, {
          drag: (to) => { if (to !== editor.list.index) editor.moveTo(editor.list.index, to); }, pick: () => this.setup.commit(),
        });
        break;
      }
      case 'text': {
        const width = Math.min(l.columns - 10, Math.max(20, (o.input.options.maxLength ?? 20) + 1));
        this.#fieldPopup(p, o.row.prompt, o.input.shown(), o.input.caret, width, o.error ? `At least ${o.input.options.minLength ?? 0} characters.` : null);
        break;
      }
      case 'password': {
        const d = o.dialog;
        const note = d.error === 'mismatch' ? this.#strings.password.mismatch : d.error === 'too-short' ? `At least ${d.minLength} characters.` : null;
        this.#fieldPopup(p, d.stage === 'new' ? this.#strings.password.create : this.#strings.password.confirm, d.input.shown(), d.input.caret, d.maxLength + 1, note);
        break;
      }
      case 'message':
      case 'save': this.#question(p, o.dialog.title, o.dialog.text, o.dialog.buttons, o.dialog.index, (i) => { o.dialog.index = i; this.setup.commit(); }); break;
      case 'help': {
        const lines = this.#wrap(o.panel.text, l.columns - 24);
        o.panel.setTotal(lines.length);
        this.#listPopup(p, o.panel.title, lines, o.panel.list, { plain: true, button: this.setup.texts.ok, pick: () => this.setup.cancel() });
        break;
      }
      case 'search': {
        const { panel } = o;
        const width = l.columns - 24;
        const box = this.#box(p, '', width, o.panel.list.options.viewport + 3);
        this.#field(p, box.column, box.row, width, panel.input.shown(), panel.input.caret);
        this.#entries(p, panel.hits.map((h) => h.label), panel.list, box.column, box.row + 2, width, { pick: () => this.setup.commit() });
        break;
      }
    }
  }

  /** Framed box in the middle of the screen; returns its first inner cell. */
  #box(p: Painter, title: string, width: number, height: number): { column: number; row: number } {
    const l = this.layout;
    const column = (l.columns - width - 4) >> 1;
    const row = (l.rows - height - 2) >> 1;
    const rect = this.#cells(column, row, width + 4, height + 2);
    p.rect(rect, COLOURS.popup);
    const line = '\u2500'.repeat(width + 2);
    this.#write(p, column, row, `\u250c${line}\u2510`, COLOURS.popupText);
    this.#write(p, column, row + height + 1, `\u2514${line}\u2518`, COLOURS.popupText);
    for (let r = row + 1; r <= row + height; r++) for (const c of [column, column + width + 3]) this.#write(p, c, r, '\u2502', COLOURS.popupText);
    if (title.trim() !== '') {
      const shown = ` ${this.#cut(title.trim(), width)} `;
      const at = column + ((width + 4 - this.#width(shown)) >> 1);
      p.rect(this.#cells(at, row, this.#width(shown)), COLOURS.popup);
      this.#write(p, at, row, shown, COLOURS.popupText);
    }
    p.region({ id: 'dialog', rect, role: 'dialog', label: plainText(title), origin: POPUP_ORIGIN }, { click: (button) => { if (button === 2) this.setup.cancel(); } });
    return { column: column + 2, row: row + 1 };
  }

  #listPopup(p: Painter, title: string, texts: string[], list: ListModel, o: EntryOptions & { button?: string }): void {
    const l = this.layout;
    const room = l.columns - 12;
    const width = Math.min(room, Math.max(16, this.#width(title.trim()) + 2, ...texts.map((t) => this.#width(t) + 2)));
    const rows = Math.min(list.options.viewport, Math.max(1, list.total()));
    const box = this.#box(p, title, width, rows + (o.button ? 2 : 0));
    this.#entries(p, texts, list, box.column, box.row, width, o);
    if (o.button) this.#buttons(p, [{ id: 'ok', label: o.button }], 0, box.column, box.row + rows + 1, width, () => o.pick());
  }

  #entries(p: Painter, texts: string[], list: ListModel, column: number, top: number, width: number, o: EntryOptions): void {
    const rows = Math.min(list.options.viewport, Math.max(1, list.total()));
    const bar = list.total() > list.options.viewport;
    p.region({ id: 'entries', rect: this.#cells(column, top, width, rows), role: 'region' }, {
      wheel: (d) => { if (o.plain) list.scrollBy(Math.sign(d) * 3); else list.move(d > 0 ? 1 : -1); },
      click: (button) => { if (button === 2) this.setup.cancel(); },
    });
    for (const { index, top: at } of list.visible()) {
      const text = this.#cut(texts[index] ?? '', width - 2);
      const focused = !o.plain && index === list.index;
      const row = top + at;
      if (focused) p.rect(this.#cells(column, row, width), COLOURS.popupFocusBack);
      const colour = focused ? COLOURS.popupFocus : o.grayed?.(index) ? COLOURS.popupGrayed : COLOURS.popupText;
      this.#write(p, column + 1, row, text, colour);
      if (o.plain) continue;
      p.region({ id: `option:${index}`, rect: this.#cells(column, row, width), role: 'button', label: text, focused }, {
        press: (button) => { if (button === 0) list.select(index); },
        click: (button) => {
          if (button === 2) this.setup.cancel();
          else if (button === 0 && list.index === index && this.#clicks.hit(`option:${index}`)) o.pick();
        },
        ...(o.drag ? { drag: (_x: number, y: number) => {
          const to = Math.floor((y - this.#top) / CELL_HEIGHT) - top + list.scroll;
          if (to >= 0 && to < list.count) o.drag!(to);
        } } : {}),
      });
    }
    if (bar) this.#scrollBar(p, 'popup-scroll', list, column + width, top, rows, COLOURS.popupText);
  }

  #question(p: Painter, title: string, text: string, buttons: DialogButton[], index: number, press: (index: number) => void): void {
    const l = this.layout;
    const lines = this.#wrap(text, l.columns - 30);
    const row = buttons.reduce((n, b) => n + this.#width(b.label) + 4, 0);
    const width = Math.max(24, this.#width(title.trim()) + 2, row, ...lines.map((t) => this.#width(t)));
    const box = this.#box(p, title, width, lines.length + 4);
    lines.forEach((line, i) => this.#write(p, box.column + ((width - this.#width(line)) >> 1), box.row + 1 + i, line, COLOURS.popupText));
    this.#buttons(p, buttons, index, box.column, box.row + lines.length + 2, width, press);
  }

  #buttons(p: Painter, buttons: DialogButton[], index: number, column: number, row: number, width: number, press: (index: number) => void): void {
    const total = buttons.reduce((n, b) => n + this.#width(b.label) + 4, 0);
    let at = column + ((width - total) >> 1) + 1;
    buttons.forEach((b, i) => {
      const cells = this.#width(b.label) + 2;
      const focused = i === index;
      if (focused) p.rect(this.#cells(at, row, cells), COLOURS.popupFocusBack);
      this.#write(p, at + 1, row, plainText(b.label), focused ? COLOURS.popupFocus : COLOURS.popupText);
      p.region({ id: `button:${b.id}`, rect: this.#cells(at, row, cells), role: 'button', label: plainText(b.label), focused, origin: POPUP_ORIGIN }, {
        click: (button) => { if (button === 0) press(i); else if (button === 2) this.setup.cancel(); },
      });
      at += cells + 2;
    });
  }

  #fieldPopup(p: Painter, title: string, text: string, caret: number, fieldWidth: number, note: string | null): void {
    const width = Math.max(24, fieldWidth, this.#width(title.trim()) + 2);
    const box = this.#box(p, title, width, 4);
    this.#field(p, box.column + ((width - fieldWidth) >> 1), box.row + 1, fieldWidth, text, caret);
    if (note) this.#write(p, box.column + ((width - this.#width(note)) >> 1), box.row + 3, note, COLOURS.popupText);
  }

  #field(p: Painter, column: number, row: number, width: number, text: string, caret: number): void {
    p.rect(this.#cells(column, row, width), COLOURS.popupFocusBack);
    const from = Math.max(0, caret - width + 1);
    this.#write(p, column, row, text.slice(from, from + width), COLOURS.popupFocus);
    p.rect({ ...this.#cells(column + caret - from, row, 1), y: this.#cells(0, row, 1).y + CELL_HEIGHT - 3, height: 2 }, COLOURS.popupFocus);
    p.region({ id: 'field', rect: this.#cells(column, row, width), role: 'button' });
  }
}

interface EntryOptions {
  /** Text to read only: no focus bar. */
  plain?: boolean;
  grayed?: (index: number) => boolean;
  /** Double click, or the button. */
  pick: () => void;
  /** Entry dragged to another place. */
  drag?: (to: number) => void;
}

/** Value column without the brackets of selectable options. */
function valueText(row: PageRow, strings: TseStrings): string {
  const v = row.value;
  const two = (n: number | undefined): string => String(n ?? 0).padStart(2, '0');
  if (row.kind === 'date' && Array.isArray(v) && v.length >= 3) {
    return `[${strings.weekdays[weekday(v[0]!, v[1]!, v[2]!)] ?? '???'} ${two(v[1])}/${two(v[2])}/${String(v[0]).padStart(4, '0')}]`;
  }
  if (row.kind === 'time' && Array.isArray(v) && v.length >= 3) return `[${two(v[0])}:${two(v[1])}:${two(v[2])}]`;
  if (row.kind === 'numeric' && row.valueText === '' && typeof v === 'number') return formatNumber(v, row.question?.radix ?? 'dec');
  if (row.kind === 'orderedList' && Array.isArray(v)) return v.map((x) => row.options?.find((o) => o.value === x)?.text ?? String(x)).join('\n');
  // 'mb10' shows its check boxes (Quiet Boot, Console Redirection) in words.
  if (row.kind === 'checkbox' && typeof v === 'boolean') return v ? strings.enabled : strings.disabled;
  return plainText(row.valueText);
}

/** The board's own console font (8x19 cells), or the built-in one. */
export function setupFont(ctx: PackContext): NonNullable<ReturnType<typeof uefiFontData>> {
  const fonts = ctx.resources.fonts;
  const candidates = [...fonts.filter((f) => f.id === SETUP_FONT), ...fonts.filter((f) => f.id !== SETUP_FONT && f.kind === 'uefi-simple')];
  for (const ref of candidates) {
    try {
      const data = uefiFontData(ref);
      // Without letters it is a symbol font.
      if (data && data.glyphs.has(0x41) && data.glyphs.has(0x61)) return data;
    } catch {
      // A damaged font package: the next one, or the built-in font.
    }
  }
  return consoleFontData();
}

