import type { Origin, PageRow, Rect } from '@aptio/contracts';
import type { Painter, Picture } from '@aptio/renderer';
import { cutText } from '@aptio/renderer';
import type { DropDown, WindowActions } from '../gigabyte-windows/window.ts';
import { BoardWindow } from '../gigabyte-windows/window.ts';
import { choicesOf } from '../gigabyte-windows/model.ts';
import type { Kit } from './ez.ts';
import { degrees, levelColour } from './ez.ts';
import type { FanPlaces, Point } from './fans.ts';
import { isOn, nearest, numberOf, optionText, pointsOf, sensorOf, speedOf } from './fans.ts';

/** Pictures of the fan driver, of the board explorer's frame, and of the board itself. */
export const FAN_FILE = 'FCE4728C';
const EXPLORER_FILE = '7BAA2A21';
const BOARD_FILE = 'A746FD64';

export interface MonitorActions extends WindowActions { message(title: string, text: string): void }

/** 4: green window of the first Click BIOS 4. 5: tabs of fans above a graph, small header. 6: the same with radio buttons and two headings. */
type Style = 4 | 5 | 6;
/** Not in the tables of the image: measured in F12 screenshots of a Z87-G45 Gaming (4) and a MAG Z790 Tomahawk DDR4 (6). Style 5 fits the same places to its own window picture. */
const PLACES: Record<Style, Origin> = {
  4: { tag: 'inferred', rule: 'click4-monitor-places-from-pictures' },
  5: { tag: 'inferred', rule: 'click5-monitor-places-as-in-newer-boards' },
  6: { tag: 'inferred', rule: 'click5-monitor-places-from-pictures' },
};
const WHITE = 0xffffffff;
const GREY = 0xffa0a0a0;
const DARK = 0xff6e6e6e;
const GREEN = 0xffc1da46;
const BLUE = 0xff2f7fe0;
const HELP = 'ESC : Exit\n(F) key : All full speed.\n(D) key : All set default.\n(C) key : All set cancel.';

const promptOf = (row: PageRow | null): string => row?.prompt.trim() ?? '';

export function monitorStyle(picture: Kit['picture']): Style | null {
  const wide = (n: number): boolean => (picture(FAN_FILE, n)?.width ?? 0) >= 940;
  if (wide(7)) return 4;
  if (wide(40)) return 6;
  return wide(4) ? 5 : null;
}

const VOLTS: [string, string][] = [['CPU Core', 'vcore'], ['CPU SA', 'vccsa'], ['DRAM', 'dram'], ['System 12V', '12v'], ['System 5V', '5v'], ['System 3.3V', '3v3']];

abstract class MsiWindow extends BoardWindow {
  protected readonly kit: Kit;
  protected readonly do: MonitorActions;
  constructor(kit: Kit, actions: MonitorActions) { super(actions); this.kit = kit; this.do = actions; }

  protected pic(n: number, file: string = FAN_FILE): Picture | null { return this.kit.picture(file, n); }
  protected t(english: string): string { return (this.kit.texts.find(english) ?? english).trim(); }
  protected text(p: Painter, text: string, x: number, baseline: number, colour: number, align: 'left' | 'right' | 'centre' = 'left'): void { p.text(this.kit.font, degrees(this.kit.font, text), x, baseline, colour, { align }); }

  /** One of the states that stand below each other in a picture. */
  protected part(p: Painter, n: number, state: number, states: number, x: number, y: number, file: string = FAN_FILE): Rect {
    const pic = this.pic(n, file);
    const height = Math.floor((pic?.height ?? 0) / states);
    p.picture(pic, x, y, { src: { x: 0, y: height * state, width: pic?.width ?? 0, height } });
    return { x, y, width: pic?.width ?? 0, height };
  }

  /** Window picture; everything else on the screen is dimmed and out of reach. */
  protected frame(p: Painter, pic: Picture | null, x: number, y: number, title: string, origin: Origin): void {
    p.modal();
    p.rect({ x: 0, y: 0, width: 1024, height: 768 }, 0x80000000);
    p.region({ id: 'outside', role: 'region', rect: { x: 0, y: 0, width: 1024, height: 768 } }, { click: (b) => { if (b === 2) this.back(); } });
    p.picture(pic, x, y);
    p.region({ id: 'dialog', role: 'dialog', rect: { x, y, width: pic?.width ?? 0, height: pic?.height ?? 0 }, label: title, origin }, { click: (b) => { if (b === 2) this.back(); } });
  }

