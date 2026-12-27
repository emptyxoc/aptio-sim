import type { KeyBarEntry, KeyInput, Origin, PackContext, PackView, PageRow, PageView, Rect } from '@aptio/contracts';
import type { Argb, DialogButton, ListModel, Painter, RegionHandlers, SetupKeyMap, SetupOverlay, TextFont } from '@aptio/renderer';
import { BitmapFont, DoubleClick, FontLibrary, Scene, SetupController, cutText, formatNumber, plainText, scrollFromThumb, weekday, wrapText } from '@aptio/renderer';
import { setupFont } from '../ami-text/view.ts';
import type { Look, Pair } from './look.ts';
import { KEY, STATE, WIDGET, readLook } from './look.ts';

/**
 * The 80x25 text screen of AMIBIOS 8 in cells of 8x19 pixels. Positions are those of the setup program ("v02.61", module 04h, the same
 * bytes in both boards read so far): divider at 36h, labels cut after 30 cells, "[" at column 33, help two cells inside its panel.
 * The first row of the legend is taken from a photo of a Rampage III Extreme.
 */
const L = {
  columns: 80, rows: 25, cellWidth: 8, cellHeight: 19,
  titleRow: 0, tabRow: 1, firstTabColumn: 0, lastTabColumn: 77, topRow: 2, bottomRow: 23, footerRow: 24,
  divider: 54, listColumn: 2, listFirst: 3, listLast: 22, labelWidth: 30, bracketColumn: 33, valueWidth: 18, scrollColumn: 53,
  helpColumn: 56, helpWidth: 22, helpLast: 14, legendColumn: 55, legendWidth: 24, legendRow: 15,
  optionsWidth: 22, optionsRows: 16, messageRows: 16, messageWidth: 74,
} as const;
const LIST_ROWS = L.listLast - L.listFirst + 1;
/** Sizes and places of windows follow the formulas of the setup program; the frame lines were not compared with a picture. */
const DERIVED: Origin = { tag: 'inferred', rule: 'amibios8-frame-and-windows' };
/** A place kept for a reading that is not known stays empty; the font has no figure space. */
const blank = (text: string): string => text.replaceAll('\u2007', ' ');
const DATE_FIELDS = [5, 8, 11] as const;
const TIME_FIELDS = [1, 4, 7] as const;

export class Amibios8View implements PackView {
  readonly scene: Scene;
  readonly setup: SetupController;
  readonly #ctx: PackContext;
  readonly #fonts: FontLibrary;
  readonly #font: TextFont;
  readonly #left: number;
  readonly #top: number;
  readonly #clicks = new DoubleClick();
  #look: Look;
  #language: string;

  constructor(ctx: PackContext) {
    this.#ctx = ctx;
    this.scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#fonts = new FontLibrary(ctx.canvasKit);
    this.#font = this.#fonts.add(new BitmapFont(ctx.canvasKit, setupFont(ctx)));
    this.#left = Math.max(0, (ctx.size.width - L.columns * L.cellWidth) >> 1);
    this.#top = Math.max(0, (ctx.size.height - L.rows * L.cellHeight) >> 1);
    this.#language = ctx.session.language;
    this.#look = readLook(ctx.session.model, this.#language);
    this.setup = new SetupController(ctx, {
      keyMap: this.#keyMap(), viewport: LIST_ROWS, popupViewport: L.optionsRows, texts: this.#look.texts, wrap: true,
      pageFilter: (page) => this.#withoutEmptyLines(page),
      onActivate: (row, c) => this.#activate(row, c),
    });
  }

