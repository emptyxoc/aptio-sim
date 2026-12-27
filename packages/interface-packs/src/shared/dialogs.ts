import type { Origin, Rect, Size } from '@aptio/contracts';
import type { DialogButton, ListModel, Painter, SetupController, SetupOverlay, TextFont } from '@aptio/renderer';
import { cutText, plainText, scrollThumb, wrapText } from '@aptio/renderer';

/** Colours and measures a pack lends to the plain windows. Sizes below are for 1920 pixels and follow `scale`. */
export interface DialogTheme {
  font: TextFont;
  /** From the top of a line to its baseline. */
  baseline: number;
  line: number;
  measure(text: string): number;
  back: number;
  text: number;
  frame: number;
  accent: number;
  grayed: number;
  selected: number;
  selectedText: number;
  editText: number;
  editFill: number;
  /** Height of one entry of a list. */
  item: number;
  scale: number;
  origin: Origin;
  /** The board's own window: room around the content, and its drawing with the title. */
  window?: { side: number; /** Room at the right, when it differs. */ right?: number; header: number; bottom: number; draw(p: Painter, r: Rect, title: string): void };
  /** Lists of a board that draws every entry as a button: least width, room below, and one entry. */
  entries?: { width: number; below: number; draw(p: Painter, r: Rect, text: string, focused: boolean, grayed: boolean): void };
  button?: (p: Painter, r: Rect, label: string, focused: boolean) => void;
  /** The bar behind the chosen entry of a list, instead of a plain one. */
  highlight?: (p: Painter, r: Rect) => void;
}

/**
 * Windows over the page for boards whose own windows have not been read from the image: a plain frame in the
 * board's own colours and font, marked `inferred`.
 */
export class Dialogs {
  readonly #t: DialogTheme;
  readonly #size: Size;

  constructor(theme: DialogTheme, size: Size) {
    this.#t = theme;
    this.#size = size;
  }

  #px(n: number): number { return Math.round(n * this.#t.scale); }