  protected paintDrop(p: Painter, d: DropDown): void {
    const { popup } = d;
    const rows = popup.list.visible();
    const width = Math.max(d.rect.width, ...popup.options.map((o) => this.kit.font.width(o.text) + 24));
    const height = rows.length * 22 + 6;
    const y = d.rect.y + d.rect.height + height > 760 ? d.rect.y - height : d.rect.y + d.rect.height;
    p.rect({ x: d.rect.x, y, width, height }, 0xff181818);
    p.frame({ x: d.rect.x, y, width, height }, DARK);
    for (const { index, top } of rows) {
      const rect = { x: d.rect.x + 3, y: y + 3 + top * 22, width: width - 6, height: 22 };
      if (this.entry(p, d, index, rect)) p.rect(rect, 0xff505050);
      this.text(p, popup.options[index]?.text ?? '', rect.x + 8, rect.y + 16, WHITE);
    }
  }
}

export class HardwareMonitor extends MsiWindow {
  readonly #style: Style;
  readonly #before = new Map<string, { row: PageRow; value: PageRow['value'] }>();
  #sensor = 0;
  #fan = 0;

  constructor(kit: Kit, actions: MonitorActions, style: Style) {
    super(kit, actions);
    this.#style = style;
    this.focus = 'hm:fan:0';
    for (const row of this.#rows()) this.#before.set(row.key, { row, value: row.value });
  }

  #rows(): PageRow[] {
    const { settings } = this.kit;
    return this.kit.fans.flatMap((f) => [f.smart, f.type, f.source, f.up, f.down, f.fixed, f.fixedVolts, ...f.levels.flatMap((l) => [l.t, l.duty, l.volts])])
      .flatMap((place) => settings.row(place) ?? []);
  }

  protected override own(key: string): boolean {
    switch (key.toLowerCase()) {
      case 'f': this.#full(); return true;
      case 'd': this.#defaults(); return true;
      case 'c': this.#cancel(); return true;
      default: return false;
    }
  }

