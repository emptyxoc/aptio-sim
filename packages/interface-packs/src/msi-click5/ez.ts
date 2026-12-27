import type { HardwareState, Origin, PageRow } from '@aptio/contracts';
import type { Painter, Picture, TextFont } from '@aptio/renderer';
import { cutText } from '@aptio/renderer';
import type { ProgramTexts } from '../asus/sheets.ts';
import { BoardWindow } from '../gigabyte-windows/window.ts';
import type { WindowActions } from '../gigabyte-windows/window.ts';
import type { FanPlaces, HiddenSettings, Point } from './fans.ts';
import { isOn, optionText, pointsOf, sensorOf, speedOf } from './fans.ts';

/** Picture files of EZ Mode; AMITSE names them together. */
export const EZ_FILE = { page: '40C1EEF6', menu: '5FEE9B38', digits: 'E0E30C98', switches: '10006A45', buttons: 'A859EC93' } as const;

/** Older fonts of these images have no single sign for degrees. */
export function degrees(font: TextFont, text: string): string {
  return text.replace(/[℃℉]/g, (c) => (font.has(c.codePointAt(0)!) ? c : (font.has(0xb0) ? '°' : '') + (c === '℃' ? 'C' : 'F')));
}

const bright = new WeakMap<Picture, boolean>();
/** White boards have white bars, so the text on them has to be dark. */
function isBright(pic: Picture | null): boolean {
  if (!pic) return false;
  let known = bright.get(pic);
  if (known === undefined) {
    const { image } = pic;
    const px = image.readPixels(0, 0, { ...image.getImageInfo(), colorSpace: image.getColorSpace() });
    let sum = 0;
    for (let i = 0; px && i + 3 < px.length; i += 4) sum += Math.min(Number(px[i]), Number(px[i + 1]), Number(px[i + 2])) * Number(px[i + 3]) / 255;
    bright.set(pic, known = px !== null && sum / (px.length / 4) > 150);
  }
  return known;
}

/** What the windows of this pack get from its view. */
export interface Kit {
  font: TextFont;
  accent: number;
  bar: number;
  texts: ProgramTexts;
  settings: HiddenSettings;
  fans: FanPlaces[];
  /** The board has no driver for any of these when it answers null. */
  picture(file: string, number: number): Picture | null;
  hardware(): HardwareState;
}

export interface EzActions extends WindowActions {
  /** M-Flash, Favorites and Hardware Monitor. */
  open(what: 'M-Flash' | 'Favorites' | 'Hardware Monitor'): void;
}

/** The order of the switches is not in the tables of the image: it follows a MAG Z790 Tomahawk WiFi DDR4. Only settings the board has are shown. */
const ORDER: Origin = { tag: 'inferred', rule: 'click5-ez-switch-order' };
/** Seen on that board: pages CPU and Fan Info. The others use the same places. */
const PLACES: Origin = { tag: 'inferred', rule: 'click5-ez-places-from-pictures' };
/** Label, setting, and the first of the five pictures of its icon. */
const SWITCHES: { label: string; setting: RegExp; icon: number; own?: boolean }[] = [
  { label: 'CPU Fan Fail Warning Control', setting: /^cpu fan fail warning(?: control)?$/i, icon: 27 },
  { label: 'fTPM 2.0', setting: /^(?:amd ftpm switch|security device support)$/i, icon: 92 },
  { label: 'ErP Ready', setting: /^erp ready$/i, icon: 77 },
  { label: 'VMD (RAID)', setting: /^enable vmd controller$/i, icon: 22 },
  { label: 'RAID', setting: /^sata mode(?: selection)?$/i, icon: 22, own: true },
  { label: 'HD Audio Controller', setting: /^(?:onboard )?(?:hd|high definition) audio(?: controller)?$/i, icon: 17 },
  { label: 'EZ LED Control', setting: /^ez led control$/i, icon: 82 },
  { label: 'Onboard LAN Controller', setting: /^onboard lan ?1? controller$/i, icon: 7 },
  { label: 'Onboard LED Control', setting: /^onboard led control$/i, icon: 72 },
  { label: 'M.2 Genie', setting: /^m\.2.*genie$/i, icon: 47 },
  { label: 'Windows 10 WHQL Support', setting: /^windows (?:8\.1\/)?10 whql support$/i, icon: 52 },
];
const MENU = ['CPU', 'Memory', 'Storage', 'Fan Info', 'Help'] as const;
const GREY = 0xffa0a0a0;
const WHITE = 0xffffffff;
const BLACK = 0xff000000;
const RED = 0xffff0000;
const LINE = 0xff5a5a5a;
/** Curve points from the coldest to the hottest; numbers in the fan driver (Z790-A at 57AF0h). */
export const LEVELS = [0xff0036b0, 0xff196bff, 0xff41a6fd, 0xff98d9ff] as const;
export const levelColour = (i: number, count: number): number => LEVELS[Math.round(i * 3 / Math.max(1, count - 1))] ?? LEVELS[3];