  draw(p: Painter, o: SetupOverlay, c: SetupController): void {
    p.modal();
    p.region({ id: 'outside', role: 'region', rect: { x: 0, y: 0, ...this.#size } }, { click: (button) => { if (button === 2) c.cancel(); } });
    switch (o.kind) {
      case 'number': break;
      case 'options':
        this.#list(p, o.row.prompt, o.popup.options.map((x) => x.text), o.popup.list, c, { grayed: (i) => o.popup.options[i]?.grayed === true });
        break;
      case 'ordered': this.#list(p, o.row.prompt, o.editor.items.map((x) => x.text), o.editor.list, c); break;
      case 'text': this.#field(p, o.row.prompt, o.input.shown(), o.input.caret, o.error ? `At least ${o.input.options.minLength ?? 0} characters.` : ''); break;
      case 'password': {
        const d = o.dialog;
        const note = d.error === 'mismatch' ? 'Passwords do not match' : d.error === 'too-short' ? `At least ${d.minLength} characters.` : '';
        this.#field(p, d.stage === 'new' ? 'Create New Password' : 'Confirm New Password', d.input.shown(), d.input.caret, note);
        break;
      }
      case 'clock': this.#clock(p, o, c); break;
      case 'message':
      case 'save': this.#question(p, o.dialog.title, o.dialog.text, o.dialog.buttons, o.dialog.index, (i) => { o.dialog.index = i; c.commit(); }); break;
      case 'help': {
        const lines = wrapText(plainText(o.panel.text), this.#t.font, this.#px(800)).map((l) => l.text);
        o.panel.setTotal(lines.length);
        this.#list(p, o.panel.title, lines, o.panel.list, c, { plain: true });
        break;
      }
      case 'search': {
        const { panel } = o;
        const box = this.#box(p, 'Search', this.#px(900), this.#t.item * (panel.list.options.viewport + 2));
        this.#input(p, { x: box.x, y: box.y, width: box.width, height: this.#t.item }, panel.input.shown(), panel.input.caret);
        this.#entries(p, panel.hits.map((h) => h.label), panel.list, { ...box, y: box.y + this.#t.item + 12 }, c, {});
        break;
      }
    }
  }

  #write(p: Painter, text: string, x: number, top: number, width: number, colour = this.#t.text): void {
    p.text(this.#t.font, cutText(plainText(text), this.#t.font, width), x, top + this.#t.baseline, colour);
  }

  /** A window in the middle of the screen. Returns the room inside. */
  #box(p: Painter, title: string, width: number, height: number): Rect {
    const own = this.#t.window;
    if (own) {
      const w = Math.max(width, this.#t.measure(plainText(title).trim())) + own.side + (own.right ?? own.side);
      const h = own.header + this.#t.line + height + own.bottom;
      const rect = { x: (this.#size.width - w) >> 1, y: (this.#size.height - h) >> 1, width: w, height: h };
      own.draw(p, rect, plainText(title).trim());
      p.region({ id: 'dialog', role: 'dialog', rect, label: plainText(title).trim(), origin: this.#t.origin });
      return { x: rect.x + own.side, y: rect.y + own.header + this.#t.line, width: w - own.side - (own.right ?? own.side), height };
    }
    const w = width + 2 * this.#px(24);
    const h = height + 2 * this.#px(24) + this.#t.item + 8;
    const rect = { x: (this.#size.width - w) >> 1, y: (this.#size.height - h) >> 1, width: w, height: h };
    p.rect(rect, this.#t.back);
    p.frame(rect, this.#t.frame);
    p.rect({ x: rect.x + this.#px(24), y: rect.y + this.#px(24) + this.#t.item - 3, width, height: 3 }, this.#t.accent);
    this.#write(p, title.trim(), rect.x + this.#px(24), rect.y + this.#px(24) - 2, width);
    p.region({ id: 'dialog', role: 'dialog', rect, label: plainText(title).trim(), origin: this.#t.origin });
    return { x: rect.x + this.#px(24), y: rect.y + this.#px(24) + this.#t.item + 8, width, height };
  }

  #list(p: Painter, title: string, texts: string[], list: ListModel, c: SetupController, o: Entries = {}): void {
    const f = this.#t;
    const wide = Math.max(this.#px(320), f.font.width(plainText(title).trim()), ...texts.map((t) => f.font.width(plainText(t)) + this.#px(40)));
    const rows = Math.min(list.options.viewport, Math.max(1, list.total()));
    const own = o.plain ? undefined : f.entries;
    const box = this.#box(p, title, Math.min(this.#px(1200), Math.max(own?.width ?? 0, wide)), rows * this.#t.item + (own?.below ?? 0));
    this.#entries(p, texts, list, box, c, o);
  }

  #entries(p: Painter, texts: string[], list: ListModel, box: Rect, c: SetupController, o: Entries): void {
    const view = list.options.viewport;
    p.region({ id: 'entries', role: 'region', rect: box }, { wheel: (d) => { list.scrollBy(Math.sign(d)); } });
    for (const { index, top } of list.visible()) {
      const r = { x: box.x, y: box.y + top * this.#t.item, width: box.width, height: this.#t.item };
      const focused = !o.plain && index === list.index;
      const own = o.plain ? undefined : this.#t.entries;
      if (own) own.draw(p, r, plainText(texts[index] ?? '').trim(), focused, o.grayed?.(index) === true);
      else if (focused && this.#t.highlight) this.#t.highlight(p, r);
      else if (focused) p.rect(r, this.#t.selected);
      if (!own) this.#write(p, texts[index] ?? '', r.x + this.#px(12), r.y + ((this.#t.item - this.#t.line) >> 1), r.width - this.#px(24), o.grayed?.(index) ? this.#t.grayed : focused ? this.#t.selectedText : this.#t.text);
      if (o.plain) continue;
      p.region({ id: `option:${index}`, role: 'value', rect: r, label: plainText(texts[index] ?? ''), focused }, {
        click: (button) => { if (button === 0) { list.select(index); if (list.index === index) c.commit(); } else c.cancel(); }, cursor: 'pointer',
      });
    }
    if (list.total() > view) {
      const thumb = scrollThumb({ start: box.y, length: view * this.#t.item }, list.total(), view, list.scroll, 20);
      p.rect({ x: box.x + box.width + 6, y: thumb.start, width: 6, height: thumb.length }, this.#t.frame);
    }
  }

  #question(p: Painter, title: string, text: string, buttons: DialogButton[], index: number, press: (i: number) => void): void {
    const f = this.#t;
    const lines = wrapText(plainText(text), f.font, this.#px(800)).map((l) => l.text);
    const widths = buttons.map((b) => Math.max(this.#px(140), f.measure(b.label) + this.#px(40)));
    const row = widths.reduce((n, w) => n + w + 16, -16);
    const width = Math.max(this.#px(480), row, ...lines.map((l) => f.font.width(l)));
    const box = this.#box(p, title, width, lines.length * f.line + this.#px(28) + this.#px(44));
    lines.forEach((l, i) => this.#write(p, l, box.x, box.y + 4 + i * f.line, width));
    let x = box.x + ((width - row) >> 1);
    buttons.forEach((b, i) => {
      const r = { x, y: box.y + box.height - this.#px(44), width: widths[i]!, height: this.#px(44) };
      if (f.button) f.button(p, r, plainText(b.label), i === index);
      else if (i === index) p.rect(r, this.#t.selected);
      if (!f.button) p.frame(r, i === index ? this.#t.accent : this.#t.frame, i === index ? 2 : 1);
      if (!f.button) this.#write(p, b.label, r.x + ((r.width - f.measure(b.label)) >> 1), r.y + ((r.height - f.line) >> 1), r.width, i === index ? this.#t.selectedText : this.#t.text);
      p.region({ id: `button:${b.id}`, role: 'button', rect: r, label: b.label, focused: i === index, origin: this.#t.origin }, { click: (button) => { if (button === 0) press(i); }, cursor: 'pointer' });
      x += widths[i]! + 16;
    });
  }

  #field(p: Painter, title: string, text: string, caret: number, note: string): void {
    const box = this.#box(p, title, this.#px(640), 2 * this.#t.item);
    this.#input(p, { x: box.x, y: box.y, width: box.width, height: this.#t.item }, text, caret);
    if (note) this.#write(p, note, box.x, box.y + this.#t.item + 5, box.width);
  }

  /** Date and time, a field for each part. */
  #clock(p: Painter, o: Extract<SetupOverlay, { kind: 'clock' }>, c: SetupController): void {
    const f = this.#t;
    const gap = this.#px(16);
    const cell = Math.max(this.#px(90), f.measure('0000') + 2 * gap);
    const label = Math.max(f.measure('Date'), f.measure('Time')) + 2 * gap;
    const box = this.#box(p, o.title, label + 3 * cell + 2 * gap, 3 * (f.item + gap));
    (['date', 'time'] as const).forEach((part, line) => {
      const y = box.y + line * (f.item + gap);
      this.#write(p, part === 'date' ? 'Date' : 'Time', box.x, y + ((f.item - f.line) >> 1), label);
      for (let i = 0; i < 3; i++) {
        const r = { x: box.x + label + i * (cell + gap), y, width: cell, height: f.item };
        const on = o.part === part && o[part].field === i;
        const text = o[part].fieldText(i);
        p.rect(r, on ? f.selected : f.editFill);
        p.frame(r, on ? f.accent : f.frame);
        this.#write(p, text, r.x + ((cell - f.measure(text)) >> 1), y + ((f.item - f.line) >> 1), cell, on ? f.selectedText : f.editText);
        if (i < 2) this.#write(p, part === 'date' ? '/' : ':', r.x + cell + ((gap - f.measure(part === 'date' ? '/' : ':')) >> 1), y + ((f.item - f.line) >> 1), gap);
        p.region({ id: `clock:${part}:${i}`, role: 'value', rect: r, label: text, focused: on, origin: f.origin }, {
          click: (b) => { if (b !== 0) return; o[o.part].nextField(); o.part = part; o[part].field = i; }, wheel: (d) => { o.part = part; o[part].field = i; o[part].step(d > 0 ? -1 : 1); }, cursor: 'pointer',
        });
      }
    });
    const buttons = [{ id: 'ok', label: c.texts.ok, run: (): void => c.commit() }, { id: 'cancel', label: c.texts.cancel, run: (): void => c.cancel() }];
    const wide = this.#px(140);
    buttons.forEach((b, i) => {
      const r = { x: box.x + ((box.width - 2 * wide - gap) >> 1) + i * (wide + gap), y: box.y + 2 * (f.item + gap), width: wide, height: f.item };
      if (f.button) f.button(p, r, b.label, false);
      else { p.frame(r, f.frame); this.#write(p, b.label, r.x + ((wide - f.measure(b.label)) >> 1), r.y + ((f.item - f.line) >> 1), wide); }
      p.region({ id: `button:${b.id}`, role: 'button', rect: r, label: b.label, origin: f.origin }, { click: (n) => { if (n === 0) b.run(); }, cursor: 'pointer' });
    });
  }

  #input(p: Painter, r: Rect, text: string, caret: number): void {
    const { font } = this.#t;
    const colour = this.#t.editText;
    p.rect(r, this.#t.editFill);
    p.clip(r, () => {
      const shift = Math.max(0, font.width(text.slice(0, caret)) - (r.width - 20));
      p.text(font, text, r.x + 8 - shift, r.y + ((r.height - this.#t.line) >> 1) + this.#t.baseline, colour);
      p.rect({ x: r.x + 8 - shift + font.width(text.slice(0, caret)), y: r.y + 5, width: 2, height: r.height - 10 }, colour);
    });
    p.region({ id: 'field', role: 'button', rect: r });
  }
}

interface Entries { plain?: boolean; grayed?: (index: number) => boolean }
