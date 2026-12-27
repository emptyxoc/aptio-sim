import type { HardwareStore, Origin, PageRow, Rect, SetupSession } from '@aptio/contracts';
import type { Painter, Picture } from '@aptio/renderer';
import { cutText, wrapText } from '@aptio/renderer';
import type { Frame, Strip } from '../gigabyte-old/layout.ts';
import type { Face } from './drawn.ts';
import { DrawnWindow, middle } from './drawn.ts';
import type { FlashJob } from './flash.ts';
import { FlashRun } from './flash.ts';
import type { FanForms } from './model.ts';
import { CURVE_ORIGIN, FanCurves, WINDOW, choiceText, degrees, findText, readFanRows, readSpd, readTemperatures } from './model.ts';
import type { DropDown, WindowActions } from './window.ts';


/**
 * Smart Fan 5, SPD Info and Q-Flash of the 300 to 500 series. Rectangles, picture numbers, colours and letter sizes
 * are those of CoolGUIDxe (Z390 AORUS XTREME F10, Z490 AORUS ELITE F25a; functions in docs/pack-gigabyte-old.md);
 * the insides of a control were compared with pictures of a Z490 AORUS MASTER.
 */
export interface ClassicKit {
  session: SetupSession;
  hardware: HardwareStore;
  size: { width: number; height: number };
  font(size: number): Face;
  picture(number: number): Picture | null;
  frame(p: Painter, f: Frame, r: Rect): void;
  strip(p: Painter, s: Strip, r: Rect): void;
  /** Normal and chosen button, when they are not strips of three. */
  buttons?: readonly [number, number];
  /** Backdrop, logo, clock, the title in the place of the first tab, and "esc Back". */
  page(p: Painter, title: string): void;
  /** x in 1/1024 of the width, y in 1/576 of the height, letters and rows in 1/768 of it. */
  x(v: number): number;
  y(v: number): number;
  l(v: number): number;
}

const WHITE = 0xffffffff;
const YELLOW = 0xffffd800;
const ORANGE = 0xffff6a00;
const LINE = 0xffa0a0a0;
const PANEL: Frame = [0x2907, 0x2a07, 0x2b07, 0x2c07, 0x2d07, 0x2e07, 0x2f07, 0x3007, 0x3107];
const BUTTON: Strip = [0x140e, 0x150e, 0x160e];
const BUTTON_ACTIVE: Strip = [0x170e, 0x180e, 0x190e];
export const inside = (r: Rect, n: number): Rect => ({ x: r.x + n, y: r.y + n, width: r.width - 2 * n, height: r.height - 2 * n });

/** Room a window of this design leaves around its content. */
export const dialogRoom = (k: Pick<ClassicKit, 'x' | 'y'>) => ({ left: k.x(42), right: k.x(74), top: k.y(74), bottom: k.y(42) });

/** The orange window with the cut corner. Returns the place of its close button. */
export function classicDialog(p: Painter, k: Pick<ClassicKit, 'x' | 'y' | 'l' | 'picture' | 'font'>, r: Rect, title: string): Rect {
  const w = k.x(90);
  const h = k.y(74);
  const right = r.x + r.width - w;
  const bottom = r.y + r.height - h;
  const put = (n: number, x: number, y: number, width: number, height: number): void => { p.picture(k.picture(n), x, y, { width, height, filter: 'linear' }); };
  p.rect({ x: r.x + w, y: r.y + h, width: r.width - 2 * w, height: r.height - 2 * h }, 0xf80a0300);
  const second = Math.min(k.x(91), right - r.x - w);
  put(0x030e, r.x + w + second, r.y, right - r.x - w - second, h);
  put(0x090e, r.x + w, bottom, right - r.x - w, h);
  put(0x050e, r.x, r.y + h, w, bottom - r.y - h);
  put(0x070e, right, r.y + h, w, bottom - r.y - h);
  put(0x010e, r.x, r.y, w, h);
  put(0x020e, r.x + w, r.y, second, h);
  put(0x040e, right, r.y, w, h);
  put(0x080e, r.x, bottom, w, h);
  put(0x060e, right, bottom, w, h);
  const f = k.font(k.l(18));
  p.text(f.font, title, r.x + w + middle(r.width - 2 * w - k.x(21), f.measure(title)), r.y + k.y(42) + f.baseline, YELLOW);
  return { x: r.x + r.width - k.x(98), y: r.y + k.y(37), width: k.x(21), height: k.y(21) };
}

abstract class ClassicWindow extends DrawnWindow {
  protected readonly k: ClassicKit;
  constructor(kit: ClassicKit, actions: WindowActions) { super(actions); this.k = kit; }

  protected face(size: number): Face { return this.k.font(this.k.l(size)); }