  #full(): void {
    const { settings } = this.kit;
    for (const f of this.kit.fans) for (const [place, most] of [[f.fixed, 100], [f.fixedVolts, 1200], ...f.levels.flatMap((l) => [[l.duty, 100], [l.volts, 1200]] as const)] as const) {
      const row = settings.row(place);
      if (row) this.actions.set(row, nearest(row, most));
    }
  }

  #defaults(): void {
    for (const row of this.#rows()) {
      const value = row.question?.defaults.standard;
      if (value !== undefined && value !== null && value !== row.value) this.actions.set(row, value);
    }
  }
  #cancel(): void { for (const { row, value } of this.#before.values()) this.actions.set(row, value); }

  protected paint(p: Painter): void { if (this.#style === 4) this.#paint4(p); else this.#paint5(p); }

  #current(): FanPlaces | null { return this.kit.fans[Math.min(this.#fan, this.kit.fans.length - 1)] ?? null; }

  /** Names of the sensors: the choices of "Temperature source" on this board. */
  #sensors(): string[] {
    const row = this.kit.fans.map((f) => this.kit.settings.row(f.source)).find((r) => r?.options?.length);
    const names = (row?.options ?? []).map((o) => o.text.trim()).filter((n) => n !== '');
    return names.length ? [...names].sort((a, b) => Number(/^cpu/i.test(b)) - Number(/^cpu/i.test(a))) : ['CPU', 'System'];
  }

  #button(p: Painter, id: string, n: number, text: string, x: number, y: number, baseline: number, press: () => void, colour = WHITE): Rect {
    const pic = this.pic(n);
    const rect = { x, y, width: pic?.width ?? 0, height: (pic?.height ?? 0) >> 2 };
    const focused = this.control(p, { id, rect, label: text || id, press, origin: PLACES[this.#style] });
    this.part(p, n, p.hovered(id) || focused ? 1 : 0, 4, x, y);
    if (text !== '') this.text(p, text, x + (rect.width >> 1), y + baseline, colour, 'centre');
    return rect;
  }

  // ----- Click BIOS 5

  #paint5(p: Painter): void {
    const { kit } = this;
    const { settings, fans } = kit;
    const hw = kit.hardware();
    const six = this.#style === 6;
    const page = six ? ((this.pic(50)?.width ?? 0) >= 940 ? this.pic(50) : this.pic(40)) : this.pic(4);
    const left = (1024 - (page?.width ?? 0)) >> 1;
    const top = six ? 768 - (page?.height ?? 0) : 36;
    const down = six ? top - 20 : 16;
    const origin = PLACES[this.#style];
    this.frame(p, page, left, top, this.t('Hardware Monitor'), origin);
    const tabs = six ? 41 + down : 80;
    this.#button(p, 'hm:about', 15, 'About', 770, tabs, 15, () => this.do.message('About', this.t('Hardware Monitor')));
    this.#button(p, 'hm:help', 16, 'Help', 851, tabs, 15, () => this.do.message('Help', HELP));
    this.#button(p, 'hm:close', 17, 'X', 932, tabs, 15, () => this.back());
    if (six) { p.picture(this.pic(41), left + 11, 70 + down); p.picture(this.pic(42), 467, 70 + down); }

    this.#sensors().slice(0, 8).forEach((name, i) => {
      const id = `hm:sensor:${i}`;
      const chosen = this.#sensor === i;
      if (six) {
        const rect = { x: 65 + 97 * (i % 4), y: 119 + down + 30 * (i >> 2), width: 92, height: 25 };
        this.control(p, { id, rect, label: name, press: () => { this.#sensor = i; }, origin });
        this.part(p, 39, chosen ? 2 : p.hovered(id) ? 1 : 0, 4, rect.x, rect.y);
        this.text(p, cutText(name, kit.font, 88), rect.x + 45, rect.y + 15, chosen ? WHITE : GREY, 'centre');
      } else {
        const rect = { x: 92, y: 306 + 41 * i, width: 110, height: 37 };
        if (i > 4) return;
        this.control(p, { id, rect, label: name, press: () => { this.#sensor = i; }, origin });
        this.part(p, 18, (chosen ? 0 : 1) + (p.hovered(id) ? 2 : 0), 4, rect.x, rect.y);
        this.text(p, cutText(name, kit.font, 58), rect.x + 78, rect.y + 23, WHITE, 'centre');
      }
    });
    const across = six ? 6 : 7;
    fans.slice(0, across * 2).forEach((f, i) => {
      const id = `hm:fan:${i}`;
      const chosen = this.#fan === i;
      const [n, w, h] = six ? [37, 74, 37] : [5, 96, 63];
      const small = !six && this.pic(5)?.width === 84;
      const rect = six ? { x: 492 + 79 * (i % 6), y: 119 + down + 42 * Math.floor(i / 6), width: w, height: h }
        : { x: 274 + (small ? 88 : 98) * (i % 7), y: 118 + 65 * Math.floor(i / 7), width: small ? 84 : w, height: h };
      this.control(p, { id, rect, label: f.name, press: () => { this.#fan = i; }, origin });
      this.part(p, n, chosen ? 2 : p.hovered(id) ? 1 : 0, 4, rect.x, rect.y);
      const { rpm } = speedOf(f, settings, hw);
      const middle = rect.x + (rect.width >> 1);
      this.text(p, cutText(f.name, kit.font, rect.width - 2), middle, rect.y + (six ? 12 : 15), WHITE, 'centre');
      this.text(p, `${rpm}RPM`, middle, rect.y + (six ? 30 : 58), chosen ? WHITE : GREY, 'centre');
      p.mask({ x: rect.x, y: rect.y + (six ? 17 : 44), width: rect.width, height: 17 });
    });

    const fan = this.#current();
    if (fan) { this.#left(p, fan, six, origin); this.#graph(p, fan, origin); }
    ([['hm:full', 6, 'All Full Speed(F)', () => this.#full()], ['hm:default', 7, 'All Set Default(D)', () => this.#defaults()], ['hm:cancel', 8, 'All Set Cancel(C)', () => this.#cancel()]] as const)
      .forEach(([id, n, text, press], i) => this.#button(p, id, n, this.#main(text), 531 + 147 * i, 558, 14, press));

    const y = six ? 0 : 5;
    this.#sensors().slice(0, 9).forEach((name, i) => {
      const x = 107 + 90 * i;
      const c = sensorOf(name, hw);
      this.text(p, cutText(name, kit.font, 86), x, 605 + y, GREY, 'centre');
      this.text(p, `${c}℃`, x, 619 + y, WHITE, 'centre');
      this.text(p, `${Math.round(c * 1.8 + 32)}℉`, x, 637 + y, WHITE, 'centre');
      p.mask({ x: x - 40, y: 607 + y, width: 80, height: 34 });
      p.rect({ x: x + 45, y: 589 + y, width: 1, height: 51 }, GREY);
      p.region({ id: `hm:reading:${i}`, role: 'text', rect: { x: x - 44, y: 590 + y, width: 88, height: 50 }, label: `${name} ${c}℃`, origin: { tag: 'simulated' } });
    });
    this.text(p, 'Voltage(V)', 57, 658 + y, BLUE);
    this.#volts().forEach(([name, value], i) => {
      const x = 57 + 114 * i;
      p.rect({ x, y: 703, width: 1, height: 17 }, GREY);
      p.rect({ x, y: 719, width: 114, height: 1 }, GREY);
      p.rect({ x: x + 1, y: 704, width: Math.min(110, Math.max(4, Math.round(value * 8))), height: 15 }, 0xff0000ff);
      this.text(p, value.toFixed(3), x + 56, 712, WHITE, 'centre');
      this.text(p, name, x + 2, 734, WHITE);
      p.mask({ x: x + 1, y: 698, width: 112, height: 21 });
      p.region({ id: `hm:volt:${i}`, role: 'text', rect: { x, y: 698, width: 112, height: 40 }, label: `${name} ${value.toFixed(3)}`, origin: { tag: 'simulated' } });
    });
  }

  /** Texts of the main setup, where the driver takes them from. */
  #main(english: string): string { return this.t(english); }

  #volts(): [string, number][] {
    const { voltages } = this.kit.hardware();
    return VOLTS.flatMap(([name, id]) => (voltages[id] === undefined ? [] : [[name, voltages[id]!] as [string, number]]));
  }

  #left(p: Painter, fan: FanPlaces, six: boolean, origin: Origin): void {
    const { settings } = this.kit;
    const type = settings.row(fan.type);
    if (six && type?.options) {
      let x = 76;
      for (const [i, o] of type.options.slice(0, 3).entries()) {
        const name = o.text.trim().replace(/ (?:mode|detect)$/i, '');
        const id = `hm:type:${i}`;
        const on = o.value === type.value;
        const width = 27 + this.kit.font.width(name);
        this.control(p, { id, rect: { x, y: 258, width, height: 22 }, label: name, role: 'value', rowKey: type.key, press: () => this.actions.set(type, o.value), origin });
        p.circle(x + 11, 269, 8.5, p.hovered(id) ? WHITE : GREEN);
        p.circle(x + 11, 269, 7, 0xff101010);
        if (on) p.circle(x + 11, 269, 4, GREEN);
        this.text(p, name, x + 26, 273, WHITE);
        x += width + 6;
      }
    }
    const lines: [string, PageRow | null][] = six
      ? [['Temperature Source', settings.row(fan.source)], [promptOf(settings.row(fan.up)), settings.row(fan.up)], [promptOf(settings.row(fan.down)), settings.row(fan.down)]]
      : [['', null], ['', null], ['', null], ['', null], ['Temperature Source', settings.row(fan.source)]];
    lines.forEach(([label, row], i) => {
      if (!row) return;
      const y = six ? 309 + 60 * i : 511;
      const x = six ? 72 : 63;
      const id = `hm:set:${i}`;
      const pic = this.pic(27);
      const rect = { x, y, width: pic?.width ?? 0, height: 26 };
      const { press, step } = this.edit(id, rect, row);
      const focused = this.control(p, { id, rect, label, role: 'value', rowKey: row.key, press, ...(step ? { step } : {}), origin: row.origin });
      this.part(p, 27, p.hovered(id) || focused ? 2 : 0, 4, x, y);
      this.text(p, six ? label : `: ${optionText(row)}`, x + (rect.width >> 1), y + 15, WHITE, 'centre');
      if (six) this.text(p, `: ${optionText(row)}`, x + 4, y + 41, WHITE);
    });
  }

  #graph(p: Painter, fan: FanPlaces, origin: Origin): void {
    const { settings } = this.kit;
    const smart = settings.row(fan.smart);
    const on = isOn(smart);
    if (smart) {
      const id = 'hm:smart';
      const label = this.t('Smart Fan Mode');
      const focused = this.control(p, { id, rect: { x: 286, y: 232, width: 26 + this.kit.font.width(label), height: 18 }, label, role: 'value', rowKey: smart.key, origin: smart.origin,
        press: () => { const other = smart.options?.find((o) => isOn({ ...smart, value: o.value }) !== on)?.value; if (other !== undefined) this.actions.set(smart, other); } });
      this.part(p, 19, (on ? 0 : 1) + (p.hovered(id) || focused ? 2 : 0), 4, 286, 232);
      this.text(p, label, 311, 244, WHITE);
    }
    for (let i = 0; i <= 10; i++) {
      const y = 263 + 24 * i;
      const c = 100 - 10 * i;
      p.rect({ x: 352, y, width: 392, height: 1 }, 0xff505050);
      this.text(p, `${c}/${String(Math.round(c * 1.8 + 32)).padStart(3)}`, 331, y + 4, DARK, 'right');
      this.text(p, String(15000 - 1500 * i), 781, y + 4, DARK, 'right');
    }
    const points = pointsOf(fan, settings);
    const now = speedOf(fan, settings, this.kit.hardware());
    const volts = /^dc/i.test(optionText(settings.row(fan.type))) && (on ? points.every((q) => q.volts !== null) : now.volts !== null);
    const part = (q: Pick<Point, 'duty' | 'volts'>): number => (volts ? (q.volts ?? 0) / 12 * 100 : q.duty);
    const place = (q: Point): { x: number; y: number } => ({ x: 367 + 3 * q.t, y: 487 - 2 * part(q) });
    const legend = (i: number, colour: number, t: number | null, value: string): void => {
      const y = 255 + 28 * i;
      p.rect({ x: 807, y, width: 4, height: 21 }, colour);
      if (t !== null) { this.text(p, `${t}℃`, 861, y + 15, WHITE, 'right'); this.text(p, `${Math.round(t * 1.8 + 32)}℉`, 905, y + 15, WHITE, 'right'); }
      this.text(p, value, 959, y + 15, WHITE, 'right');
    };
    if (on && points.length > 0) {
      points.forEach((q, i) => { if (i > 0) p.polyline([place(points[i - 1]!), place(q)], levelColour(i, points.length), 2); });
      points.forEach((q, i) => {
        const { x, y } = place(q);
        const colour = levelColour(i, points.length);
        const move = (t: number, value: number): void => this.#move(fan, i, t, value, volts);
        const id = `hm:point:${i}`;
        const label = `${q.t}℃ ${volts ? `${q.volts!.toFixed(2)}V` : `${q.duty}%`}`;
        const row = settings.row(fan.levels[i]?.duty);
        const focused = this.control(p, {
          id, rect: { x: x - 11, y: y - 12, width: 22, height: 24 }, label, role: 'value', press: () => {}, origin: row?.origin ?? origin, ...(row ? { rowKey: row.key } : {}),
          drag: (px, py) => move((px - 367) / 3, (487 - py) / 2), arrow: (dx, dy) => move(q.t + dx, part(q) + dy * (volts ? 1.0 : 1)),
        });
        if (focused || p.hovered(id)) p.circle(x, y, 12, WHITE);
        p.circle(x, y, 10, colour);
        legend(points.length - 1 - i, colour, q.t, volts ? `${q.volts!.toFixed(2)}V` : `${Math.round(q.duty)}%`);
      });
    } else {
      const y = 487 - 2 * part(now);
      const row = settings.row(volts ? fan.fixedVolts : fan.fixed);
      const set = (value: number): void => { if (row) this.actions.set(row, nearest(row, volts ? value * 12 : value)); };
      p.rect({ x: 352, y: Math.round(y), width: 392, height: 2 }, 0xffff8080);
      if (row) this.control(p, { id: 'hm:fixed', rect: { x: 540, y: y - 10, width: 20, height: 20 }, label: `${Math.round(part(now))}%`, role: 'value', rowKey: row.key, press: () => {}, origin: row.origin, drag: (_x, py) => set((487 - py) / 2), arrow: (_dx, dy) => set(part(now) + dy) });
      p.circle(550, y, 10, 0xffff8080);
      legend(0, 0xffff8080, null, volts ? `${now.volts!.toFixed(2)}V` : `${now.duty}%`);
    }
    // Speed of the chosen fan now.
    const high = Math.round(now.rpm / 15000 * 240);
    p.rect({ x: 740, y: 408, width: 4, height: 95 }, 0xff0c0c0c);
    p.rect({ x: 740, y: 503 - high, width: 4, height: 2 }, GREEN);
    p.mask({ x: 738, y: 400, width: 8, height: 104 });
    p.picture(this.pic(22), 276, 524);
    if (this.#style === 6) p.picture(this.pic(35), 316, 524);
    p.picture(this.pic(24), 726, 522);
  }

  /** Points stay in order, inside the limits the board gives them. */
  #move(fan: FanPlaces, i: number, t: number, value: number, volts: boolean): void {
    const { settings } = this.kit;
    const points = pointsOf(fan, settings);
    const read = (q: Point | undefined, other: number): number => (q ? (volts ? (q.volts ?? 0) / 12 * 100 : q.duty) : other);
    const place = fan.levels[i];
    const temperature = settings.row(place?.t);
    const speed = settings.row(volts ? place?.volts : place?.duty);
    const heat = Math.min(points[i + 1]?.t ?? 100, Math.max(points[i - 1]?.t ?? 0, t));
    const level = Math.min(read(points[i + 1], 100), Math.max(read(points[i - 1], 0), value));
    if (temperature) this.actions.set(temperature, nearest(temperature, heat));
    if (speed) this.actions.set(speed, nearest(speed, volts ? level * 12 : level));
  }

  // ----- Click BIOS 4

  #paint4(p: Painter): void {
    const { kit } = this;
    const { settings, fans } = kit;
    const hw = kit.hardware();
    const origin = PLACES[4];
    this.frame(p, this.pic(7), 43, 36, this.t('Hardware Monitor'), origin);
    this.#button(p, 'hm:about', 4, '', 770, 81, 0, () => this.do.message('About', this.t('Hardware Monitor')));
    this.#button(p, 'hm:help', 5, '', 851, 81, 0, () => this.do.message('Help', 'ESC : Exit'));
    this.#button(p, 'hm:close', 6, '', 932, 81, 0, () => this.back());
    const cyan = 0xff35e6d8;
    const amber = 0xffe0a020;
    const line = (id: string, n: number, i: number, y: number, name: string, value: number, unit: string, chosen: boolean, colour: number, press: () => void): void => {
      const rect = { x: 632, y, width: 320, height: 24 };
      this.control(p, { id, rect, label: `${name} ${value}`, press, origin });
      this.part(p, n, chosen ? 1 : p.hovered(id) ? 0 : 3, 4, rect.x, rect.y);
      p.rect({ x: 855, y: y + 6, width: 84, height: 19 }, 0xff121212);
      this.text(p, name, 745, y + 21, chosen ? colour : GREY);
      this.text(p, String(value), 895, y + 21, BLUE, 'right');
      this.text(p, `(${unit})`, 901, y + 21, GREY);
      p.mask({ x: 855, y: y + 6, width: 42, height: 19 });
      void i;
    };
    this.#sensors().slice(0, 3).forEach((name, i) => line(`hm:sensor:${i}`, 42, i, 136 + 27 * i, name, sensorOf(name, hw), '℃', this.#sensor === i, amber, () => { this.#sensor = i; }));
    fans.slice(0, 7).forEach((f, i) => line(`hm:speed:${i}`, 41, i, 227 + 27 * i, f.name, speedOf(f, settings, hw).rpm, 'RPM', this.#fan === i, cyan, () => { this.#fan = i; }));

    for (let i = 0; i <= 10; i++) for (let x = 122; x <= 528; x += 5) p.rect({ x, y: 201 + 15 * i, width: 1, height: 1 }, 0xff8a8a8a);
    for (let x = 122; x <= 528; x += 15) for (let y = 201; y <= 351; y += 5) p.rect({ x, y, width: 1, height: 1 }, 0xff606060);
    ['100', '50', '0'].forEach((s, i) => this.text(p, s, 112, 206 + 75 * i, amber, 'right'));
    ['7000', '3500', '0'].forEach((s, i) => this.text(p, s, 533, 206 + 75 * i, cyan));
    fans.slice(0, 5).forEach((f, i) => {
      const id = `hm:fan:${i}`;
      const rect = { x: 169 + 95 * i, y: 431, width: 90, height: 22 };
      this.control(p, { id, rect, label: f.name, press: () => { this.#fan = i; }, origin });
      this.part(p, 16, this.#fan === i ? 2 : p.hovered(id) ? 1 : 0, 4, rect.x, rect.y);
      this.text(p, f.name, rect.x + 53, rect.y + 15, WHITE, 'centre');
    });
    const fan = this.#current();
    if (fan) this.#controls4(p, fan, origin);
    this.#button(p, 'hm:default', 11, '', 850, 541, 0, () => this.#defaults());
    this.#button(p, 'hm:cancel', 10, '', 850, 568, 0, () => this.#cancel());

    this.text(p, 'Voltage(v)', 69, 615, BLUE);
    this.#volts().forEach(([name, value], i) => {
      const x = 69 + 127 * i;
      const wide = Math.min(118, Math.round(value * 9.75));
      p.rect({ x, y: 678, width: 127, height: 1 }, DARK);
      p.rect({ x, y: 672, width: 1, height: 7 }, DARK);
      p.rect({ x: x + 1, y: 674, width: wide, height: 4 }, 0xff122a50);
      p.rect({ x: x + wide, y: 678 - Math.round(4 + value * 2.6), width: 1, height: Math.round(4 + value * 2.6) }, BLUE);
      this.text(p, value.toFixed(3), x + 45, 671 - Math.max(0, Math.round((value - 2) * 3)), GREY, 'centre');
      this.text(p, name, x, 700, GREY);
      p.mask({ x, y: 625, width: 126, height: 53 });
    });
  }

  #controls4(p: Painter, fan: FanPlaces, origin: Origin): void {
    const { settings } = this.kit;
    const smart = settings.row(fan.smart);
    const on = isOn(smart);
    if (smart) {
      const id = 'hm:smart';
      this.control(p, { id, rect: { x: 92, y: 476, width: 210, height: 18 }, label: 'Target Temperature (℃)', role: 'value', rowKey: smart.key, origin: smart.origin,
        press: () => { const other = smart.options?.find((o) => isOn({ ...smart, value: o.value }) !== on)?.value; if (other !== undefined) this.actions.set(smart, other); } });
      this.part(p, 13, on ? 0 : 1, 2, 92, 476);
      this.text(p, 'Target Temperature (℃)', 112, 490, GREY);
    }
    p.picture(this.pic(19), 86, 496);
    const points = pointsOf(fan, settings);
    const now = speedOf(fan, settings, this.kit.hardware());
    const orange = 0xffff6a3c;
    const at = (q: Pick<Point, 't' | 'duty'>): { x: number; y: number } => ({ x: 122 + 3 * q.t, y: 351 - 1.2 * q.duty });
    if (on && points.length > 1) {
      const all = [{ t: 0, duty: points[0]!.duty }, ...points, { t: 135, duty: points.at(-1)!.duty }].map(at);
      p.polyline(all, orange);
      for (const q of points) { const m = at(q); p.rect({ x: m.x - 2, y: Math.round(m.y) - 2, width: 5, height: 5 }, 0xffff2020); }
      ([[0, 'Min', GREY, 15], [points.length - 1, 'Max', BLUE, 14]] as const).forEach(([i, name, colour, n], k) => {
        const q = points[i]!;
        this.text(p, name, at(q).x - (k ? 0 : 24), 219, colour);
        this.text(p, `${q.t}℃`, at(q).x - (k ? 0 : 24), 234, colour);
        this.text(p, `${q.duty}%`, 143, Math.round(at(q).y) - (k ? 4 : 5), colour);
        const row = settings.row(fan.levels[i]?.t);
        if (!row) return;
        const x = 104 + (q.t - 40) * 5.8;
        const id = `hm:target:${k}`;
        this.control(p, { id, rect: { x: x - 14, y: 497, width: 29, height: 29 }, label: `${name} ${q.t}℃`, role: 'value', rowKey: row.key, press: () => {}, origin: row.origin,
          drag: (px) => this.actions.set(row, nearest(row, 40 + (px - 104) / 5.8)), step: (d) => this.#next(row, d) });
        this.part(p, n, p.hovered(id) || this.focus === id ? 1 : 0, 3, Math.round(x) - 14, 497);
      });
    } else p.polyline([at({ t: 0, duty: now.duty }), at({ t: 135, duty: now.duty })], orange);
    this.text(p, `Fan Control, ${fan.name}`, 122, 335, orange);
    const bars: [string, PageRow | null, number][] = on ? [['Min Fan Speed (%)', settings.row(fan.levels[0]?.duty), GREY], ['Max Fan Speed (%)', settings.row(fan.levels.at(-1)?.duty), BLUE]] : [['Fan Speed (%)', settings.row(fan.fixed), 0xff35b8a8]];
    bars.forEach(([label, row, colour], k) => {
      if (!row) return;
      const y = 496 + 60 * k;
      this.text(p, label, 491, y - 14, GREY);
      const choices = choicesOf(row).slice(0, 9);
      const chosen = Math.max(0, choices.findIndex((c) => c.value === row.value));
      const id = `hm:level:${k}`;
      const pick = (px: number): void => { const c = choices[Math.max(0, Math.min(choices.length - 1, Math.round((px - 540) / 32.3)))]; if (c) this.actions.set(row, c.value); };
      this.control(p, { id, rect: { x: 516, y, width: 300, height: 28 }, label: `${label} ${numberOf(row) ?? ''}`, role: 'value', rowKey: row.key, press: () => {}, origin: row.origin, drag: pick, step: (d) => this.#next(row, d) });
      p.roundRect({ x: 516, y: y + 1, width: 32.3 * choices.length + 14, height: 13 }, 6, 0xff202020);
      p.roundRect({ x: 516, y: y + 1, width: 32.3 * chosen + 40, height: 13 }, 6, k === 0 && on ? 0xff6a6a6a : colour);
      choices.forEach((c, i) => this.text(p, String(parseFloat(c.text)), 540 + Math.round(32.3 * i), y + 12, i <= chosen ? WHITE : DARK, 'centre'));
      this.part(p, 12, p.hovered(id) || this.focus === id ? 1 : 0, 2, 524 + Math.round(32.3 * chosen), y + 15);
    });
    void origin;
  }

  #next(row: PageRow, by: 1 | -1): void {
    const list = choicesOf(row);
    const next = list[list.findIndex((o) => o.value === row.value) + by];
    if (next) this.actions.set(row, next.value);
  }
}

/** The board's own photo in a window. Where its parts are is not known, so they are not marked. */
export class BoardExplorer extends MsiWindow {
  static has(picture: Kit['picture']): boolean { return picture(BOARD_FILE, 1) !== null && (picture(EXPLORER_FILE, 1) !== null || monitorStyle(picture) !== null); }

  protected paint(p: Painter): void {
    const origin: Origin = { tag: 'inferred', rule: 'click5-explorer-places-from-pictures' };
    const page = this.pic(1, EXPLORER_FILE);
    this.frame(p, page, 43, 36, 'Board Explorer', origin);
    if (!page) {
      p.rect({ x: 43, y: 36, width: 940, height: 690 }, 0xff000000);
      p.rect({ x: 52, y: 107, width: 923, height: 610 }, 0xff161616);
      this.text(p, 'Board Explorer', 68, 90, WHITE);
    }
    const rect = { x: 932, y: 81, width: 28, height: 25 };
    const focused = this.control(p, { id: 'be:close', rect, label: 'X', press: () => this.back(), origin });
    this.part(p, page ? 4 : 17, focused || p.hovered('be:close') ? 1 : 0, 4, rect.x, rect.y, page ? EXPLORER_FILE : FAN_FILE);
    const board = this.pic(1, BOARD_FILE);
    const x = 222 + ((580 - (board?.width ?? 580)) >> 1);
    p.picture(board, x, 117);
    p.region({ id: 'be:board', role: 'picture', rect: { x, y: 117, width: board?.width ?? 0, height: board?.height ?? 0 }, label: 'Board', origin }, { click: (b) => { if (b === 2) this.back(); } });
  }
}