/** EZ Mode of Click BIOS 5: everything below the page header. */
export class EzMode extends BoardWindow {
  readonly #kit: Kit;
  readonly #do: EzActions;
  readonly #switches: { label: string; icon: number; row(): PageRow | null }[];
  readonly #fan = { left: 0, right: 0 };
  page = 0;

  constructor(kit: Kit, actions: EzActions) {
    super(actions);
    this.#kit = kit;
    this.#do = actions;
    this.focus = 'ez:menu:0';
    const used = new Set<string>();
    this.#switches = SWITCHES.flatMap((s) => {
      const place = kit.settings.find(s.setting, s.own);
      const id = place ? `${place.ref.formId}|${place.key}` : '';
      if (!place || used.has(String(s.icon)) || used.has(id) || !kit.picture(EZ_FILE.switches, s.icon)) return [];
      used.add(id).add(String(s.icon));
      return [{ label: s.label, icon: s.icon, row: () => kit.settings.row(place) }];
    }).slice(0, 6);
  }

  static has(kit: Pick<Kit, 'picture'>): boolean { return kit.picture(EZ_FILE.page, 1) !== null && kit.picture(EZ_FILE.menu, 40) !== null; }

  #t(english: string): string { return (this.#kit.texts.find(english) ?? english).trim(); }
  #text(p: Painter, text: string, x: number, baseline: number, colour: number, width = 1024): number {
    const { font } = this.#kit;
    const shown = cutText(degrees(font, text), font, width);
    p.text(font, shown, x, baseline, colour);
    return font.width(shown);
  }

  protected paint(p: Painter): void {
    const { picture } = this.#kit;
    p.picture(picture(EZ_FILE.page, 1), 0, 253);
    p.region({ id: 'ez', role: 'region', rect: { x: 0, y: 253, width: 1024, height: 515 }, label: 'EZ Mode', origin: PLACES }, { click: (b) => { if (b === 2) this.back(); } });
    MENU.forEach((name, i) => {
      const rect = { x: 13, y: 281 + 54 * i, width: 211, height: 54 };
      const id = `ez:menu:${i}`;
      const label = this.#t(name);
      this.control(p, { id, rect, label, role: 'tab', press: () => { this.page = i; }, origin: PLACES });
      const state = (this.page === i ? 2 : 0) + (p.hovered(id) ? 1 : 0);
      p.picture(picture(EZ_FILE.menu, 21 + i * 4 + state), rect.x, rect.y);
      p.picture(picture(EZ_FILE.menu, 1 + i * 4 + state), rect.x + 56, rect.y);
      this.#text(p, label, 69, rect.y + 29, isBright(picture(EZ_FILE.menu, 1 + i * 4 + state)) ? BLACK : WHITE, 148);
      if (i > 0) p.rect({ x: 13, y: rect.y - 1, width: 211, height: 1 }, 0xff3c3c3c);
    });
    p.rect({ x: 223, y: 281, width: 1, height: 270 }, 0xff3c3c3c);
    [this.#cpu, this.#memory, this.#storage, this.#fans, this.#help][this.page]!.call(this, p);

    (['M-Flash', 'Favorites', 'Hardware Monitor'] as const).forEach((name, i) => {
      const rect = { x: 30, y: 577 + 58 * i, width: 194, height: 42 };
      const id = `ez:button:${i}`;
      this.control(p, { id, rect, label: this.#t(name), press: () => this.#do.open(name), origin: PLACES });
      p.picture(picture(EZ_FILE.buttons, [1, 11, 6][i]! + (p.hovered(id) || this.focus === id ? 1 : 0)), rect.x, rect.y);
      this.#text(p, this.#t(name), 90, rect.y + 23, WHITE, 130);
    });
    this.#switches.forEach((s, i) => {
      const row = s.row();
      if (!row) return;
      const rect = { x: i % 2 === 0 ? 288 : 651, y: 577 + 58 * (i >> 1), width: 346, height: 42 };
      const id = `ez:switch:${i}`;
      const on = isOn(row);
      const label = this.#t(s.label);
      this.control(p, { id, rect, label, role: 'value', rowKey: row.key, origin: ORDER, press: () => this.#flip(row, on), step: (d) => { if (on !== d > 0) this.#flip(row, on); } });
      const over = p.hovered(id) || this.focus === id;
      const bar = picture(EZ_FILE.switches, row.grayed ? (on ? 6 : 5) : (on ? 3 : 1) + (over ? 1 : 0));
      p.picture(bar, rect.x + 53, rect.y);
      p.picture(picture(EZ_FILE.switches, s.icon + (row.grayed ? 4 : (on ? 2 : 0) + (over ? 1 : 0))), rect.x, rect.y, { src: { x: 0, y: 0, width: 53, height: 42 } });
      this.#text(p, label, rect.x + 61, rect.y + 23, row.grayed ? 0xff5a5a5a : isBright(bar) ? BLACK : WHITE, 225);
    });
  }

  #flip(row: PageRow, on: boolean): void {
    if (row.grayed) return;
    const next = row.kind === 'checkbox' ? !on : row.options?.find((o) => isOn({ ...row, value: o.value }) !== on)?.value;
    if (next !== undefined) this.actions.set(row, next);
  }

  // ----- pages

  /** Big digits, with the text above them. */
  #big(p: Painter, label: string, digits: string, unit: 12 | 13): void {
    const { picture } = this.#kit;
    this.#text(p, label, 277, 378, GREY);
    let x = 275;
    for (const ch of digits) {
      const pic = picture(EZ_FILE.digits, ch === '.' ? 11 : Number(ch) + 1);
      p.picture(pic, x, 406);
      x += pic?.width ?? 0;
    }
    p.picture(picture(EZ_FILE.digits, unit), x, 406);
    const rect = { x: 275, y: 406, width: x + 48 - 275, height: 40 };
    p.mask(rect);
    p.region({ id: 'ez:speed', role: 'text', rect, label: digits, origin: { tag: 'simulated' } });
  }

  #table(p: Painter, rows: [string, string][], first = 322): void {
    rows.slice(0, Math.floor((548 - first) / 20) + 1).forEach(([label, value], i) => {
      const y = first + 20 * i;
      this.#text(p, label, 545, y, GREY, 254);
      const width = this.#text(p, value, 804, y, WHITE, 205);
      if (value !== '') p.mask({ x: 804, y: y - 14, width, height: 19 });
      p.region({ id: `ez:line:${i}`, role: 'text', rect: { x: 545, y: y - 14, width: 460, height: 19 }, label: `${label} ${value}`.trim(), origin: { tag: 'simulated' } });
    });
  }

  /** Lines whose label this image has. */
  #known(lines: [string, string | null][]): [string, string][] {
    const { texts } = this.#kit;
    return lines.flatMap(([english, value]) => {
      const id = value === null ? undefined : texts.search(new RegExp(`^${english.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:?\\s*$`, 'i'))[0];
      return id === undefined ? [] : [[(texts.get(id) ?? english).trim(), value!]];
    });
  }

  #setting(name: RegExp, on: string, off: string): string | null {
    const row = this.#kit.settings.row(this.#kit.settings.find(name));
    return row ? (isOn(row) || /^auto$/i.test(optionText(row)) ? on : off) : null;
  }

  #cpu(p: Painter): void {
    const { cpu, voltages } = this.#kit.hardware();
    const intel = cpu.manufacturer === 'Intel';
    this.#big(p, this.#t('CPU Frequency:'), (cpu.currentRatio * cpu.bclkMHz / 1000).toFixed(2), 12);
    const small = cpu.efficiencyCores ?? 0;
    const yes = (threads: boolean): string => (threads ? 'YES' : 'NO');
    this.#table(p, this.#known([
      ['CPU Base Clock', `${cpu.bclkMHz.toFixed(2)}MHz`], ['CPU Ratio', String(cpu.currentRatio)],
      ['Core Number', small > 0 ? null : String(cpu.cores)],
      ['P-Core Number', small > 0 ? String(cpu.cores - small) : null], ['E-Core Number', small > 0 ? String(small) : null],
      ['CPU Core Voltage', `${(voltages['vcore'] ?? 0).toFixed(3)}V`],
      ['Intel Turbo Boost Technology', intel ? this.#setting(/^(?:intel(?:\(r\))? )?turbo (?:boost|mode)$/i, 'YES', 'NO') ?? 'YES' : null],
      ['Hyper-Threading Technology', intel ? yes(cpu.threads > cpu.cores) : null], ['SMT Mode', intel ? null : yes(cpu.threads > cpu.cores)],
      ['Intel Virtualization Technology', intel ? this.#setting(/^intel(?:\(r\))? virtualization tech(?:nology)?$/i, 'Enabled', 'Disabled') ?? 'Enabled' : null],
      ['SVM Mode', intel ? null : this.#setting(/^svm mode$/i, 'Enabled', 'Disabled')],
      ['Execute Disable Bit', 'Enabled'],
    ]));
  }

  #memory(p: Painter): void {
    const { memory, voltages } = this.#kit.hardware();
    const total = memory.slots.reduce((n, s) => n + (s.populated ? s.capacityMB : 0), 0);
    this.#big(p, this.#t('Current DRAM Frequency:'), String(Math.round(memory.speedMTs)), 13);
    const lines = this.#known([['Current DRAM Size', `${total}MB`], ['DRAM Voltage', `${(voltages['dram'] ?? 0).toFixed(3)}V`]]);
    const letters = this.#kit.settings.names().some((n) => /DIMM ?A1/i.test(n)) || this.#kit.texts.idOf('DIMMA1:') !== null;
    memory.slots.forEach((s, i) => {
      const name = letters && /^(?:DIMM)?_?[A-H]\d$/i.test(s.label) ? s.label.replace(/^(?:DIMM)?_?/i, 'DIMM') : `DIMM${i + 1}`;
      lines.push([`${name}:`, s.populated ? `${s.manufacturer} ${s.capacityMB}MB` : 'N/A']);
    });
    memory.profiles.filter((x) => x.kind !== 'JEDEC').slice(0, 2).forEach((x, i) => {
      const own = this.#known([[`${x.kind === 'EXPO' ? 'EXPO' : this.#kit.hardware().cpu.manufacturer === 'AMD' ? 'A-XMP' : 'XMP'} Profile ${i + 1}`, `${x.speedMTs}MHz ${x.voltage.toFixed(3)}V`]]);
      lines.push(...own);
    });
    this.#table(p, lines);
  }

  #storage(p: Painter): void {
    const { storage } = this.#kit.hardware();
    const { settings } = this.#kit;
    const vmdRow = settings.row(settings.find(/^enable vmd controller$/i));
    const raid = vmdRow && isOn(vmdRow) ? vmdRow : settings.row(settings.find(/^sata mode(?: selection)?$/i, true)) ?? vmdRow;
    const vmd = raid !== null && isOn(raid) && /vmd/i.test(raid.prompt);
    const mode = vmd && this.#kit.picture(EZ_FILE.menu, 70) ? 70 : isOn(raid) ? 47 : 46;
    this.#text(p, this.#t('Current Mode:'), 277, 378, GREY);
    p.picture(this.#kit.picture(EZ_FILE.menu, mode), 277, 406);
    p.region({ id: 'ez:mode', role: 'text', rect: { x: 277, y: 406, width: 185, height: 40 }, label: mode === 46 ? 'AHCI' : mode === 47 ? 'RAID' : 'VMD', ...(raid ? { rowKey: raid.key } : {}), origin: raid?.valueOrigin ?? { tag: 'simulated' } });
    const list = storage.filter((d) => d.kind !== 'usb');
    this.#text(p, this.#t('Device List'), 545, 322, WHITE);
    this.#table(p, list.map((d) => [`${d.port}:`, `${d.model} (${d.capacityGB}GB)`]), 342);
  }

  /** Keys and what they do stand in the image as pairs: "F3: " is followed by "Go to Favorites". */
  #help(p: Painter): void {
    const { texts } = this.#kit;
    const keys = texts.search(/^(?:↑↓→←|Enter|\+ ?\/ ?-|ESC|F\d+|'.', '.'|Ctrl\+F)\s*: ?$/i).sort((a, b) => a - b);
    const lines = [...new Map(keys.map((id) => [texts.english(id)!.replace(/\s/g, ''), id])).values()];
    lines.slice(0, 22).forEach((id, i) => {
      const x = i < 11 ? 277 : 625;
      const y = 316 + 21 * (i % 11);
      const does = texts.get(id + 1) ?? '';
      this.#text(p, texts.get(id)!.trim(), x, y, GREY, 78);
      this.#text(p, does.trim(), x + 82, y, WHITE, 262);
      p.region({ id: `ez:key:${i}`, role: 'text', rect: { x, y: y - 14, width: 340, height: 19 }, label: `${texts.get(id)!.trim()} ${does.trim()}`, origin: PLACES });
    });
  }

  #fans(p: Painter): void {
    const { fans } = this.#kit;
    const left = fans.filter((f) => f.kind !== 'system');
    const right = fans.filter((f) => f.kind === 'system');
    if (left.length) this.#graph(p, 'left', left, 275, left.some((f) => f.kind === 'pump') ? 'CPU/PUMP Fan' : 'CPU Fan', left[this.#fan.left]?.kind === 'pump' ? 'PUMP Fan Speed' : 'CPU Fan Speed');
    if (right.length) this.#graph(p, 'right', right, 643, 'System Fan', 'System Fan Speed');
  }

  #graph(p: Painter, side: 'left' | 'right', fans: FanPlaces[], x0: number, title: string, speedText: string): void {
    const { picture, settings } = this.#kit;
    const hw = this.#kit.hardware();
    this.#text(p, this.#t(title), x0, 317, GREY);
    let x = x0 + Math.max(102, this.#kit.font.width(this.#t(title)) + 20) + (side === 'left' ? 23 : 0);
    fans.slice(0, 8).forEach((f, i) => {
      const id = `ez:fan:${side}:${i}`;
      const rect = { x, y: 301, width: 27, height: 27 };
      this.control(p, { id, rect, label: f.name, press: () => { this.#fan[side] = i; }, origin: PLACES });
      const chosen = this.#fan[side] === i;
      p.picture(picture(EZ_FILE.menu, 41 + (chosen ? 2 : 0) + (p.hovered(id) ? 1 : 0)), x, 301);
      p.text(this.#kit.font, f.kind === 'pump' ? 'P' : String(f.nth + 1), x + 14, 317, chosen ? WHITE : GREY, { align: 'centre' });
      x += 28;
    });
    const gear = `ez:fan:${side}:gear`;
    this.control(p, { id: gear, rect: { x, y: 301, width: 27, height: 27 }, label: this.#t('Hardware Monitor'), press: () => this.#do.open('Hardware Monitor'), origin: PLACES });
    p.picture(picture(EZ_FILE.menu, 48 + (p.hovered(gear) ? 1 : 0)), x, 301);

    const fan = fans[this.#fan[side]] ?? fans[0]!;
    const smart = isOn(settings.row(fan.smart));
    const now = speedOf(fan, settings, hw);
    const points = pointsOf(fan, settings);
    const volts = /^dc/i.test(optionText(settings.row(fan.type))) && (smart ? points.every((q) => q.volts !== null) && points.length > 0 : now.volts !== null);
    const at = { x: x0 + 29, y: 367, size: 200, high: 100 };
    for (let i = 0; i <= 4; i++) {
      p.rect({ x: at.x + 50 * i, y: at.y, width: 1, height: 101 }, LINE);
      p.rect({ x: at.x, y: at.y + 25 * i, width: 201, height: 1 }, LINE);
      if (i < 4) p.text(this.#kit.font, volts ? String(12 - 3 * i) : String(100 - 25 * i), at.x - 7, at.y + 5 + 25 * i, WHITE, { align: 'right' });
      p.text(this.#kit.font, String(25 * i), at.x - 2 + 50 * i, 483, WHITE, { align: 'centre' });
    }
    this.#text(p, volts ? 'V' : '%', x0 + 10, 350, WHITE);
    this.#text(p, '℃', at.x + 217, 483, WHITE);
    const y = (q: Pick<Point, 'duty' | 'volts'>): number => at.y + at.high - Math.round(volts ? (q.volts ?? 0) / 12 * 100 : q.duty);
    const mark = (px: number, py: number, colour: number): void => p.circle(px + 0.5, py + 0.5, 3.6, colour);
    if (smart && points.length > 0) {
      p.polyline(points.map((q) => ({ x: at.x + q.t * 2 + 0.5, y: y(q) + 0.5 })), 0xff41a6fd);
      points.forEach((q, i) => mark(at.x + q.t * 2, y(q), levelColour(i, points.length)));
      [...points].reverse().slice(0, 4).forEach((q, i) => {
        mark(x0 + 243, 378 + 25 * i, levelColour(points.length - 1 - i, points.length));
        this.#text(p, `${q.t}℃/${volts ? `${q.volts!.toFixed(2)}V` : `${String(Math.round(q.duty)).padStart(3)}%`}`, x0 + 254, 380 + 25 * i, GREY);
      });
      mark(at.x + 2 * sensorOf(optionText(settings.row(fan.source)) || 'CPU', hw), y({ duty: now.duty, volts: now.volts }), RED);
    } else {
      mark(at.x, y({ duty: now.duty, volts: now.volts }), 0xffff8080);
      mark(x0 + 243, 378, 0xffff8080);
      this.#text(p, volts ? `${now.volts!.toFixed(2)}V` : `${now.duty}%`, x0 + 250, 380, GREY);
    }
    const heat = fan.kind === 'system' ? 'System Temperature' : 'CPU Core Temperature';
    ([[speedText, `${now.rpm}RPM`], [heat, `${sensorOf(fan.kind === 'system' ? 'System' : 'CPU', hw)}℃`]] as const).forEach(([label, value], i) => {
      const line = 514 + 20 * i;
      mark(x0 + 31, line - 3, RED);
      const width = this.#text(p, this.#t(label), x0 + 41, line, GREY);
      const w = this.#text(p, value, x0 + 41 + width + 7, line, WHITE);
      p.mask({ x: x0 + 48 + width, y: line - 14, width: w, height: 19 });
      p.region({ id: `ez:fan:${side}:reading:${i}`, role: 'text', rect: { x: x0 + 41, y: line - 14, width: width + 7 + w, height: 19 }, label: `${this.#t(label)} ${value}`, origin: { tag: 'simulated' } });
    });
  }

  protected paintDrop(): void { /* No lists on this page. */ }
}