  protected button(p: Painter, id: string, label: string, r: Rect, press: () => void, origin?: Origin): void {
    const focused = this.control(p, { id, rect: r, label, press, ...(origin ? { origin } : {}) });
    const { buttons } = this.k;
    const on = focused || p.hovered(id);
    if (buttons) p.picture(this.k.picture(buttons[on ? 1 : 0]), r.x, r.y, { width: r.width, height: r.height, filter: 'linear' });
    else this.k.strip(p, on ? BUTTON_ACTIVE : BUTTON, r);
    this.centre(p, label, r);
  }

  protected combo(p: Painter, id: string, r: Rect, text: string, o: { row?: PageRow; press: () => void; step?: (d: 1 | -1) => void }): void {
    const focused = this.control(p, { id, rect: r, label: text, press: o.press, ...(o.step ? { step: o.step } : {}), ...(o.row ? { rowKey: o.row.key, origin: o.row.origin } : {}), role: 'value' });
    const f = this.k.font(this.k.l(18));
    // The lower edge of the picture is a shadow.
    const back = this.k.picture(focused ? 0x2201 : 0x2301);
    if (back) p.picture(back, r.x, r.y, { src: { x: 1, y: 0, width: Math.max(1, back.width - 2), height: Math.min(back.height, 19) }, width: r.width, height: r.height, filter: 'linear' });
    const side = this.k.l(24);
    p.text(f.font, cutText(text, f.font, r.width - side - 20), r.x + 8, r.y + middle(r.height, f.line) + f.baseline, focused ? 0xff404040 : WHITE);
    p.picture(this.k.picture(focused || p.hovered(id) ? 0x0e01 : 0x0d01), r.x + r.width - side - 7, r.y + middle(r.height, side), { width: side, height: side, filter: 'linear' });
  }

  protected setting(p: Painter, id: string, r: Rect, row: PageRow): void {
    this.combo(p, id, r, choiceText(row), { row, ...this.edit(id, r, row) } as Parameters<ClassicWindow['combo']>[4]);
  }

  protected paintDrop(p: Painter, d: DropDown): void {
    const f = this.k.font(this.k.l(18));
    const step = f.line + 6;
    const { list, options } = d.popup;
    const count = Math.min(list.options.viewport, options.length);
    const height = count * step + 4;
    const below = d.rect.y + d.rect.height + height <= this.k.size.height;
    const box = { x: d.rect.x, y: below ? d.rect.y + d.rect.height : d.rect.y - height, width: d.rect.width, height };
    p.rect(box, 0xff20242c);
    p.frame(box, 0xff606060);
    p.clip(box, () => {
      for (const { index, top } of list.visible()) {
        const r = { x: box.x + 2, y: box.y + 2 + top * step, width: box.width - 4, height: step };
        const focused = this.entry(p, d, index, r);
        if (focused) p.rect(r, ORANGE);
        p.text(f.font, options[index]?.text ?? '', r.x + 6, r.y + middle(step, f.line) + f.baseline, focused ? 0xff404040 : WHITE);
      }
    });
    if (options.length > count) p.rect({ x: box.x + box.width - 5, y: box.y + 2 + Math.trunc((list.scroll * (height - 4)) / options.length), width: 3, height: Math.trunc((count * (height - 4)) / options.length) }, 0xff9a9a9a);
  }

  protected area(x: number, y: number, width: number, height: number): Rect {
    const { k } = this;
    return { x: k.x(x), y: k.y(y), width: k.x(width), height: k.y(height) };
  }
}

// ----- Smart Fan 5

export class ClassicFanWindow extends ClassicWindow {
  readonly #forms: FanForms;
  readonly #curves: FanCurves;
  readonly #title: string;
  #fan = 0;
  #warning = 0;
  #targets: Set<number> | null = null;

  constructor(kit: ClassicKit, actions: WindowActions, forms: FanForms, curves: FanCurves, title: string) {
    super(kit, actions);
    this.#forms = forms;
    this.#curves = curves;
    this.#title = title;
    this.focus = 'fan';
  }