  draw(canvas: Parameters<PackView['draw']>[0], timeMs: number): ReturnType<PackView['draw']> { return this.scene.frame(canvas, timeMs, (p) => this.#draw(p)); }
  pointer(e: Parameters<PackView['pointer']>[0]): ReturnType<PackView['pointer']> { return this.scene.pointer(e); }
  key(k: KeyInput): boolean { return this.setup.key(k); }
  regions(): ReturnType<PackView['regions']> { return this.scene.regions(); }
  masks(): ReturnType<NonNullable<PackView['masks']>> { return this.scene.masks(); }
  cursor(): ReturnType<NonNullable<PackView['cursor']>> { return this.scene.cursor(); }
  dispose(): void {
    this.setup.dispose();
    this.scene.dispose();
    this.#fonts.dispose();
  }

  keyBar(): KeyBarEntry[] { return this.#look.keyBar; }

  // ----- behaviour

  #keyMap(): SetupKeyMap {
    const map: SetupKeyMap = {
      ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'tab-previous', ArrowRight: 'tab-next', PageUp: 'page-up', PageDown: 'page-down', Home: 'home', End: 'end',
      Enter: 'select', Tab: 'next-field', '+': 'increase', '-': 'decrease', F1: 'help', F10: 'save-exit', Escape: 'back',
    };
    // Which other keys work is written beside the lines of the exit page.
    for (const key of this.#look.keys.values()) {
      if (key === KEY.f5) map['F5'] = 'optimized-defaults';
      else if (key === KEY.f7) map['F7'] = 'previous-values';
      else if (key === KEY.f8) map['F8'] = 'failsafe-defaults';
    }
    return map;
  }

  /** A line whose code answers "hidden" has no text here, and one that only waits for data shows nothing useful. */
  #withoutEmptyLines(page: PageView): PageView {
    // "Supervisor Password :Not Installed": the state lines stand in the order of the entries below them.
    const set = page.rows.filter((r) => r.kind === 'password').map((r) => r.valueText !== '');
    let state = 0;
    const rows = set.length === 0 ? page.rows : page.rows.map((r) => (r.kind === 'text' && r.valueText === 'Not Installed' && set[state++] ? { ...r, valueText: 'Installed' } : r));
    return { ...page, rows: rows.filter((r) => !(r.kind === 'text' && this.#look.runtime.has(r.key) && r.valueText.trim() === '' && r.prompt.trim() === '')) };
  }

  #activate(row: PageRow, c: SetupController): boolean {
    if (row.kind !== 'action' || row.grayed) return false;
    switch (this.#look.keys.get(row.key)) {
      case KEY.f10: c.confirmSave('exit'); return true;
      case KEY.escape: c.confirmExit(); return true;
      case KEY.f5: c.confirmDefaults('optimized'); return true;
      case KEY.f7: c.confirmDefaults('previous'); return true;
      case KEY.f8: c.confirmDefaults('failsafe'); return true;
      default: {
        // The question is in the file; what follows the answer is code.
        const text = this.#look.questions.get(row.key);
        const name = plainText(row.prompt).trim();
        if (!text) return false;
        c.message({ title: '', text, buttons: [{ id: 'ok', label: c.texts.ok }, { id: 'cancel', label: c.texts.cancel }], focus: 'ok', cancelId: 'cancel' },
          (choice) => { if (choice === 'ok') this.#ctx.request({ type: 'blocked-function', name }); });
        return true;
      }
    }
  }

  // ----- cells

  #cells(column: number, row: number, width: number, height = 1): Rect {
    return { x: this.#left + column * L.cellWidth, y: this.#top + row * L.cellHeight, width: width * L.cellWidth, height: height * L.cellHeight };
  }
  /** Text on its own ground, like characters with an attribute. */
  #write(p: Painter, column: number, row: number, text: string, pair: Pair): void {
    if (text === '') return;
    p.rect(this.#cells(column, row, this.#width(text)), pair.back);
    p.text(this.#font, text, this.#left + column * L.cellWidth, this.#top + row * L.cellHeight + this.#font.ascent, pair.fore);
  }
  #width(text: string): number { return Math.ceil(this.#font.width(text) / L.cellWidth); }
  #cut(text: string, cells: number): string { return cutText(blank(plainText(text)), this.#font, cells * L.cellWidth, ''); }
  #wrap(text: string, cells: number): string[] { return wrapText(blank(plainText(text)), this.#font, cells * L.cellWidth).map((l) => l.text); }
  #pair(widget: number, state: number): Pair { return this.#look.pair(widget, state); }
  #back(button: number): void { if (button === 2) this.setup.run('back'); }

  // ----- fixed parts

  #draw(p: Painter): void {
    if (this.#ctx.session.language !== this.#language) {
      this.#language = this.#ctx.session.language;
      this.#look = readLook(this.#ctx.session.model, this.#language);
      Object.assign(this.setup.texts, this.#look.texts);
    }
    p.clear(0xff000000);
    this.#frame(p);
    this.#tabs(p);
    this.#list(p);
    this.#side(p);
    if (this.setup.overlay) this.#overlay(p, this.setup.overlay);
  }

  #frame(p: Painter): void {
    const bar = this.#pair(WIDGET.bar, STATE.normal);
    const line = this.#pair(WIDGET.item, STATE.normal);
    p.rect(this.#cells(0, L.titleRow, L.columns), bar.back);
    p.rect(this.#cells(0, L.tabRow, L.columns), this.#pair(WIDGET.bar, STATE.disabled).back);
    p.rect(this.#cells(0, L.topRow, L.columns, L.bottomRow - L.topRow + 1), line.back);
    p.rect(this.#cells(0, L.footerRow, L.columns), bar.back);
    p.region({ id: 'screen', rect: this.#cells(0, 0, L.columns, L.rows), role: 'region', origin: this.#look.origin }, { click: (button) => this.#back(button) });
    const title = this.#look.titles.get(this.setup.ref?.formId ?? -1) ?? this.#look.titles.get(this.setup.tabs[0]?.formId ?? -1) ?? '';
    this.#centred(p, 'title', L.titleRow, title, bar);
    this.#centred(p, 'version', L.footerRow, this.#look.footer, bar);
    const left = '\u2500'.repeat(L.divider - 1);
    const right = '\u2500'.repeat(L.columns - L.divider - 2);
    this.#write(p, 0, L.topRow, `\u250c${left}\u252c${right}\u2510`, line);
    this.#write(p, 0, L.bottomRow, `\u2514${left}\u2534${right}\u2518`, line);
    for (let row = L.topRow + 1; row < L.bottomRow; row++) for (const column of [0, L.divider, L.columns - 1]) this.#write(p, column, row, '\u2502', line);
  }

  /** The strings bring their own blanks: "    Rampage III Extreme BIOS Setup             Version 1502". */
  #centred(p: Painter, id: string, row: number, text: string, pair: Pair): void {
    const shown = this.#cut(text, L.columns);
    const width = this.#width(shown);
    const column = (L.columns - width) >> 1;
    this.#write(p, column, row, shown, pair);
    p.region({ id, rect: this.#cells(column, row, width), role: 'text', label: shown.trim(), origin: this.#look.origin });
  }

  #tabs(p: Painter): void {
    const { tabs, tabBar, depth } = this.setup;
    const normal = this.#pair(WIDGET.bar, STATE.disabled);
    const active = this.#pair(WIDGET.bar, STATE.active);
    const widths = tabs.map((t) => this.#width(plainText(t.title)) + 4);
    const end = L.lastTabColumn + 4;
    let first = 0;
    const reach = (from: number): number => widths.slice(from, tabBar.index + 1).reduce((a, b) => a + b, L.firstTabColumn);
    while (first < tabBar.index && reach(first) >= end) first++;
    let column = L.firstTabColumn;
    let i = first;
    for (; i < tabs.length && column + widths[i]! < end; i++) {
      const tab = tabs[i]!;
      const at = i;
      const width = widths[i]!;
      const on = i === tabBar.index;
      if (on || depth === 0) {
        this.#write(p, column + 2, L.tabRow, plainText(tab.title), on ? active : normal);
        p.region({ id: `tab:${i}`, rect: this.#cells(column, L.tabRow, width), role: 'tab', label: plainText(tab.title), origin: tab.origin, focused: on }, {
          click: (button) => {
            if (button !== 0) this.#back(button);
            else if (on) while (this.setup.back());
            else this.setup.selectTab(at);
          },
        });
      }
      column += width;
    }
    if (depth > 0) return;
    if (first > 0) this.#write(p, 0, L.tabRow, '\u25c4', normal);
    if (i < tabs.length) this.#write(p, L.columns - 1, L.tabRow, '\u25ba', normal);
  }

  #side(p: Painter): void {
    const pair = this.#pair(WIDGET.item, STATE.normal);
    const row = this.setup.focused;
    if (row && row.help !== '') {
      const rows = L.helpLast - L.topRow;
      p.region({ id: 'help', rect: this.#cells(L.helpColumn, L.topRow + 1, L.helpWidth, rows), role: 'help', label: plainText(row.help), rowKey: row.key, origin: row.origin });
      this.#wrap(row.help, L.helpWidth).slice(0, rows).forEach((line, i) => this.#write(p, L.helpColumn, L.topRow + 1 + i, line, pair));
    }
    this.#look.legend(row).split('\n').slice(0, L.bottomRow - L.legendRow).forEach((line, i) => {
      const shown = this.#cut(line, L.legendWidth);
      this.#write(p, L.legendColumn, L.legendRow + i, shown, pair);
      p.region({ id: `legend:${i}`, rect: this.#cells(L.legendColumn, L.legendRow + i, L.legendWidth), role: 'text', label: shown.trim(), origin: this.#look.origin });
    });
  }

  // ----- rows

  #list(p: Painter): void {
    const { list, rows } = this.setup;
    const area = this.#cells(1, L.listFirst, L.scrollColumn - 1, LIST_ROWS);
    p.region({ id: 'page', rect: area, role: 'region', label: plainText(this.setup.page?.title ?? '') }, {
      wheel: (d) => list.scrollBy(Math.sign(d) * 3), click: (button) => this.#back(button),
    });
    for (const { index, top } of list.visible()) if (rows[index]) this.#row(p, rows[index], index, L.listFirst + top);
    if (list.total() > LIST_ROWS) this.#scrollBar(p, 'scroll', list, L.scrollColumn, L.listFirst, LIST_ROWS, WIDGET.item);
  }

  #row(p: Painter, row: PageRow, index: number, top: number): void {
    const focused = index === this.setup.list.index;
    const state = row.grayed || !row.visible ? STATE.disabled : focused ? STATE.focus : row.selectable ? STATE.normal : STATE.title;
    const pair = row.kind === 'text' && !row.grayed && row.visible ? this.#look.line(row.key) : this.#pair(WIDGET.item, state);
    const act: RegionHandlers = {
      click: (button) => {
        if (button !== 0) { this.#back(button); return; }
        if (!row.selectable) return;
        this.setup.focus(index);
        if (this.#clicks.hit(row.key)) this.setup.activate(row);
      },
    };
    p.region({
      id: `row:${row.key}`, rect: this.#cells(1, top, L.scrollColumn - 1, 1), role: 'row', label: plainText(row.prompt), rowKey: row.key, origin: row.origin, focused,
    }, act);
    if (this.#look.lines.has(row.key)) { this.#write(p, L.listColumn, top, '\u2500'.repeat(L.scrollColumn - L.listColumn), this.#pair(WIDGET.item, STATE.normal)); return; }

    const room = L.scrollColumn - L.listColumn;
    if (row.kind === 'ref' || row.kind === 'action' || row.kind === 'password') {
      const text = this.#cut(row.prompt, room - 2);
      if (row.kind === 'ref') this.#write(p, L.listColumn, top, '\u25ba', pair);
      const at = row.kind === 'ref' ? L.listColumn + 2 : L.listColumn;
      this.#write(p, at, top, text, pair);
      if (row.kind === 'ref' && row.valueText !== '') this.#value(p, row, `[${this.#cut(row.valueText, L.valueWidth)}]`, Math.max(L.bracketColumn, at + this.#width(text) + 1), top, pair, act);
      return;
    }
    if (row.kind === 'text' || row.kind === 'subtitle') {
      const text = this.#cut(row.prompt, room);
      this.#write(p, L.listColumn, top, text, pair);
      if (row.valueText !== '') this.#value(p, row, row.valueText, L.listColumn + this.#width(text) + (/[^\s:]$/.test(text) ? 1 : 0), top, pair, act);
      return;
    }
    const label = this.#cut(row.prompt, L.labelWidth);
    this.#write(p, L.listColumn, top, label, pair);
    const slot = this.#look.slots.get(row.key);
    if (slot) this.#write(p, L.listColumn + slot[0], top, label.slice(slot[0], slot[0] + slot[1]), this.#look.line(''));
    const o = this.setup.overlay;
    if (focused && this.setup.dateTime) { this.#dateTime(p, row, top, act); return; }
    if (o?.kind === 'number' && o.row.key === row.key) {
      this.#write(p, L.bracketColumn, top, '[', pair);
      this.#write(p, L.bracketColumn + 1, top, o.input.text.padEnd(5), this.#pair(WIDGET.item, STATE.active));
      this.#write(p, L.bracketColumn + 1 + Math.max(5, o.input.text.length), top, ']', pair);
      return;
    }
    this.#value(p, row, `[${this.#cut(this.#text(row), L.valueWidth)}]`, L.bracketColumn, top, pair, act);
  }

  #value(p: Painter, row: PageRow, text: string, column: number, top: number, pair: Pair, act: RegionHandlers): void {
    const shown = this.#cut(text, L.scrollColumn - column);
    const rect = this.#cells(column, top, Math.max(1, this.#width(shown)));
    const step = this.setup.focused?.key === row.key && this.setup.canEdit(row) && row.kind !== 'ref' && row.kind !== 'string';
    p.region({ id: `value:${row.key}`, rect, role: 'value', label: shown, rowKey: row.key, origin: row.valueOrigin }, { ...act, ...(step ? { wheel: (d: number) => this.setup.step(row, d < 0 ? 1 : -1) } : {}) });
    if (row.kind === 'date' || row.kind === 'time') p.mask(rect);
    this.#write(p, column, top, shown, pair);
  }

  #text(row: PageRow): string {
    const v = row.value;
    const two = (n: number | undefined): string => String(n ?? 0).padStart(2, '0');
    if (row.kind === 'date' && Array.isArray(v) && v.length >= 3) return `${this.#look.weekdays[weekday(v[0]!, v[1]!, v[2]!)] ?? '???'} ${two(v[1])}/${two(v[2])}/${String(v[0]).padStart(4, '0')}`;
    if (row.kind === 'time' && Array.isArray(v) && v.length >= 3) return `${two(v[0])}:${two(v[1])}:${two(v[2])}`;
    if (row.kind === 'numeric' && row.valueText === '' && typeof v === 'number') return formatNumber(v, 'dec').padEnd(3);
    return plainText(row.valueText).trimStart();
  }

  #dateTime(p: Painter, row: PageRow, top: number, act: RegionHandlers): void {
    const input = this.setup.dateTime!;
    this.#value(p, row, `[${this.#text(row)}]`, L.bracketColumn, top, this.#pair(WIDGET.item, STATE.focus), act);
    (input.kind === 'date' ? DATE_FIELDS : TIME_FIELDS).forEach((column, position) => {
      const active = position === input.field;
      if (active) this.#write(p, L.bracketColumn + column, top, input.fieldText(position), this.#pair(WIDGET.item, STATE.active));
      p.region({ id: `field:${row.key}:${position}`, rect: this.#cells(L.bracketColumn + column, top, input.fieldInfo(position).digits), role: 'button', rowKey: row.key, focused: active }, {
        click: (button) => {
          if (button !== 0) { this.#back(button); return; }
          while (this.setup.dateTime && this.setup.dateTime.field !== position) this.setup.dateTime.nextField();
        },
      });
    });
  }

  /** Size and place of the slider in the whole-number steps of the setup program. */
  #scrollBar(p: Painter, id: string, list: ListModel, column: number, top: number, height: number, widget: number): void {
    const pair = this.#pair(widget, STATE.normal);
    const ground = this.#pair(widget, STATE.disabled);
    const total = list.total();
    const view = list.options.viewport;
    const track = { start: top + 1, length: height - 2 };
    const share = Math.floor((height * 100) / total) * track.length;
    const length = Math.min(track.length, Math.max(1, Math.floor(share / 100) + ((share % 100) * 2 >= 100 ? 1 : 0)));
    const step = Math.max(1, Math.floor(((total - height) * 10) / Math.max(1, track.length - length)));
    const place = list.scroll === 0 ? 0 : Math.min(track.length - length, Math.floor(((list.scroll + 1) * 10) / step));
    const thumb = { start: track.start + place, length };
    this.#write(p, column, top, '\u25b2', pair);
    this.#write(p, column, top + height - 1, '\u25bc', pair);
    for (let row = track.start; row < track.start + track.length; row++) {
      const on = row >= thumb.start && row < thumb.start + thumb.length;
      this.#write(p, column, row, on ? '\u2588' : '\u2592', on ? pair : ground);
    }
    const rowAt = (y: number): number => Math.floor((y - this.#top) / L.cellHeight);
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

  // ----- windows

  #overlay(p: Painter, o: SetupOverlay): void {
    p.modal();
    const inPlace = o.kind === 'number';
    p.region({ id: 'outside', rect: this.#cells(0, 0, L.columns, L.rows), role: 'region' }, {
      click: (button) => { if (button === 2) this.setup.cancel(); else if (inPlace) this.setup.commit(); },
    });
    switch (o.kind) {
      case 'options': this.#listWindow(p, this.#look.optionsTitle, o.popup.options.map((x) => x.text), o.popup.list, () => this.setup.commit()); break;
      case 'ordered': this.#listWindow(p, plainText(o.row.prompt).trim(), o.editor.items.map((x) => x.text), o.editor.list, () => this.setup.commit()); break;
      case 'help': {
        const lines = this.#look.help;
        o.panel.setTotal(lines.length);
        this.#message(p, o.panel.title, lines, true, [{ id: 'ok', label: this.setup.texts.ok }], 0, () => this.setup.cancel(), o.panel.list);
        break;
      }
      case 'text': this.#fieldWindow(p, plainText(o.row.prompt).trim(), o.input.shown(), o.input.caret, Math.min(40, (o.input.options.maxLength ?? 20) + 1), null); break;
      case 'password': {
        const d = o.dialog;
        this.#fieldWindow(p, d.stage === 'new' ? this.#look.password.create : this.#look.password.confirm, d.input.shown(), d.input.caret, Math.min(40, d.maxLength + 1), d.error === 'mismatch' ? this.#look.password.mismatch : null);
        break;
      }
      case 'message':
      case 'save': this.#message(p, '', this.#wrap(o.dialog.text, L.messageWidth), false, o.dialog.buttons, o.dialog.index, (i) => { o.dialog.index = i; this.setup.commit(); }); break;
      default: break;
    }
  }

  /** Single frame around the given cells, title in the middle of its top line. */
  #window(p: Painter, title: string, column: number, row: number, width: number, height: number, widget: number): void {
    const text = this.#pair(widget, STATE.normal);
    const rect = this.#cells(column, row, width, height);
    p.rect(rect, text.back);
    const line = '\u2500'.repeat(width - 2);
    this.#write(p, column, row, `\u250c${line}\u2510`, text);
    this.#write(p, column, row + height - 1, `\u2514${line}\u2518`, text);
    for (let r = row + 1; r < row + height - 1; r++) for (const c of [column, column + width - 1]) this.#write(p, c, r, '\u2502', text);
    const shown = this.#cut(title, width - 6);
    if (shown !== '' && widget === WIDGET.window) this.#write(p, column + ((width - this.#width(shown) - 2) >> 1), row, ` ${shown} `, this.#pair(widget, STATE.title));
    p.region({ id: 'dialog', rect, role: 'dialog', label: title, origin: DERIVED }, { click: (button) => { if (button === 2) this.setup.cancel(); } });
  }
  /** Windows stand in the middle of the page between the menu bar and the bottom line. */
  #middle(height: number): number { return L.topRow + ((L.bottomRow - L.topRow + 1 - height) >> 1); }

  #listWindow(p: Painter, title: string, texts: string[], list: ListModel, pick: () => void): void {
    const shown = texts.map((t) => plainText(t).trimEnd());
    const rows = Math.min(list.options.viewport, Math.max(1, list.total()));
    const width = Math.min(L.columns, Math.max(L.optionsWidth, ...shown.map((t) => this.#width(t) + 4)));
    const column = (L.columns - width) >> 1;
    const top = this.#middle(rows + 2);
    this.#window(p, title, column, top, width, rows + 2, WIDGET.window);
    p.region({ id: 'entries', rect: this.#cells(column + 1, top + 1, width - 2, rows), role: 'region' }, {
      wheel: (d) => { list.move(d > 0 ? 1 : -1); }, click: (button) => { if (button === 2) this.setup.cancel(); },
    });
    for (const { index, top: at } of list.visible()) {
      const focused = index === list.index;
      const text = this.#cut(shown[index] ?? '', width - 4);
      this.#write(p, column + 2, top + 1 + at, text, this.#pair(WIDGET.window, focused ? STATE.focus : STATE.normal));
      p.region({ id: `option:${index}`, rect: this.#cells(column + 1, top + 1 + at, width - 2), role: 'button', label: text, focused }, {
        press: (button) => { if (button === 0) list.select(index); },
        click: (button) => { if (button === 2) this.setup.cancel(); else if (button === 0 && list.index === index && this.#clicks.hit(`option:${index}`)) pick(); },
      });
    }
    if (list.total() > list.options.viewport) this.#scrollBar(p, 'popup-scroll', list, column + width - 1, top + 1, rows, WIDGET.window);
  }

  /** Box for questions, notes and the help: text, a rule, and the buttons in equal parts of the last row. */
  #message(p: Painter, title: string, lines: string[], left: boolean, buttons: DialogButton[], index: number, press: (index: number) => void, list?: ListModel): void {
    const widest = Math.max(0, ...lines.map((l) => this.#width(l)));
    const parts = Math.min(72, buttons.length * (Math.max(0, ...buttons.map((b) => this.#width(b.label))) + 1));
    const inner = Math.max(parts, Math.min(L.messageWidth, widest));
    const rows = Math.min(L.messageRows, lines.length);
    const width = inner + 6;
    const height = rows + 6;
    const column = (L.columns - width) >> 1;
    const top = this.#middle(height);
    const pair = this.#pair(WIDGET.message, STATE.normal);
    this.#window(p, title, column, top, width, height, WIDGET.message);
    lines.slice(list?.scroll ?? 0, (list?.scroll ?? 0) + rows).forEach((line, i) => {
      const text = this.#cut(line, inner);
      this.#write(p, column + 3 + (left ? 0 : (inner - this.#width(text)) >> 1), top + 2 + i, text, pair);
    });
    if (list) {
      p.region({ id: 'entries', rect: this.#cells(column + 1, top + 1, width - 2, rows + 1), role: 'region' }, {
        wheel: (d) => list.scrollBy(Math.sign(d) * 3), click: (button) => { if (button === 2) this.setup.cancel(); },
      });
      if (list.total() > rows) this.#scrollBar(p, 'popup-scroll', list, column + width - 2, top + 2, rows, WIDGET.message);
    }
    this.#write(p, column, top + height - 3, `\u251c${'\u2500'.repeat(width - 2)}\u2524`, pair);
    const cell = Math.floor((width - 8) / buttons.length);
    buttons.forEach((b, i) => {
      const cells = this.#width(b.label);
      const at = column + 3 + i * cell + Math.max(0, (cell - cells) >> 1);
      this.#write(p, at, top + height - 2, b.label, this.#pair(WIDGET.message, i === index ? STATE.focus : STATE.normal));
      p.region({ id: `button:${b.id}`, rect: this.#cells(at, top + height - 2, cells), role: 'button', label: b.label, focused: i === index, origin: DERIVED }, {
        click: (button) => { if (button === 0) press(i); else if (button === 2) this.setup.cancel(); },
      });
    });
  }

  /** Entry of a text or password: always five rows from row 10, the field behind the question. */
  #fieldWindow(p: Painter, title: string, text: string, caret: number, fieldWidth: number, note: string | null): void {
    const name = this.#cut(title, L.columns - fieldWidth - 6);
    const width = Math.max(this.#width(name) + 6 + fieldWidth, note ? this.#width(note) + 4 : 0);
    const start = (L.columns - width) >> 1;
    this.#window(p, title, start, 10, width, 5, WIDGET.field);
    this.#write(p, start + 2, 12, name, this.#pair(WIDGET.field, STATE.normal));
    const column = start + width - fieldWidth - 2;
    const field = this.#pair(WIDGET.field, STATE.focus);
    const from = Math.max(0, caret - fieldWidth + 1);
    p.rect(this.#cells(column, 12, fieldWidth), field.back);
    this.#write(p, column, 12, text.slice(from, from + fieldWidth), field);
    const cursor = this.#cells(column + caret - from, 12, 1);
    p.rect({ ...cursor, y: cursor.y + L.cellHeight - 3, height: 2 }, field.fore as Argb);
    p.region({ id: 'field', rect: this.#cells(column, 12, fieldWidth), role: 'button' });
    if (note) this.#write(p, start + 2, 13, note, this.#pair(WIDGET.field, STATE.normal));
  }
}
