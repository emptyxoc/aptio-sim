import type { Rect, Size } from '@aptio/contracts';
import type { Painter, SetupController, SetupOverlay } from '@aptio/renderer';
import type { PaintTools, Style, Widget } from './interpreter/index.ts';
import { P, arrange, paintAll, walk } from './interpreter/index.ts';
import { CLASS, MEASURED } from './profile.ts';
import type { Sheets } from './sheets.ts';

interface Entry { text: string; focused: boolean; pick?: () => void; rule?: string }

/** Windows over the page. The image has a tree for each; only texts, lists and focus are added. */
export class AsusDialogs {
  readonly #sheets: Sheets;
  readonly #tools: PaintTools;
  readonly #size: Size;

  constructor(sheets: Sheets, tools: PaintTools, size: Size) {
    this.#sheets = sheets;
    this.#tools = tools;
    this.#size = size;
  }

  draw(p: Painter, o: SetupOverlay, c: SetupController): void {
    const close = (): void => c.cancel();
    switch (o.kind) {
      case 'save': {
        const d = o.dialog;
        const root = this.#sheets.dialog('Save configuration and reset?') ?? this.#sheets.dialog(null);
        // How the board writes a change is code in the image and not proven, so the lines are marked as inferred.
        const entries = d.changes.map((x, i) => ({ text: `${x.prompt.trim()}  [${x.from}]->[${x.to}]`, rule: 'change-line-format', focused: i === d.list.index }));
        this.#window(p, root, [d.title, d.text], entries, d.index, (i) => { d.index = i; c.commit(); }, d.list.scroll);
        break;
      }
      case 'message': {
        const d = o.dialog;
        this.#window(p, this.#sheets.dialog(null), [d.title, d.text], [], d.index, (i) => { d.index = i; c.commit(); }, 0, d.buttons.length, d.buttons[0]?.id === 'ok');
        break;
      }
      case 'ordered': {
        const e = o.editor;
        const entries = e.items.map((x, i) => ({ text: x.text, focused: i === e.list.index, pick: () => { e.list.select(i); } }));
        this.#window(p, this.#sheets.dialog('Save configuration and reset?') ?? this.#sheets.dialog(null), [o.row.prompt.trim(), o.row.help], entries, 0, (i) => (i === 0 ? c.commit() : close()), e.list.scroll);
        break;
      }
      case 'password': {
        const d = o.dialog;
        const find = (t: string): string => this.#sheets.texts.find(t) ?? t;
        const text = `${find(d.stage === 'new' ? 'Create New Password' : 'Confirm New Password')}\n\n${d.input.shown()}_`;
        this.#window(p, this.#sheets.dialog(null), [o.row.prompt.trim(), text], [], 0, (i) => { if (i === 0) d.key({ key: 'Enter', shift: false, ctrl: false, alt: false }) === 'commit' && c.commit(); else close(); }, 0);
        break;
      }
      case 'help':
        this.#window(p, this.#sheets.dialog(null), [o.panel.title, o.panel.text], [], 0, close, 0, 1);
        break;
      default: break;
    }
  }

  #window(p: Painter, root: Widget | null, texts: string[], entries: Entry[], focus: number, press: (i: number) => void, scroll: number, buttons = 2, ok = false): void {
    p.modal();
    p.region({ id: 'dialog-behind', role: 'region', rect: { x: 0, y: 0, ...this.#size } }, {});
    if (!root) {
      this.#plain(p, texts, focus, press, buttons);
      return;
    }
    const all = [...walk([root])];
    const labels = all.filter((w) => w.kind === 'label');
    labels.forEach((w, i) => { w.text = texts[i] ?? ''; });
    const keys = all.filter((w) => w.kind === 'button').sort((a, b) => a.style.px(P.x) - b.style.px(P.x));
    // A window with one button uses the place of the right one.
    keys.forEach((w, at) => {
      const i = at - (keys.length - Math.min(buttons, keys.length));
      if (i < 0) { w.kind = 'unknown'; return; }
      // The stored window may say "Yes" (Z890); a text that asks for "ok" gets that button.
      if (buttons === 1 || (ok && i === 0)) w.text = this.#sheets.texts.find('Ok') ?? 'Ok';
      w.state = i === focus ? 'focus' : 'normal';
      w.region = { id: `dialog-button:${i}`, role: 'button', label: w.text ?? '', focused: i === focus };
      w.handlers = { click: () => press(i), cursor: 'pointer' };
    });
    for (const w of all) {
      if (w.widgetClass === CLASS.line) w.paint = (q, r) => q.rect({ x: r.x, y: r.y + MEASURED.separator.y, width: r.width, height: 1 }, w.style.num(P.colour) ?? 0xff777777);
      if (w.widgetClass === CLASS.list) w.paint = (q, r) => this.#list(q, r, w.style, entries, scroll);
    }
    root.region = { id: 'dialog', role: 'dialog', label: texts.join('\n') };
    paintAll(p, [arrange(root, 0, 0, this.#size.width, this.#tools.layout)], this.#tools);
  }

  #list(p: Painter, r: Rect, s: Style, entries: Entry[], scroll: number): void {
    const font = this.#tools.assets.font(s);
    if (!font) return;
    const size = this.#tools.layout.fontSize(s);
    const textX = s.px(P.contentX) + s.px(P.innerPad);
    const h = this.#tools.layout.lineStep(size) + MEASURED.popup.itemExtra;
    p.clip(r, () => {
      entries.forEach((e, i) => {
        const line = { x: r.x, y: r.y + (i - scroll) * h, width: r.width, height: h };
        if (line.y + h <= r.y || line.y >= r.y + r.height) return;
        const state = e.focused ? 'focus' : 'normal';
        if (e.focused) p.rect(line, s.state(P.entryBackground, state) ?? 0);
        p.text(font, e.text, line.x + textX, line.y + this.#tools.rules.ascent(size), s.state(P.entryColour, state) ?? 0xffffffff, { maxWidth: r.width - 20 });
        p.region({ id: `entry:${i}`, role: 'row', rect: line, label: e.text, focused: e.focused, ...(e.rule ? { origin: { tag: 'inferred' as const, rule: e.rule } } : {}) }, e.pick ? { click: e.pick } : null);
      });
    });
  }

  /** The image has no window that fits: a plain box, not an imitation. */
  #plain(p: Painter, texts: string[], focus: number, press: (i: number) => void, buttons: number): void {
    const box = { x: Math.round(this.#size.width / 2) - 260, y: Math.round(this.#size.height / 2) - 100, width: 520, height: 200 };
    p.rect(box, 0xff303030);
    p.frame(box, 0xff808080);
    p.region({ id: 'dialog', role: 'dialog', rect: box, label: texts.join('\n'), origin: { tag: 'inferred', rule: 'window-not-in-layout-data' } });
    const font = this.#tools.assets.fontAt(null, 14);
    if (font) p.textBlock(font, texts.join('\n'), { x: box.x + 20, y: box.y + 16, width: box.width - 40, height: 120 }, 0xffffffff);
    for (let i = 0; i < buttons; i++) {
      const r = { x: box.x + box.width - (buttons - i) * 140, y: box.y + 150, width: 130, height: 35 };
      p.frame(r, i === focus ? 0xffffffff : 0xff808080);
      const text = this.#sheets.texts.find(i === 0 ? 'Ok' : 'Cancel') ?? '';
      if (font) p.text(font, text, r.x + 65, r.y + 22, 0xffffffff, { align: 'centre' });
      p.region({ id: `dialog-button:${i}`, role: 'button', rect: r, label: text, focused: i === focus }, { click: () => press(i) });
    }
  }
}