  protected override back(): void {
    if (this.#targets) this.#targets = null;
    else super.back();
  }

  protected paint(p: Painter): void {
    const { k } = this;
    k.page(p, this.#title);
    const left = this.area(38, 88, 512, 462);
    const graph = this.area(62, 136, 464, 270);
    for (const r of [left, graph, this.area(560, 88, 430, 300), this.area(560, 400, 430, 150)]) k.frame(p, PANEL, r);
    p.region({ id: 'fan-window', role: 'dialog', rect: { x: 0, y: 0, ...k.size }, label: this.#title, origin: WINDOW.fan });
    const { fans } = this.#forms;
    const fan = fans[this.#fan] ?? fans[0]!;
    const rows = readFanRows(k.session, fan.form);
    const x = graph.x + 8;
    const height = k.l(24);
    const end = graph.x + graph.width - k.x(22);
    const monitor = { x: end - k.x(134.5), y: left.y + k.y(14), width: k.x(134.5), height };
    this.write(p, 'Monitor', x, monitor.y);
    this.combo(p, 'fan', monitor, fan.name, {
      press: () => this.open('fan', monitor, fans.map((f, i) => ({ value: i, text: f.name })), this.#fan, (v) => { this.#fan = Number(v); }),
      step: (d) => { this.#fan = Math.min(fans.length - 1, Math.max(0, this.#fan + d)); },
    });
    this.#graph(p, graph, fan.name, rows.settings[0]);
    const width = Math.trunc((graph.width) / 4);
    rows.settings.slice(0, 8).forEach((row, i) => {
      const y = graph.y + graph.height + 8 + i * (height + 5);
      this.write(p, row.prompt.trim(), x, y);
      this.setting(p, `set:${row.key}`, { x: end - width, y, width, height }, row);
    });
    this.#readings(p, rows);
    this.#temperatures(p);
    if (this.#targets) this.#apply(p, this.#targets);
  }

  #graph(p: Painter, r: Rect, fan: string, speed: PageRow | undefined): void {
    const { k } = this;
    const x0 = r.x + Math.max(k.x(36.5), k.font(k.l(18)).measure('100%') + 20);
    const x1 = r.x + r.width - k.x(36.5);
    const y0 = r.y + k.y(36.5);
    const y1 = r.y + r.height - k.y(36);
    const mode = FanCurves.mode(speed);
    const points = this.#curves.get(fan, mode);
    const at = (q: { t: number; duty: number }): { x: number; y: number } => ({ x: x0 + Math.trunc((q.t * (x1 - x0)) / 100), y: y1 - Math.trunc((q.duty * (y1 - y0)) / 100) });
    const line = k.font(k.l(18)).line;
    p.clip(inside(r, 6), () => {
      for (let n = 0; n <= 100; n += 10) {
        const { x, y } = at({ t: n, duty: n });
        p.line(x0, y, x1, y, 0xff7d7d7d);
        p.line(x, y0, x, y1, 0xff7d7d7d);
      }
      this.right(p, 'PWM', x0 - 12, y0 - 26 - (line >> 1));
      this.right(p, '100%', x0 - 12, y0 - (line >> 1));
      this.right(p, '0%', x0 - 12, y1 - (line >> 1));
      const below = (text: string, x: number, y: number): void => this.centre(p, text, { x: x - 100, y, width: 200, height: line });
      below('0°C', x0, y1 + 12);
      below('100°C', x1, y1 + 12);
      below('Temperature', (x0 + x1) >> 1, y1 + 38);
      const manual = mode === 'manual';
      const places = points.map(at);
      const first = places[0]!;
      p.polyline([{ x: x0, y: y1 }, { x: x0, y: first.y }, first], manual ? WHITE : LINE);
      p.polyline(places, manual ? ORANGE : LINE);
      this.centre(p, '0', { x: x0 - 20, y: y1 - (line >> 1), width: 40, height: line });
      places.forEach((q, i) => {
        const id = `point:${i + 1}`;
        const box = { x: q.x - 11, y: q.y - 11, width: 22, height: 22 };
        let focused = false;
        if (manual) {
          focused = this.control(p, {
            id, rect: box, label: `Point ${i + 1}: ${points[i]!.t} °C, ${points[i]!.duty} %`, origin: CURVE_ORIGIN, press: () => {},
            arrow: (dx, dy) => this.#curves.move(fan, i, { t: points[i]!.t + dx, duty: points[i]!.duty + dy }),
          });
          p.region({ id: `${id}:handle`, role: 'button', rect: box, label: `Point ${i + 1}`, origin: CURVE_ORIGIN }, {
            press: () => { this.focus = id; },
            drag: (x, y) => { this.#curves.move(fan, i, { t: ((x - x0) * 100) / (x1 - x0), duty: ((y1 - y) * 100) / (y1 - y0) }); this.actions.redraw(); },
            cursor: 'pointer',
          });
        } else p.region({ id, role: 'picture', rect: box, label: `Point ${i + 1}: ${points[i]!.t} °C, ${points[i]!.duty} %`, origin: CURVE_ORIGIN });
        p.picture(k.picture(!manual ? 0x3403 : focused ? 0x3203 : 0x3303), box.x, box.y);
        this.centre(p, String(i + 1), { x: q.x - 20, y: q.y - (line >> 1), width: 40, height: line });
      });
    });
    const button = { x: r.x + r.width - 32 - k.x(100), y: r.y + 24, width: k.x(100), height: k.l(26) };
    this.button(p, 'apply', 'Apply to ...', button, () => { this.#targets = new Set(); this.focus = 'target:0'; });
  }

  /** The fans that shall get the same settings, over the button. */
  #apply(p: Painter, chosen: Set<number>): void {
    const { k } = this;
    p.modal();
    const { fans } = this.#forms;
    const f = k.font(k.l(18));
    const step = k.l(24);
    const width = Math.max(k.x(128), ...fans.map((x) => f.measure(x.name) + 70));
    const button = this.area(62, 136, 464, 270);
    const box = { x: button.x + button.width - 32 - width, y: button.y + 24 + k.l(26), width, height: 8 + (fans.length - 1) * step + step + 24 };
    p.rect(box, 0xff20242c);
    p.frame(box, 0xff606060);
    p.region({ id: 'apply-window', role: 'dialog', rect: box, label: 'Apply to ...', origin: WINDOW.fan });
    let y = box.y + 8;
    fans.forEach((fan, i) => {
      if (i === this.#fan) return;
      const r = { x: box.x + 6, y, width: box.width - 12, height: step };
      const flip = (): void => { if (chosen.has(i)) chosen.delete(i); else chosen.add(i); };
      if (this.control(p, { id: `target:${i}`, rect: r, label: fan.name, press: flip })) p.rect(r, 0xff404854);
      p.picture(k.picture(chosen.has(i) ? 0x3e03 : 0x3c03), r.x + 6, r.y + middle(step, 16));
      this.write(p, fan.name, r.x + 34, r.y + middle(step, f.line));
      y += step;
    });
    const third = Math.trunc(width / 3);
    const labels = ['Ok', 'Cancel'].map((t) => findText(k.session, new RegExp(`^${t}$`))?.text ?? t);
    this.button(p, 'apply-ok', labels[0]!, { x: box.x + Math.trunc(third / 3), y: y + 8, width: third, height: step }, () => {
      const from = fans[this.#fan]!;
      this.#curves.copy(from.name, [...chosen].map((i) => fans[i]!.name));
      const source = readFanRows(k.session, from.form).settings;
      for (const i of chosen) readFanRows(k.session, fans[i]!.form).settings.forEach((row, n) => { if (source[n] && row.options?.length === source[n].options?.length) this.actions.set(row, source[n].value); });
      this.#targets = null;
      this.focus = 'apply';
    });
    this.button(p, 'apply-cancel', labels[1]!, { x: box.x + width - Math.trunc(third / 3) - third, y: y + 8, width: third, height: step }, () => { this.#targets = null; this.focus = 'apply'; });
  }

  #readings(p: Painter, rows: ReturnType<typeof readFanRows>): void {
    const { k } = this;
    const [first, second, third] = [106, 198, 290].map((y) => this.area(578, y, 390, 78)) as [Rect, Rect, Rect];
    [first, second, third].forEach((r, i) => {
      p.frame(r, LINE);
      const pic = k.picture([0x0d0a, 0x0b0a, 0x0a0a][i]!);
      if (pic) p.picture(pic, r.x + middle(k.x(80), pic.width), r.y + middle(r.height, pic.height));
    });
    const x = k.x(658) + 8;
    const width = k.x(310) - 16;
    [rows.temperature, rows.speed].forEach((row, i) => {
      if (!row) return;
      const r = { x, y: first.y + i * (first.height >> 1), width, height: first.height >> 1 };
      const pic = k.picture(i === 0 ? 0x330a : 0x1f0a);
      if (pic) p.picture(pic, r.x + 8, r.y + middle(r.height, pic.height));
      this.write(p, row.prompt.trim(), r.x + (pic?.width ?? 0) + 16, r.y + middle(r.height, k.l(18)));
      this.right(p, i === 0 ? degrees(row) : row.valueText.trim(), r.x + r.width - 24, r.y + middle(r.height, k.l(28)), 0xff88e8dd, 28);
      p.region({ id: `reading:${row.key}`, role: 'value', rect: r, label: `${row.prompt.trim()}: ${row.valueText.trim()}`, rowKey: row.key, origin: row.valueOrigin });
      if (row.valueOrigin.tag === 'simulated') p.mask({ ...r, x: r.x + (r.width >> 1), width: r.width >> 1 });
      if (i === 1) p.picture(k.picture(0x1403), r.x + r.width - 22, r.y + 4);
    });
    const heading = (r: Rect, text: string): void => {
      const pic = k.picture(0x460a);
      if (pic) p.picture(pic, k.x(658) - Math.trunc(pic.width * 0.4), r.y - 4);
      this.write(p, text, x + 16, r.y);
    };
    const { warnings } = this.#forms;
    const list = warnings ? k.session.page(warnings.form).rows.filter((r) => r.visible && r.kind === 'oneOf') : rows.warning ? [rows.warning] : [];
    const row = list[Math.min(this.#warning, list.length - 1)];
    if (row) {
      heading(second, warnings?.title ?? row.prompt.trim());
      const height = k.l(26);
      const top = { x: x + 16, y: second.y + k.l(33), width: width - 16, height };
      this.combo(p, 'warning', top, row.prompt.trim(), {
        press: () => this.open('warning', top, list.map((r, i) => ({ value: i, text: r.prompt.trim() })), this.#warning, (v) => { this.#warning = Number(v); }),
        step: (d) => { this.#warning = Math.min(list.length - 1, Math.max(0, this.#warning + d)); },
      });
      this.setting(p, 'warning-value', { ...top, y: top.y + height + k.l(8) }, row);
    }
    const { fail } = rows;
    if (!fail) return;
    heading(third, fail.prompt.trim());
    const on = fail.value === true || fail.value === 1;
    const words = [findText(k.session, /^Disabled$/)?.text ?? 'Disabled', findText(k.session, /^Enabled$/)?.text ?? 'Enabled'];
    const f = k.font(k.l(18));
    const set = (value: boolean): void => { if (value !== on) this.actions.set(fail, value); };
    let at = x + 16;
    const y = third.y + k.l(34) - 12;
    const whole = { x: at, y, width: words.reduce((n, w) => n + f.measure(w) + 58, 0), height: 28 };
    const focused = this.control(p, { id: 'fail', rect: whole, label: `${fail.prompt.trim()}: ${words[on ? 1 : 0]}`, press: () => set(!on), step: (d) => set(d > 0), rowKey: fail.key, origin: fail.origin, role: 'value' });
    words.forEach((word, i) => {
      p.picture(k.picture((i === 1) === on ? 0x510a : 0x500a), at, y + 1, { width: 26, height: 26, filter: 'linear' });
      this.write(p, word, at + 43, y + middle(28, f.line));
      if (focused && (i === 1) === on) p.rect({ x: at + 43, y: y + 27, width: f.measure(word), height: 1 }, WHITE);
      p.region({ id: `fail:${i}`, role: 'button', rect: { x: at, y, width: f.measure(word) + 43, height: 28 }, label: word }, { click: (b) => { this.focus = 'fail'; if (b === 0) set(i === 1); else this.back(); this.actions.redraw(); }, cursor: 'pointer' });
      at += f.measure(word) + 58;
    });
  }

  #temperatures(p: Painter): void {
    const { k } = this;
    const r = this.area(560, 400, 430, 150);
    const rows = readTemperatures(k.session, this.#forms);
    const step = k.l(26);
    const lines = Math.ceil(rows.length / 2);
    const top = r.y + middle(r.height, lines * step);
    const half = Math.trunc((r.width - 32) / 2);
    rows.forEach((row, i) => {
      const cell = { x: r.x + 20 + (i % 2) * half, y: top + (i >> 1) * step, width: half - 12, height: step };
      const pic = k.picture(0x330a);
      if (pic) p.picture(pic, cell.x, cell.y + middle(step, 26), { width: 26, height: 26, filter: 'linear' });
      const y = cell.y + middle(step, k.l(18));
      this.write(p, row.prompt.trim(), cell.x + 34, y);
      this.right(p, degrees(row), cell.x + cell.width, y);
      p.region({ id: `temperature:${row.key}`, role: 'value', rect: cell, label: `${row.prompt.trim()}: ${row.valueText.trim()}`, rowKey: row.key, origin: row.valueOrigin });
      p.mask({ ...cell, x: cell.x + (cell.width >> 1), width: cell.width >> 1 });
    });
  }
}

// ----- SPD Info

export class ClassicSpdWindow extends ClassicWindow {
  readonly #title: string;
  readonly #under: (p: Painter) => void;
  #slot = 0;

  constructor(kit: ClassicKit, actions: WindowActions, title: string, under: (p: Painter) => void) {
    super(kit, actions);
    this.#title = title;
    this.#under = under;
    this.focus = 'slots';
  }

  protected override own(key: string): boolean {
    const count = this.k.hardware.get().memory.slots.length;
    if (key === 'ArrowLeft' || key === 'ArrowRight') { this.#slot = (this.#slot + (key === 'ArrowRight' ? 1 : -1) + count) % count; return true; }
    if (/^[1-9]$/.test(key) && Number(key) <= count) { this.#slot = Number(key) - 1; return true; }
    return false;
  }

  protected paint(p: Painter): void {
    const { k } = this;
    this.#under(p);
    p.modal();
    const table = readSpd(k.session, k.hardware.get(), this.#slot);
    if (!table) return;
    const f = k.font(k.l(18));
    const gap = k.x(24);
    const widest = (texts: string[]): number => Math.max(0, ...texts.map((t) => f.measure(t)));
    const tabs = f.measure(table.head) + gap + table.slots * 80;
    const left = Math.max(tabs - 9, widest(table.left.map((r) => r.label)) + gap + widest(table.left.map((r) => r.value)));
    const column = Math.max(116, widest(table.right.flatMap((r) => r.values)) + 16);
    const right = Math.max(479, widest(table.right.map((r) => r.label)) + 24 + 3 * column);
    const line = f.line + k.l(4);
    const lines = Math.max(table.left.length, table.right.length);
    const content = { width: left + gap + right, height: 53 + lines * line + 62 };
    const room = dialogRoom(k);
    const r = { x: 0, y: 0, width: content.width + room.left + room.right, height: content.height + room.top + room.bottom };
    r.x = middle(k.size.width, r.width);
    r.y = middle(k.size.height, r.height);
    p.region({ id: 'spd-window', role: 'dialog', rect: r, label: this.#title, origin: table.origin }, { click: (b) => { if (b === 2) this.back(); } });
    const close = classicDialog(p, k, r, this.#title);
    p.picture(k.picture(p.hovered('spd-close') ? 0x1f0e : 0x1e0e), close.x, close.y, { width: close.width, height: close.height, filter: 'linear' });
    p.region({ id: 'spd-close', role: 'button', rect: close, label: 'Close' }, { click: () => this.actions.close(), cursor: 'pointer' });
    const x = r.x + room.left;
    const y = r.y + room.top;
    this.write(p, table.head, x, y + 14);
    for (let i = 0; i < table.slots; i++) {
      const tab = { x: x + f.measure(table.head) + gap + i * 80, y: y + 9, width: 80, height: 40 };
      const active = i === this.#slot;
      p.picture(k.picture(active ? 0x3d04 : 0x3c04), tab.x, tab.y, { width: 40, height: 40, filter: 'linear' });
      const text = String(i + 1);
      const colour = active ? ORANGE : p.hovered(`slot:${i}`) ? YELLOW : WHITE;
      this.write(p, text, tab.x + 62 - (f.measure(text) >> 1), tab.y + middle(40, f.line), colour);
      if (active) p.rect({ x: tab.x + 62 - (f.measure(text) >> 1), y: tab.y + middle(40, f.line) + f.line, width: f.measure(text), height: 1 }, colour);
      p.region({ id: `slot:${i}`, role: 'tab', rect: tab, label: `${table.head} ${text}`, focused: active }, { click: (b) => { if (b === 0) this.#slot = i; else this.back(); this.actions.redraw(); }, cursor: 'pointer' });
    }
    table.left.forEach((row, i) => {
      const at = y + 53 + i * line;
      this.write(p, row.label, x, at);
      this.right(p, row.value, x + left, at);
      p.region({ id: `spd:${i}`, role: 'value', rect: { x, y: at, width: left, height: line }, label: `${row.label}: ${row.value}`, origin: WINDOW.flash });
    });
    table.right.forEach((row, i) => {
      const at = y + 53 + i * line;
      this.write(p, row.label, x + left + gap, at);
      row.values.forEach((v, n) => this.right(p, v, x + left + gap + right - (2 - n) * column, at));
      p.region({ id: `spd-profile:${i}`, role: 'value', rect: { x: x + left + gap, y: at, width: right, height: line }, label: `${row.label}: ${row.values.join(', ')}`, origin: WINDOW.flash });
    });
    const ok = { x: x + middle(content.width, k.x(100)), y: y + content.height - k.l(36), width: k.x(100), height: k.l(36) };
    this.button(p, 'spd-ok', findText(k.session, /^Ok$/)?.text ?? 'Ok', ok, () => this.actions.close());
  }
}

// ----- Q-Flash

export interface FlashTexts { file: string; model: string; version: string; date: string; chip: string }

export class ClassicFlashWindow extends ClassicWindow {
  readonly run = new FlashRun();
  readonly #title: string;
  readonly #about: FlashTexts;
  protected readonly reboot: () => void;

  constructor(kit: ClassicKit, actions: WindowActions, title: string, about: FlashTexts, reboot: () => void) {
    super(kit, actions);
    this.#title = title;
    this.#about = about;
    this.reboot = reboot;
    this.focus = 'flash-update';
  }

  protected get main(): Rect { return this.area(284, 140, 706, 410); }

  protected override back(): void {
    if (!this.run.back()) super.back();
    else if (this.run.step === 0) this.focus = `flash-${this.run.job}`;
    else this.focus = '';
  }

  protected text(english: string): string {
    return findText(this.k.session, new RegExp(`^${english.replace(/[.*+?^$()[\]\\|{}]/g, '\\$&')}\\s*$`, 'i'))?.text.trim() ?? english;
  }

  protected outline(p: Painter, r: Rect): void {
    [0xff181818, 0xff101010, 0xff080808].forEach((c, i) => p.frame(inside(r, i), c));
  }

  protected paint(p: Painter, timeMs: number): void {
    const { k, run } = this;
    run.tick(timeMs);
    if (run.running) this.actions.redraw();
    k.page(p, this.#title);
    p.region({ id: 'flash-window', role: 'dialog', rect: { x: 0, y: 0, ...k.size }, label: `${this.#title} (simulated: no file is written)`, origin: WINDOW.flash });
    this.#current(p);
    this.steps(p);
    const { main } = this;
    this.outline(p, main);
    const r = inside(main, 16);
    if (run.step === 0) this.tasks(p, r);
    else if (run.step === 1) this.#files(p, r);
    else if (run.step === 2) this.progress(p, r);
    else this.done(p, r);
    if (!run.running) this.arrows(p, main);
  }

  #current(p: Painter): void {
    const { k } = this;
    const r = this.area(38, 92, 232, 458);
    this.outline(p, r);
    let y = r.y + 24;
    this.write(p, this.text('Current Flash'), r.x + 16, y, YELLOW);
    y += k.l(18) + 26;
    const { model, version, date, chip } = this.#about;
    const f = k.font(k.l(18));
    for (const [label, value] of [['Model Name :', model], ['BIOS Version :', version], ['BIOS Date :', date], ['Flash Type/Size :', chip]] as const) {
      for (const text of [this.text(label), value]) {
        for (const l of wrapText(text, f.font, r.width - 32)) { this.write(p, l.text, r.x + 16, y); y += f.line; }
      }
      p.region({ id: `flash-about:${label}`, role: 'text', rect: { x: r.x + 16, y: y - 2 * f.line, width: r.width - 32, height: 2 * f.line }, label: `${label} ${value}` });
      y += 16;
    }
  }

  protected steps(p: Painter): void {
    const { k, run } = this;
    const r = inside(this.area(284, 92, 706, 36), 0);
    const inset = k.x(16);
    const width = Math.trunc((r.width - 2 * inset) / 4);
    const height = k.l(24);
    ['Task', 'File', 'Run', 'Done'].forEach((name, i) => {
      const cell = { x: r.x + inset + i * width, y: r.y + inset, width, height };
      const active = i === run.step;
      p.picture(k.picture(active ? 0x0d0c : 0x0e0c), cell.x, cell.y, { width, height, filter: 'linear' });
      const text = this.text(name);
      this.centre(p, text, cell, active ? YELLOW : WHITE);
      p.region({ id: `flash-step:${i}`, role: 'tab', rect: cell, label: text, focused: active });
    });
  }

  protected arrows(p: Painter, main: Rect): void {
    const { k, run } = this;
    const side = k.x(62 * 0.75);
    const y = main.y + middle(main.height, side);
    const put = (id: string, label: string, x: number, pictures: [number, number], press: () => void): void => {
      const rect = { x, y, width: side, height: side };
      const focused = this.control(p, { id, rect, label, press });
      p.picture(k.picture(pictures[focused || p.hovered(id) ? 1 : 0]), x, y, { width: side, height: side, filter: 'linear' });
    };
    if (run.step > 0) put('flash-back', 'Back', main.x + k.x(16), [0x1604, 0x1704], () => this.back());
    if (run.step === 1) put('flash-next', 'Next', main.x + main.width - side - k.x(16), [0x1904, 0x1a04], () => { run.take(); this.focus = 'flash-start'; });
  }

  protected tasks(p: Painter, r: Rect): void {
    const { k, run } = this;
    const usb = k.picture(0x040c);
    const chip = k.picture(0x020c);
    const arrow = k.picture(0x080c);
    if (!usb || !chip || !arrow) return;
    const inner = { width: usb.width + arrow.width + chip.width + 32, height: Math.max(usb.height, chip.height) };
    const width = Math.min(r.width, Math.trunc((inner.width * 4) / 3));
    const height = Math.min(Math.trunc(r.height / 2) - 20, inner.height + 2 * k.l(24));
    const gap = Math.trunc((r.height - 2 * height) / 3);
    (['update', 'save'] as FlashJob[]).forEach((job, i) => {
      const box = { x: r.x + middle(r.width, width), y: r.y + gap + i * (height + gap), width, height };
      const id = `flash-${job}`;
      const label = this.text(job === 'update' ? 'Update BIOS' : 'Save BIOS');
      const focused = this.control(p, { id, rect: box, label, press: () => { run.choose(job); this.focus = job === 'save' ? 'flash-next' : 'flash-file'; } });
      const on = focused || p.hovered(id);
      const pictures = [on ? 0x030c : 0x040c, job === 'update' ? (on ? 0x070c : 0x080c) : on ? 0x050c : 0x060c, on ? 0x010c : 0x020c].map((n) => k.picture(n));
      let x = box.x + middle(width, inner.width);
      for (const pic of pictures) {
        if (pic) { p.picture(pic, x, box.y + middle(inner.height, pic.height)); x += pic.width + 16; }
      }
      this.centre(p, label, { x: box.x, y: box.y + inner.height + 6, width, height: k.l(24) }, on ? YELLOW : WHITE);
    });
  }

  #files(p: Painter, r: Rect): void {
    const { run } = this;
    const { k } = this;
    const f = k.font(k.l(18));
    const step = k.l(26);
    const x = r.x + k.x(80);
    const width = r.width - 2 * k.x(80);
    let y = r.y + k.y(24);
    const line = (text: string, inset: number, id?: string, press?: () => void): void => {
      const box = { x, y, width, height: step };
      const focused = id !== undefined && press !== undefined && this.control(p, { id, rect: box, label: text, press, origin: WINDOW.flash });
      if (focused) k.strip(p, [0x2c04, 0x2d04, 0x2e04], box);
      this.write(p, text, x + inset, y + middle(step, f.line), focused ? YELLOW : WHITE);
      if (id === undefined) p.region({ id: `flash-line:${y}`, role: 'text', rect: box, label: text, origin: WINDOW.flash });
      y += step;
    };
    p.picture(k.picture(0x4609), x, y - 10);
    line('USB STICK (simulated)', 70);
    y += 16;
    line(this.#about.file, 70, 'flash-file', () => { run.take(); this.focus = 'flash-start'; });
  }

  protected progress(p: Painter, r: Rect): void {
    const { k, run } = this;
    const chip = k.picture(run.running ? 0x0c0c : 0x0b0c);
    const full = k.picture(0x0b0c);
    if (!chip || !full) return;
    const x = r.x + middle(r.width, full.width);
    const top = r.y + k.y(70);
    p.picture(chip, x, top);
    // The chip fills from below while the job runs.
    if (run.running) {
      const part = Math.trunc((full.height * run.progress) / 100);
      p.clip({ x, y: top + full.height - part, width: full.width, height: part }, () => p.picture(full, x, top));
    }
    const bar = { x: r.x + middle(r.width, k.x(266)), y: top + full.height + 24, width: k.x(266), height: 26 };
    k.strip(p, [0x170c, 0x180c, 0x190c], bar);
    if (run.running && run.progress > 5) k.strip(p, [0x140c, 0x150c, 0x160c], { ...bar, width: Math.trunc((bar.width * run.progress) / 100) });
    const words = { idle: 'Press to Start', reading: 'Reading file...', verifying: 'Verifying...', updating: 'Updating...', saving: 'Saving...', done: 'Done' };
    const text = this.text(words[run.phase]);
    const box = { x: r.x + middle(r.width, k.x(280)), y: top - 10, width: k.x(280), height: full.height + 24 + 26 + 50 };
    const label = { x: box.x, y: bar.y + bar.height + 6, width: box.width, height: k.l(24) };
    if (run.phase === 'idle') {
      const focused = this.control(p, { id: 'flash-start', rect: box, label: text, press: () => { run.start(); } });
      this.centre(p, text, label, focused || p.hovered('flash-start') ? YELLOW : ORANGE);
      if (run.job === 'update') this.#options(p, r, label.y + label.height + 24);
    } else {
      this.centre(p, `${text} ${run.progress}%`, label, YELLOW);
      p.region({ id: 'flash-progress', role: 'text', rect: box, label: `${text} ${run.progress}%`, origin: WINDOW.flash });
      p.mask(box);
    }
  }

  #options(p: Painter, r: Rect, y: number): void {
    const { k, run } = this;
    const f = k.font(k.l(18));
    const choice = (id: string, label: string, on: boolean, pictures: [number, number], x: number, at: number, press: () => void): number => {
      const box = { x, y: at, width: f.measure(label) + 40, height: k.l(24) };
      const focused = this.control(p, { id, rect: box, label, press });
      p.picture(k.picture(pictures[on ? 1 : 0]), x, at + middle(box.height, 22), { width: 22, height: 22, filter: 'linear' });
      this.write(p, label, x + 34, at + middle(box.height, f.line), focused || p.hovered(id) ? YELLOW : WHITE);
      return box.width + 40;
    };
    const [fast, intact, backup] = [this.text('Fast'), this.text('Intact'), this.text('Also Update Backup BIOS')];
    let x = r.x + middle(r.width, f.measure(fast) + f.measure(intact) + 120);
    x += choice('flash-fast', fast, !run.intact, [0x500a, 0x510a], x, y, () => { run.intact = false; });
    choice('flash-intact', intact, run.intact, [0x500a, 0x510a], x, y, () => { run.intact = true; });
    choice('flash-backup', backup, run.backup, [0x3c03, 0x3e03], r.x + middle(r.width, f.measure(backup) + 40), y + k.l(34), () => { run.backup = !run.backup; });
  }

  protected done(p: Painter, r: Rect): void {
    const { k, run } = this;
    const pic = k.picture(0x200c);
    if (!pic) return;
    const text = run.job === 'update' ? this.text('BIOS Update is Completed') : this.text('Done');
    this.centre(p, text, { x: r.x, y: r.y + k.y(60), width: r.width, height: k.l(24) }, YELLOW);
    const update = run.job === 'update';
    const box = { x: r.x + middle(r.width, pic.width), y: r.y + middle(r.height, pic.height), width: pic.width, height: pic.height };
    if (!update) return;
    const label = this.text('Reboot');
    const focused = this.control(p, { id: 'flash-reboot', rect: box, label, press: this.reboot });
    p.picture(k.picture(focused || p.hovered('flash-reboot') ? 0x1f0c : 0x200c), box.x, box.y);
    this.centre(p, label, { x: r.x, y: box.y + box.height + 8, width: r.width, height: k.l(24) }, focused ? YELLOW : WHITE);
  }
}
