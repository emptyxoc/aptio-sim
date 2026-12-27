import type { HardwareStore, PageRow, Rect, SetupSession } from '@aptio/contracts';
import type { Painter, Picture } from '@aptio/renderer';
import { cutText, wrapText } from '@aptio/renderer';
import type { FlashTexts } from './classic.ts';
import type { Face } from './drawn.ts';
import { DrawnWindow, middle } from './drawn.ts';
import { FlashRun } from './flash.ts';
import type { FanForms } from './model.ts';
import { CURVE_ORIGIN, FanCurves, WINDOW, choiceText, degrees, findText, readFanRows, readSpd, readTemperatures } from './model.ts';
import type { DropDown, WindowActions } from './window.ts';

/**
 * Smart Fan 6, SPD Info and Q-Flash of the 600 to 800 series. The places were measured on pictures of an
 * X870 AORUS ELITE WIFI7 and a Z890 AORUS ELITE X ICE; those that CoolGUIDxe of the X870 AORUS TACHYON ICE F10
 * gives as numbers are the same. Art and colours come from the opened file.
 */
export interface ModernLook {
  text: number;
  accent: number;
  /** Letters on the accent colour. */
  onAccent: number;
  faint: number;
  field: number;
  fieldText: number;
  cell: number;
  /** Two alternating rows of the fan list; the chosen one is a strip of pictures or the accent colour. */
  rows: readonly [number, number];
  rowX: number;
  panel: number;
  panelText: number;
  fan: Picture | null;
  thermometer: Picture | null;
  small: Picture | null;
  warning: Picture | null;
  point: Picture | null;
  rule: Picture | null;
  arrow: Picture | null;
  usb: { normal: readonly (Picture | null)[]; active: readonly (Picture | null)[] };
  chip: readonly [Picture | null, Picture | null];
  reboot: readonly [Picture | null, Picture | null];
  radio: readonly [Picture | null, Picture | null];
  check: readonly [Picture | null, Picture | null];
  bar(p: Painter, r: Rect, full: boolean): void;
  button(p: Painter, r: Rect, state: 'normal' | 'active'): void;
  chosen(p: Painter, r: Rect): void;
  /** Frame of a small window with its title. */
  dialog(p: Painter, r: Rect, title: string): void;
  buttonText: number;
}

export interface ModernKit {
  session: SetupSession;
  hardware: HardwareStore;
  size: { width: number; height: number };
  font(size: number): Face | null;
  look: ModernLook;
  /** Backdrop, logo, clock and the title in the middle of the header. */
  page(p: Painter, title: string): void;
}

const at = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const BACK = at(1734, 952, 146, 44);

/** A picture with corners of its own size and stretched sides. */
export function ninePicture(p: Painter, pic: Picture, r: Rect, inset: { x: number; y: number }): void {
  const w = pic.width;
  const h = pic.height;
  const x = Math.min(inset.x, r.width >> 1, w >> 1);
  const y = Math.min(inset.y, r.height >> 1, h >> 1);
  const columns = [[0, x, r.x, x], [x, w - 2 * x, r.x + x, r.width - 2 * x], [w - x, x, r.x + r.width - x, x]] as const;
  const rows = [[0, y, r.y, y], [y, h - 2 * y, r.y + y, r.height - 2 * y], [h - y, y, r.y + r.height - y, y]] as const;
  for (const [sx, sw, dx, dw] of columns) {
    for (const [sy, sh, dy, dh] of rows) {
      if (sw > 0 && sh > 0 && dw > 0 && dh > 0) p.picture(pic, dx, dy, { src: { x: sx, y: sy, width: sw, height: sh }, width: dw, height: dh, filter: 'linear' });
    }
  }
}

abstract class ModernWindow extends DrawnWindow {
  protected readonly k: ModernKit;
  constructor(kit: ModernKit, actions: WindowActions) { super(actions); this.k = kit; }
  protected face(size: number): Face | null { return this.k.font(size); }
  protected override get ink(): number { return this.k.look.text; }

  protected word(english: string): string {
    return findText(this.k.session, new RegExp(`^${english.replace(/[.*+?^$()[\]\\|{}]/g, '\\$&')}\\s*$`, 'i'))?.text.trim() ?? english;
  }

  protected button(p: Painter, id: string, label: string, r: Rect, press: () => void): void {
    const { look } = this.k;
    const focused = this.control(p, { id, rect: r, label, press });
    look.button(p, r, focused || p.hovered(id) ? 'active' : 'normal');
    const wide = (this.face(24)?.measure(label) ?? 0) > r.width - 8;
    p.clip(r, () => this.centre(p, label, r, look.buttonText, wide ? 20 : 24));
  }

  protected setting(p: Painter, id: string, r: Rect, row: PageRow, text = choiceText(row)): void {
    const { look } = this.k;
    const focused = this.control(p, { id, rect: r, label: text, role: 'value', rowKey: row.key, origin: row.origin, ...this.edit(id, r, row) });
    p.rect(r, focused ? look.accent : look.field);
    const colour = focused ? look.onAccent : look.fieldText;
    const f = this.face(24);
    if (f) this.write(p, cutText(text, f.font, r.width - 34), r.x + 6, r.y + middle(r.height, f.line), colour, 24);
    p.rect(at(r.x + r.width - 23, r.y + 3, 1, r.height - 6), colour);
    const x = r.x + r.width - 11;
    const y = r.y + (r.height >> 1);
    if (look.arrow) p.picture(look.arrow, x - (look.arrow.width >> 1), y - (look.arrow.height >> 1));
    else p.polygon([{ x: x - 6, y: y - 5 }, { x: x + 6, y: y - 5 }, { x, y: y + 6 }], colour);
  }

  protected paintDrop(p: Painter, d: DropDown): void {
    const { look, size } = this.k;
    const f = this.face(24);
    if (!f) return;
    const step = 25;
    const { list, options } = d.popup;
    const count = Math.min(list.options.viewport, options.length);
    const width = Math.max(d.rect.width + 4, ...options.map((o) => f.measure(o.text) + 14));
    const height = count * step;
    const below = d.rect.y + d.rect.height + height <= size.height;
    const box = at(d.rect.x + d.rect.width - width, below ? d.rect.y + d.rect.height : d.rect.y - height, width, height);
    p.rect(box, look.field);
    p.clip(box, () => {
      for (const { index, top } of list.visible()) {
        const r = at(box.x, box.y + top * step, box.width, step);
        const focused = this.entry(p, d, index, r);
        if (focused) p.rect(r, look.accent);
        this.write(p, options[index]?.text ?? '', r.x + 3, r.y + middle(step, f.line), focused ? look.onAccent : look.fieldText, 24);
      }
    });
    p.frame(box, look.faint);
  }
}

// ----- Smart Fan 6

const GRAPH = at(388, 208, 904, 630);

export class ModernFanWindow extends ModernWindow {
  readonly #forms: FanForms;
  readonly #curves: FanCurves;
  readonly #title: string;
  readonly #other: (name: string) => void;
  #fan = 0;
  #typed = '';

  constructor(kit: ModernKit, actions: WindowActions, forms: FanForms, curves: FanCurves, title: string, other: (name: string) => void) {
    super(kit, actions);
    this.#forms = forms;
    this.#curves = curves;
    this.#title = title;
    this.#other = other;
    this.focus = 'fan:0';
  }

  protected override own(key: string): boolean {
    if (key === 'F3' || key === 'F4') { this.#other(this.word(key === 'F3' ? 'Save Fan Profile (F3)' : 'Load Fan Profile (F4)')); return true; }
    const cell = /^cell:(duty|t):(\d)$/.exec(this.focus);
    if (!cell) return false;
    if (/^\d$/.test(key) && this.#typed.length < 3) { this.#typed += key; return true; }
    if (key === 'Backspace') { this.#typed = this.#typed.slice(0, -1); return true; }
    if (this.#typed === '') return false;
    const typed = Number(this.#typed);
    this.#typed = '';
    if (key === 'Escape') return true;
    this.#put(Number(cell[2]), cell[1] as 'duty' | 't', typed);
    return key === 'Enter';
  }

  #put(index: number, part: 'duty' | 't', value: number): void {
    const fan = this.#forms.fans[this.#fan]!.name;
    const point = this.#curves.get(fan, 'manual')[index];
    if (point) this.#curves.move(fan, index, { ...point, [part]: value });
  }

  protected paint(p: Painter): void {
    const { k } = this;
    const { look } = k;
    k.page(p, this.#title);
    p.region({ id: 'fan-window', role: 'dialog', rect: at(0, 0, k.size.width, k.size.height), label: this.#title, origin: WINDOW.fan }, { click: (b) => { if (b === 2) this.back(); } });
    for (const x of [361, 1321]) p.rect(at(x, 188, 2, 820), look.faint);
    const { fans } = this.#forms;
    const large = this.face(28);
    fans.forEach((fan, i) => {
      const r = at(65, 213 + i * 32, 270, 32);
      const pick = (): void => { this.#fan = i; this.#typed = ''; };
      this.control(p, { id: `fan:${i}`, rect: r, label: fan.name, press: pick, role: 'tab' });
      p.rect(r, look.rows[i % 2]!);
      const chosen = i === this.#fan;
      if (chosen) look.chosen(p, r);
      else if (this.focus === `fan:${i}`) p.frame(r, look.accent);
      if (large) this.write(p, fan.name, r.x + look.rowX, r.y + middle(32, large.line), chosen ? look.onAccent : look.text, 28);
    });
    const fan = fans[this.#fan] ?? fans[0]!;
    const rows = readFanRows(k.session, fan.form);
    this.#reading(p, rows.temperature, look.thermometer, 398, 448, 786, 'degrees');
    this.#reading(p, rows.speed, look.fan, 848, 904, 1222, 'own');
    const mode = FanCurves.mode(rows.settings[0]);
    this.#graph(p, fan.name, mode === 'manual', this.#curves.get(fan.name, mode));
    this.#table(p, this.#curves.get(fan.name, mode), mode === 'manual');
    const label = this.face(24)?.line ?? 24;
    rows.settings.slice(0, 6).forEach((row, i) => {
      this.write(p, row.prompt.trim(), 1345, 213 + i * 44 + middle(26, label), look.text, 24);
      this.setting(p, `set:${row.key}`, at(1764, 213 + i * 44, 140, 30), row);
    });
    if (rows.fail) {
      for (const y of [503, 573]) p.rect(at(1344, y, 560, 2), look.faint);
      if (look.warning) p.picture(look.warning, 1343, 526);
      this.write(p, rows.fail.prompt.trim(), 1393, 527 + middle(26, label), look.text, 24);
      const on = rows.fail.value === true || rows.fail.value === 1;
      const words = [this.word('Disabled'), this.word('Enabled')];
      const { fail } = rows;
      const box = at(1764, 527, 140, 30);
      const row = { ...fail, options: words.map((text, i) => ({ text, value: i === 1 })), value: on } as unknown as PageRow;
      this.setting(p, `set:${fail.key}`, box, row, words[on ? 1 : 0]);
    }
    this.#temperatures(p);
    const note = (english: string) => (): void => this.#other(this.word(english));
    this.button(p, 'fan-ez', this.word('EZ Tuning'), at(1126, 800, 160, 32), note('EZ Tuning'));
    this.button(p, 'fan-tune', this.word('TUNE ALL'), at(40, 952, 280, 44), note('TUNE ALL'));
    this.button(p, 'fan-load', this.word('Load Fan Profile (F4)'), at(1344, 952, 184, 44), note('Load Fan Profile (F4)'));
    this.button(p, 'fan-save', this.word('Save Fan Profile (F3)'), at(1536, 952, 184, 44), note('Save Fan Profile (F3)'));
    this.button(p, 'back', this.word('Back'), BACK, () => this.back());
  }

  #reading(p: Painter, row: PageRow | null, icon: Picture | null, iconX: number, labelX: number, right: number, kind: 'degrees' | 'own'): void {
    if (!row) return;
    const { look } = this.k;
    const text = kind === 'degrees' ? degrees(row) : row.valueText.trim();
    if (icon) p.picture(icon, iconX + middle(kind === 'degrees' ? 32 : 48, icon.width), 124 + middle(48, icon.height));
    const label = this.face(24);
    const value = this.face(48);
    if (!label || !value) return;
    this.write(p, row.prompt.trim(), labelX, 161 - (label.line >> 1), look.text, 24);
    const [, number = '-', unit = ''] = /^([\d.-]+)\s*(.*)$/.exec(text) ?? [];
    this.write(p, number, right - value.measure(number), 151 - (value.line >> 1), look.accent, 48);
    this.write(p, unit, right + 10, 161 - (label.line >> 1), look.accent, 24);
    const rect = at(labelX, 124, right + 60 - labelX, 48);
    p.region({ id: `reading:${row.key}`, role: 'value', rect, label: `${row.prompt.trim()}: ${text}`, rowKey: row.key, origin: row.valueOrigin });
    p.mask({ ...rect, x: right - 110, width: 170 });
  }

  #graph(p: Painter, fan: string, manual: boolean, points: { t: number; duty: number }[]): void {
    const { look } = this.k;
    const g = GRAPH;
    const place = (q: { t: number; duty: number }): { x: number; y: number } => ({ x: g.x + Math.round((q.t * g.width) / 100), y: g.y + g.height - Math.round((q.duty * g.height) / 100) });
    for (let n = 0; n <= 100; n += 10) {
      const { x, y } = place({ t: n, duty: n });
      p.rect(at(g.x, y, g.width, 1), 0xff7d7d7d);
      p.rect(at(x, g.y, 1, g.height), 0xff7d7d7d);
    }
    const line = this.face(18)?.line ?? 18;
    const note = 0xffa0a0a0;
    this.write(p, 'PWM 100%', g.x + 6, 224 - (line >> 1), note, 18);
    for (const n of [80, 60, 40, 20]) {
      const { x, y } = place({ t: n, duty: n });
      this.write(p, String(n), g.x + 6, y + 16 - (line >> 1), note, 18);
      this.centre(p, String(n), at(x - 30, 854 - (line >> 1), 60, line), note, 18);
    }
    this.write(p, '0%,0°C', g.x + 6, 854 - (line >> 1), note, 18);
    this.right(p, 'Temperature 100°C', g.x + g.width - 5, 854 - (line >> 1), note, 18);
    const places = points.map(place);
    const start = { x: g.x, y: g.y + g.height };
    p.polyline([start, { x: g.x, y: places[0]!.y }, places[0]!], look.text);
    p.polyline(places, manual ? look.accent : note);
    const radius = look.point ? look.point.width >> 1 : 7;
    const dot = (q: { x: number; y: number }, text: string, focused: boolean): void => {
      if (look.point) p.picture(look.point, q.x - radius, q.y - radius);
      else p.circle(q.x, q.y, radius, look.accent);
      if (focused) p.frame(at(q.x - radius - 3, q.y - radius - 3, 2 * radius + 7, 2 * radius + 7), look.text);
      this.centre(p, text, at(q.x - 20, q.y - 20, 41, 41), look.onAccent, look.point ? 20 : 12);
    };
    dot(start, '0', false);
    places.forEach((q, i) => {
      const id = `point:${i}`;
      const box = at(q.x - 12, q.y - 12, 24, 24);
      const label = `Point ${i + 1}: ${points[i]!.t} °C, ${points[i]!.duty} %`;
      let focused = false;
      if (manual) {
        focused = this.control(p, { id, rect: box, label, origin: CURVE_ORIGIN, press: () => {}, arrow: (dx, dy) => this.#curves.move(fan, i, { t: points[i]!.t + dx, duty: points[i]!.duty + dy }) });
        p.region({ id: `${id}:handle`, role: 'button', rect: box, label, origin: CURVE_ORIGIN }, {
          press: () => { this.focus = id; },
          drag: (x, y) => { this.#curves.move(fan, i, { t: ((x - g.x) * 100) / g.width, duty: ((g.y + g.height - y) * 100) / g.height }); this.actions.redraw(); },
          cursor: 'pointer',
        });
      } else p.region({ id, role: 'picture', rect: box, label, origin: CURVE_ORIGIN });
      dot(q, String(i + 1), focused);
    });
  }

  #table(p: Painter, points: { t: number; duty: number }[], manual: boolean): void {
    const { look } = this.k;
    const line = this.face(24)?.line ?? 24;
    this.write(p, this.word('Manual Control Settings'), 384, 893 - ((this.face(28)?.line ?? 28) >> 1), look.text, 28);
    p.rect(at(384, 906, 912, 1), look.text);
    this.write(p, 'PWM(%)', 384, 959 - (line >> 1), look.text, 24);
    this.write(p, 'Temp(°C)', 384, 993 - (line >> 1), look.text, 24);
    points.forEach((q, i) => {
      const x = 586 + i * 101;
      this.centre(p, String(i + 1), at(x, 925 - (line >> 1), 100, line), look.text, 24);
      (['duty', 't'] as const).forEach((part, n) => {
        const r = at(x, 946 + n * 34, 98, 28);
        const id = `cell:${part}:${i}`;
        const label = `Point ${i + 1}, ${part === 'duty' ? 'PWM(%)' : 'Temp(°C)'}: ${q[part]}`;
        const focused = manual && this.control(p, { id, rect: r, label, role: 'value', origin: CURVE_ORIGIN, press: () => { this.#typed = ''; }, step: (d) => this.#put(i, part, q[part] + d) });
        p.rect(r, focused ? look.accent : look.cell);
        p.frame(r, look.faint);
        const shown = focused && this.#typed !== '' ? this.#typed : String(q[part]);
        this.write(p, shown, x + 6, r.y + middle(28, line), focused ? look.onAccent : manual ? look.text : 0xff808080, 24);
        if (!manual) p.region({ id, role: 'value', rect: r, label, origin: CURVE_ORIGIN });
      });
    });
  }

  #temperatures(p: Painter): void {
    const { look, session } = this.k;
    const line = this.face(24)?.line ?? 24;
    readTemperatures(session, this.#forms).forEach((row, i) => {
      const x = 1352 + (i % 2) * 280;
      const y = 611 + (i >> 1) * 48;
      if (look.small) p.picture(look.small, x - 4, y - 1 - (look.small.height >> 1));
      this.write(p, row.prompt.trim(), x + 26, y - (line >> 1), look.text, 24);
      const text = degrees(row).replace(/\s*°C/, ' °C');
      this.right(p, text, x + 248, y - (line >> 1), look.text, 24);
      p.region({ id: `temperature:${row.key}`, role: 'value', rect: at(x, y - 16, 248, 32), label: `${row.prompt.trim()}: ${text}`, rowKey: row.key, origin: row.valueOrigin });
      p.mask(at(x + 160, y - 16, 90, 32));
    });
  }
}

// ----- SPD Info

export class ModernSpdWindow extends ModernWindow {
  readonly #title: string;
  readonly #under: (p: Painter) => void;
  #slot = 0;

  constructor(kit: ModernKit, actions: WindowActions, title: string, under: (p: Painter) => void) {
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
    const { look } = k;
    this.#under(p);
    p.modal();
    const table = readSpd(k.session, k.hardware.get(), this.#slot);
    const f = this.face(24);
    if (!table || !f) return;
    const widest = (texts: string[]): number => Math.max(0, ...texts.map((t) => f.measure(t)));
    const gap = 45;
    const tabs = f.measure(table.head) + gap + table.slots * 80;
    const left = Math.max(tabs, widest(table.left.map((r) => r.label)) + gap + widest(table.left.map((r) => r.value)));
    const column = Math.max(116, widest(table.right.flatMap((r) => r.values)) + 16);
    const right = widest(table.right.map((r) => r.label)) + 24 + 3 * column;
    const line = f.line + 7;
    const lines = Math.max(table.left.length, table.right.length);
    const width = left + gap + right;
    const height = 58 + lines * line + 66;
    const r = at(0, 0, width + 112, height + 130);
    r.x = middle(k.size.width, r.width);
    r.y = middle(k.size.height, r.height);
    p.region({ id: 'spd-window', role: 'dialog', rect: r, label: this.#title, origin: table.origin }, { click: (b) => { if (b === 2) this.back(); } });
    look.dialog(p, r, this.#title);
    const x = r.x + 56;
    const y = r.y + 88;
    this.write(p, table.head, x, y + 10, look.text, 24);
    for (let i = 0; i < table.slots; i++) {
      const tab = at(x + f.measure(table.head) + gap + i * 80, y + 3, 80, 40);
      const active = i === this.#slot;
      const text = String(i + 1);
      const mark = at(tab.x, tab.y, 40, 40);
      p.polygon([{ x: mark.x, y: mark.y }, { x: mark.x + 38, y: mark.y + 38 }, { x: mark.x, y: mark.y + 38 }], active ? look.accent : look.faint);
      const tx = tab.x + 60 - (f.measure(text) >> 1);
      this.write(p, text, tx, tab.y + middle(40, f.line), active ? look.accent : look.text, 24);
      if (active) p.rect(at(tx, tab.y + middle(40, f.line) + f.line, f.measure(text), 1), look.accent);
      p.region({ id: `slot:${i}`, role: 'tab', rect: tab, label: `${table.head} ${text}`, focused: active }, { click: (b) => { if (b === 0) this.#slot = i; else this.back(); this.actions.redraw(); }, cursor: 'pointer' });
    }
    table.left.forEach((row, i) => {
      const top = y + 58 + i * line;
      this.write(p, row.label, x, top, look.text, 24);
      this.right(p, row.value, x + left, top, look.text, 24);
      p.region({ id: `spd:${i}`, role: 'value', rect: at(x, top, left, line), label: `${row.label}: ${row.value}`, origin: WINDOW.flash });
    });
    table.right.forEach((row, i) => {
      const top = y + 58 + i * line;
      this.write(p, row.label, x + left + gap, top, look.text, 24);
      row.values.forEach((v, n) => this.right(p, v, x + width - (2 - n) * column, top, look.text, 24));
      p.region({ id: `spd-profile:${i}`, role: 'value', rect: at(x + left + gap, top, right, line), label: `${row.label}: ${row.values.join(', ')}`, origin: WINDOW.flash });
    });
    this.button(p, 'spd-ok', this.word('Ok'), at(x + middle(width, 187), y + height - 50, 187, 44), () => this.actions.close());
  }
}

// ----- Q-Flash

const MAIN = at(496, 190, 1128, 740);

export class ModernFlashWindow extends ModernWindow {
  readonly run = new FlashRun();
  readonly #title: string;
  readonly #about: FlashTexts;
  readonly #reboot: () => void;

  constructor(kit: ModernKit, actions: WindowActions, title: string, about: FlashTexts, reboot: () => void) {
    super(kit, actions);
    this.#title = title;
    this.#about = about;
    this.#reboot = reboot;
    this.focus = 'flash-update';
  }

  protected override back(): void {
    if (!this.run.back()) super.back();
    else this.focus = this.run.step === 0 ? 'flash-update' : '';
  }

  protected paint(p: Painter, timeMs: number): void {
    const { k, run } = this;
    const { look } = k;
    run.tick(timeMs);
    if (run.running) this.actions.redraw();
    k.page(p, this.#title);
    p.region({ id: 'flash-window', role: 'dialog', rect: at(0, 0, k.size.width, k.size.height), label: `${this.#title} (simulated: no file is written)`, origin: WINDOW.flash }, { click: (b) => { if (b === 2) this.back(); } });
    ['Task', 'File', 'Run', 'Done'].forEach((name, i) => {
      const r = at(457 + i * 306, 124, 280, 46);
      look.button(p, r, i === run.step ? 'active' : 'normal');
      const text = this.word(name);
      this.centre(p, text, r, look.buttonText, 24);
      p.region({ id: `flash-step:${i}`, role: 'tab', rect: r, label: text, focused: i === run.step });
    });
    this.#panels(p);
    if (run.step === 0) this.#task(p);
    else if (run.step === 1) this.#file(p);
    else if (run.step === 2) this.#progress(p);
    else this.#done(p);
    if (!run.running) this.button(p, 'back', this.word('Back'), BACK, () => this.back());
  }

  #panels(p: Painter): void {
    const { look } = this.k;
    for (const r of [at(64, 184, 300, 332), at(64, 520, 300, 464)]) {
      p.rect(r, look.panel);
      p.frame(r, 0xff8a8a8a, 2);
    }
    const f = this.face(24);
    if (!f) return;
    this.write(p, this.word('Current Flash'), 80, 221 - (f.line >> 1), 0xffffd800, 24);
    let y = 253 - (f.line >> 1);
    const { model, version, date, chip } = this.#about;
    for (const [label, value] of [['Model Name :', model], ['BIOS Version :', version], ['BIOS Date :', date], ['Flash Type/Size :', chip]] as const) {
      const text = `${this.word(label)} ${value}`;
      const lines = f.measure(text) <= 260 ? [text] : [this.word(label), ...wrapText(value, f.font, 268).map((l) => l.text)];
      const top = y;
      for (const l of lines) { this.write(p, l, 80, y, look.panelText, 24); y += 24; }
      p.region({ id: `flash-about:${label}`, role: 'text', rect: at(80, top, 268, y - top), label: text });
      y += 8;
    }
  }

  #rule(p: Painter, y: number): void {
    const { look } = this.k;
    if (look.rule) p.picture(look.rule, MAIN.x, y, { width: MAIN.width, height: 2, filter: 'linear' });
    else p.rect(at(MAIN.x, y, MAIN.width, 1), look.faint);
  }

  #task(p: Painter): void {
    const { k, run } = this;
    const { look } = k;
    const id = 'flash-update';
    const label = this.word('Update BIOS');
    const sample = look.usb.normal.filter((x): x is Picture => x !== null);
    const width = sample.reduce((n, x) => n + x.width, 0);
    const height = Math.max(0, ...sample.map((x) => x.height));
    const r = at(1060 - (width >> 1), 415 - (height >> 1), width, height);
    const on = this.control(p, { id, rect: r, label, press: () => { run.choose('update'); this.focus = 'flash-file'; } }) || p.hovered(id);
    let { x } = r;
    for (const pic of on ? look.usb.active : look.usb.normal) {
      if (!pic) continue;
      p.picture(pic, x, r.y + middle(height, pic.height));
      x += pic.width;
    }
    this.centre(p, label, at(1000, 353, 262, 32), on ? look.accent : look.text, 32);
    this.#rule(p, 566);
  }

  #file(p: Painter): void {
    const { run } = this;
    const { look } = this.k;
    const f = this.face(24);
    if (!f) return;
    const head = at(MAIN.x, 230, MAIN.width, 36);
    this.write(p, 'USB STICK (simulated)', head.x + 16, head.y + middle(36, f.line), look.text, 24);
    p.region({ id: 'flash-stick', role: 'text', rect: head, label: 'USB STICK (simulated)', origin: WINDOW.flash });
    this.#rule(p, 270);
    const r = at(MAIN.x, 280, MAIN.width, 36);
    const id = 'flash-file';
    const focused = this.control(p, { id, rect: r, label: this.#about.file, origin: WINDOW.flash, press: () => { run.take(); this.focus = 'flash-start'; } });
    if (focused) p.rect(r, look.accent);
    this.write(p, this.#about.file, r.x + 48, r.y + middle(36, f.line), focused ? look.onAccent : look.text, 24);
  }

  #progress(p: Painter): void {
    const { run } = this;
    const { look } = this.k;
    const [chip, full] = look.chip;
    if (!chip || !full) return;
    const x = 1060 - (full.width >> 1);
    const top = 300;
    p.picture(run.running ? chip : full, x, top);
    if (run.running) {
      const part = Math.trunc((full.height * run.progress) / 100);
      p.clip(at(x, top + full.height - part, full.width, part), () => p.picture(full, x, top));
    }
    const bar = at(810, top + full.height + 28, 500, 28);
    look.bar(p, bar, false);
    if (run.running && run.progress > 5) look.bar(p, { ...bar, width: Math.trunc((bar.width * run.progress) / 100) }, true);
    const words = { idle: 'Press to Start', reading: 'Reading file...', verifying: 'Verifying...', updating: 'Updating...', saving: 'Saving...', done: 'Done' };
    const text = this.word(words[run.phase]);
    const box = at(790, top - 10, 540, full.height + 120);
    const label = at(box.x, bar.y + 40, box.width, 32);
    if (run.phase === 'idle') {
      const id = 'flash-start';
      const on = this.control(p, { id, rect: box, label: text, press: () => run.start() }) || p.hovered(id);
      this.centre(p, text, label, on ? look.accent : look.text, 28);
      const [fast, intact, backup] = [this.word('Fast'), this.word('Intact'), this.word('Also Update Backup BIOS')];
      const f = this.face(24);
      if (!f) return;
      const y = label.y + 60;
      let at0 = 1060 - ((f.measure(fast) + f.measure(intact) + 130) >> 1);
      at0 += this.#choice(p, 'flash-fast', fast, look.radio[run.intact ? 0 : 1] ?? null, at0, y, () => { run.intact = false; });
      this.#choice(p, 'flash-intact', intact, look.radio[run.intact ? 1 : 0] ?? null, at0, y, () => { run.intact = true; });
      this.#choice(p, 'flash-backup', backup, look.check[run.backup ? 1 : 0] ?? null, 1060 - ((f.measure(backup) + 36) >> 1), y + 44, () => { run.backup = !run.backup; });
    } else {
      this.centre(p, `${text} ${run.progress}%`, label, look.accent, 28);
      p.region({ id: 'flash-progress', role: 'text', rect: box, label: `${text} ${run.progress}%`, origin: WINDOW.flash });
      p.mask(box);
    }
  }

  #choice(p: Painter, id: string, label: string, pic: Picture | null, x: number, y: number, press: () => void): number {
    const { look } = this.k;
    const f = this.face(24);
    if (!f) return 0;
    const r = at(x, y, f.measure(label) + 40, 32);
    const on = this.control(p, { id, rect: r, label, press }) || p.hovered(id);
    if (pic) p.picture(pic, x, y + middle(32, pic.height));
    this.write(p, label, x + 32, y + middle(32, f.line), on ? look.accent : look.text, 24);
    return r.width + 40;
  }

  #done(p: Painter): void {
    const { run } = this;
    const { look } = this.k;
    const [normal, active] = look.reboot;
    this.centre(p, this.word(run.job === 'update' ? 'BIOS Update is Completed' : 'Done'), at(MAIN.x, 230, MAIN.width, 40), look.text, 32);
    if (!normal) return;
    const label = this.word('Reboot');
    const r = at(1060 - (normal.width >> 1), 330, normal.width, normal.height);
    const on = this.control(p, { id: 'flash-reboot', rect: r, label, press: this.#reboot }) || p.hovered('flash-reboot');
    p.picture((on ? active : normal) ?? normal, r.x, r.y);
    this.centre(p, label, at(MAIN.x, r.y + r.height + 16, MAIN.width, 32), on ? look.accent : look.text, 28);
  }
}
