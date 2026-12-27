import type { FanHeader, HardwareStore, Origin, PageRow, Rect, SetupSession, StorageDevice } from '@aptio/contracts';
import type { Painter, Picture } from '@aptio/renderer';
import { cutText, weekday } from '@aptio/renderer';
import type { Face } from '../gigabyte-windows/drawn.ts';
import { DrawnWindow } from '../gigabyte-windows/drawn.ts';
import { findText } from '../gigabyte-windows/model.ts';
import type { DropDown, WindowActions } from '../gigabyte-windows/window.ts';
import type { HiddenSettings } from '../msi-click5/fans.ts';
import { optionText } from '../msi-click5/fans.ts';
import type { SettingFinder } from '../shared/settings.ts';

/**
 * EZ Mode of ASUS setups from 2011 to 2014: a program of its own (210DCB72) with its own pictures (4B13CE01) and texts.
 * Places were found by laying the pictures over a P8Z77-V screenshot (first design, exact) and an enlarged one of a
 * Maximus VI Hero (second design, one or two pixels).
 */
export const EZ_PICTURES = '4B13CE01-3370-466E-A251-4D0AB6B5A9E8';
const PLACES: Origin = { tag: 'inferred', rule: 'asus-2011-ez-places-from-pictures' };
const STATE: Origin = { tag: 'inferred', rule: 'asus-2011-ez-performance-changes-no-setting' };

export type EzTarget = 'exit' | 'advanced' | 'language' | 'boot' | 'defaults' | 'shortcut' | 'sata' | 'clock';
export type ButtonState = 0 | 1 | 2;

export interface EzKit {
  session: SetupSession;
  hardware: HardwareStore;
  settings: HiddenSettings;
  finder: SettingFinder;
  size: { width: number; height: number };
  board: string;
  version: string;
  face: Face;
  /** F3 has a list on boards that let the user add to it. */
  shortcut: boolean;
  faint: number;
  own(number: number): Picture | null;
  common(number: number): Picture | null;
  advanced(number: number): Picture | null;
  pieces(p: Painter, r: Rect, state: ButtonState): void;
  go(target: EzTarget): void;
}

const WHITE = 0xffffffff;
const at = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const two = (n: number): string => String(n).padStart(2, '0');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MODES = ['Power Saving', 'Normal', 'ASUS Optimal'] as const;

/** Numbers of the pictures: three for each kind of drive (normal, pointer, focus). */
const DRIVE = { optical: 0x213, disk: 0x216, network: 0x219, usb: 0x283, other: 0x289 } as const;

interface Look {
  digits: { y: number; x: readonly number[]; colon: readonly number[]; colonY: number };
  tiles: { y: number; x: readonly number[]; hit: readonly Rect[] };
  triangle: { x: number; y: number };
  boot: { x: number; y: number; pitch: number; arrow: { x: number; y: number }; uefi: { x: number; y: number }; most: number };
}

const FIRST: Look = {
  digits: { y: 57, x: [36, 80, 140, 183], colon: [125], colonY: 57 },
  tiles: { y: 357, x: [372, 587, 797], hit: [at(377, 358, 210, 108), at(587, 358, 210, 108), at(797, 358, 210, 108)] },
  triangle: { x: 136, y: 394 },
  boot: { x: 24, y: 553, pitch: 124, arrow: { x: 134, y: 598 }, uefi: { x: 270, y: 550 }, most: 7 },
};
const SECOND: Look = {
  digits: { y: 71, x: [42, 74, 121, 153, 198, 230], colon: [107, 185], colonY: 79 },
  tiles: { y: 367, x: [35, 222, 401], hit: [at(41, 373, 180, 104), at(221, 373, 180, 104), at(401, 373, 180, 104)] },
  triangle: { x: 734, y: 402 },
  boot: { x: 55, y: 575, pitch: 104, arrow: { x: 138, y: 607 }, uefi: { x: 159, y: 635 }, most: 8 },
};

interface Device { text: string; kind: keyof typeof DRIVE; uefi: boolean }

export class Asus2011Ez extends DrawnWindow {
  readonly #k: EzKit;
  readonly #look: Look;
  readonly #second: boolean;
  #mode = 1;
  #more = false;
  /** The place a boot device is dragged from, and where the pointer is. */
  #drag: { from: number; x: number } | null = null;

  constructor(kit: EzKit, actions: WindowActions) {
    super(actions);
    this.#k = kit;
    this.#second = kit.own(0x205)?.width === 27;
    this.#look = this.#second ? SECOND : FIRST;
    this.focus = 'ez:mode:1';
  }

  protected face(): Face { return this.#k.face; }

  /** The pieces of the meters. Crosshair V Formula-Z has them among the pictures of EZ Mode itself. */
  #piece(n: number): Picture | null { return this.#k.common(n) ?? this.#k.own(n); }

  /** ROG boards list "My Favorites" first, which is a form set of its own. */
  #setting(name: RegExp): PageRow | null {
    const { settings } = this.#k;
    return settings.row(settings.find(name, true)) ?? settings.row(settings.find(name));
  }

  // ----- texts and readings

  #word(english: string): string {
    return findText(this.#k.session, new RegExp(`^${english.replace(/[.*+?^$()[\]\\|{}/]/g, '\\$&')}\\s*$`))?.text.trim() ?? english;
  }

  /** The name of the language is the first text of the program. */
  #language(): string {
    const { model, language } = this.#k.session;
    const own = model.stringTables.find((t) => t.moduleId.toUpperCase().startsWith('210DCB72'))?.languages;
    const name = own?.[language]?.[1]?.trim();
    return name || 'English';
  }

  #middle(p: Painter, text: string, centre: number, top: number, argb = WHITE): void { this.write(p, text, centre - Math.trunc(this.#k.face.measure(text) / 2), top, argb); }

  #reading(p: Painter, id: string, rect: Rect, label: string): void {
    p.region({ id: `ez:${id}`, role: 'text', rect, label, origin: { tag: 'simulated' } });
    p.mask(rect);
  }

  #fans(): { name: string; speed: string | null; profile: PageRow | null }[] {
    const counts = { cpu: 0, chassis: 0 };
    const name = (f: FanHeader): string => {
      if (f.kind === 'cpu') return counts.cpu++ === 0 ? 'CPU_FAN' : 'CPU_OPT_FAN';
      if (f.kind === 'chassis' || f.kind === 'system') return `CHA_FAN${++counts.chassis}`;
      return f.label;
    };
    return this.#k.hardware.get().cooling.map((f) => {
      const called = name(f);
      const n = /^CHA_FAN(\d)$/.exec(called)?.[1];
      const re = called === 'CPU_FAN' ? /^cpu fan profile$/i : n ? new RegExp(`^chassis ?(?:fan )?${n === '1' ? '1?' : n} ?(?:fan )?profile$`, 'i') : null;
      return { name: called, speed: f.connected && f.rpm > 0 ? `${Math.round(f.rpm)}RPM` : null, profile: re && this.#setting(re) };
    });
  }

  #devices(): Device[] {
    const order = this.#k.finder.bootOrder();
    const { storage } = this.#k.hardware.get();
    const kindOf = (d: StorageDevice | undefined): Device['kind'] => (!d ? 'disk' : d.kind === 'optical' || d.kind === 'usb' ? d.kind : 'disk');
    if (order.length > 0) {
      return order.map(({ text }) => {
        const drive = storage.find((d) => text.includes(d.model) || (d.bootLabel !== undefined && text.includes(d.bootLabel)));
        return { text, kind: /network|lan|pxe/i.test(text) ? 'network' : kindOf(drive), uefi: /^uefi|boot manager/i.test(text) };
      });
    }
    return storage.filter((d) => d.bootable).map((d) => ({ text: d.bootLabel ? `${d.bootLabel} (${d.port}: ${d.model})` : `${d.port}: ${d.model}`, kind: kindOf(d), uefi: d.bootLabel !== undefined }));
  }

  // ----- shared pieces

  #button(p: Painter, id: string, r: Rect, label: string, target: EzTarget, lit = false): void {
    const focused = this.control(p, { id, rect: r, label, press: () => this.#k.go(target), origin: PLACES });
    this.#k.pieces(p, r, focused || lit ? 1 : p.hovered(id) ? 2 : 0);
  }

  #digits(p: Painter): void {
    const { digits } = this.#look;
    const d = new Date(this.#k.hardware.get().clockMs);
    const text = `${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}`;
    digits.x.forEach((x, i) => p.picture(this.#k.own(0x205 + Number(text[i])), x, digits.y));
    for (const x of digits.colon) p.picture(this.#k.own(0x20f), x, digits.colonY);
    const day = `${this.#word(DAYS[weekday(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())] ?? '')}[${two(d.getUTCMonth() + 1)}/${two(d.getUTCDate())}/${d.getUTCFullYear()}]`;
    const place = this.#second ? { x: 137, y: 125 } : { x: 128, y: 152 };
    this.#middle(p, day, place.x, place.y);
    const rect = this.#second ? at(38, 68, 224, 76) : at(34, 56, 190, 114);
    p.mask(rect);
    const focused = this.control(p, { id: 'ez:clock', rect, label: day, press: () => this.#k.go('clock'), origin: { tag: 'simulated' } });
    if (this.#second) p.picture(this.#k.own(focused || p.hovered('ez:clock') ? 0x301 : 0x300), 36, 55);
  }

  /** The three tiles; the chosen one stays dark, the name of the one with the focus stands below them. */
  #tiles(p: Painter): void {
    const { tiles, triangle } = this.#look;
    let named = this.#mode;
    MODES.forEach((mode, i) => {
      const id = `ez:mode:${i}`;
      const focused = this.control(p, { id, rect: tiles.hit[i]!, label: this.#word(mode), press: () => { this.#mode = i; }, origin: STATE });
      const chosen = i === this.#mode;
      const over = p.hovered(id);
      p.picture(this.#k.own(0x230 + 3 * i + (chosen ? 2 : focused && !over ? 1 : 0)), tiles.x[i]!, tiles.y);
      // Under the pointer the tile is brighter, by a picture of its own.
      if (over && !chosen && !this.#second) p.picture(this.#k.own(0x295 + i), tiles.x[i]!, tiles.y);
      if (focused || p.hovered(id)) named = i;
      if (this.#second) this.#middle(p, this.#word(mode), [128, 311, 494][i]!, 448, chosen || focused ? WHITE : this.#k.faint);
    });
    // Corner of the triangle that each choice favours.
    p.picture(this.#k.own([0x23c, 0x23d, 0x23f][named]!), triangle.x, triangle.y);
    const [quiet, fast, saving] = [this.#word('Quiet'), this.#word('Performance'), this.#word('Energy Saving')];
    if (this.#second) {
      this.#middle(p, quiet, 774, 383);
      this.write(p, fast, 726 - this.#k.face.measure(fast), 456);
      this.write(p, saving, 822, 456);
    } else {
      this.#middle(p, quiet, 187, 370);
      this.write(p, fast, 134 - this.#k.face.measure(fast), 458);
      this.write(p, saving, 241, 458);
      this.write(p, this.#word(MODES[named]!), 388, 472);
    }
  }

  #boot(p: Painter): void {
    const { boot } = this.#look;
    const devices = this.#devices().slice(0, boot.most);
    const width = this.#k.own(DRIVE.disk)?.width ?? 108;
    const height = this.#k.own(DRIVE.disk)?.height ?? 113;
    let shown = this.#second ? this.#word('Use the mouse to drag or keyboard to navigate to decide the boot priority.') : '';
    const move = (from: number, to: number): void => {
      if (to < 0 || to >= devices.length || from === to) return;
      this.#k.finder.moveBoot(from, to);
      this.focus = `ez:boot:${to}`;
    };
    devices.forEach((d, i) => {
      const x = boot.x + boot.pitch * i;
      const id = `ez:boot:${i}`;
      const focused = this.control(p, {
        id, rect: at(x, boot.y, width, height), label: d.text, press: () => {}, origin: { tag: 'simulated' },
        step: (by) => move(i, i + by),
        drag: (px) => { this.#drag ??= { from: i, x: px }; this.#drag.x = px; },
        release: () => {
          const g = this.#drag;
          this.#drag = null;
          if (g) move(g.from, Math.max(0, Math.min(devices.length - 1, Math.floor((g.x - boot.x) / boot.pitch))));
        },
      });
      const over = p.hovered(id);
      if (this.#drag?.from !== i) {
        this.#drive(p, d, x, focused ? 2 : over && this.#second ? 1 : 0);
        if (over && !focused && !this.#second) p.picture(this.#k.own(0x290), x, boot.y);
      }
      if (focused || over) shown = d.text;
      if (i > 0) p.picture(this.#k.own(0x204), boot.arrow.x + boot.pitch * (i - 1), boot.arrow.y);
    });
    const g = this.#drag;
    if (g && devices[g.from]) this.#drive(p, devices[g.from]!, g.x - (width >> 1), 1);
    const text = shown || this.#word('Use the mouse to drag or keyboard to navigate to decide the boot priority.');
    const place = this.#second ? { x: 61, y: 541 } : { x: 29, y: 685 };
    this.write(p, cutText(text, this.#k.face.font, 940), place.x, place.y, this.#second ? this.#k.faint : WHITE);
    p.region({ id: 'ez:boot-text', role: 'text', rect: at(place.x, place.y, 940, 19), label: text });
  }

  #drive(p: Painter, d: Device, x: number, state: ButtonState): void {
    const { boot } = this.#look;
    const base = this.#k.own(DRIVE[d.kind]) ? DRIVE[d.kind] : DRIVE.disk;
    p.picture(this.#k.own(base + state), x, boot.y);
    if (d.uefi) p.picture(this.#k.own(0x286), x + boot.uefi.x - boot.x - (this.#second ? boot.pitch : 2 * boot.pitch), boot.uefi.y);
  }

  // ----- first design

  #meter(p: Painter, name: string, value: string, x: number, top: number, width: number, part: number): void {
    const right = this.#piece(0x222);
    this.write(p, name, x, top);
    this.write(p, value, x + width - this.#k.face.measure(value) + 4, top, this.#k.faint);
    this.#reading(p, `reading:${name}`, at(x, top, width + 4, 42), `${name} ${value}`);
    const y = top + 20;
    p.picture(this.#piece(0x223), x + 5, y, { width: width - 10 });
    p.picture(this.#piece(0x225), x + 5, y + 1, { width: Math.round((width - 10) * Math.max(0, Math.min(1, part))) });
    p.picture(this.#piece(0x221), x, y);
    p.picture(right, x + width - (right?.width ?? 5), y);
  }

  #first(p: Painter): void {
    const k = this.#k;
    const hw = k.hardware.get();
    p.picture(k.own(0x200), 0, 0);
    // Boards of the ROG series have logo and title in the background.
    if (k.advanced(0x141)?.width === 167) {
      p.picture(k.advanced(0x140), 13, 8);
      p.picture(k.advanced(0x141), 113, 8);
      p.picture(k.own(0x203), 280, 8);
    }
    this.#digits(p);

    const total = hw.memory.slots.reduce((n, s) => n + (s.populated ? s.capacityMB : 0), 0);
    this.write(p, k.board, 260, 57);
    this.write(p, `${this.#word('BIOS Version :')} ${k.version}`, 260, 89);
    this.write(p, `${this.#word('CPU Type :')} ${hw.cpu.model}`, 260, 121);
    this.write(p, `${this.#word('Speed :')} ${Math.round(hw.cpu.baseRatio * hw.cpu.bclkMHz)} MHz`, 740, 121);
    this.write(p, `${this.#word('Total Memory :')} ${total} MB (${hw.memory.generation} ${hw.memory.speedMTs}MHz)`, 260, 153);
    this.#reading(p, 'about', at(260, 57, 620, 116), `${k.board} ${k.version} ${hw.cpu.model}`);

    const temperature = (c: number): string => `+${(c * 1.8 + 32).toFixed(1)}°F/+${c.toFixed(1)}°C`;
    const [cpu, board] = [hw.temperatures['cpu'] ?? 30, hw.temperatures['board'] ?? 30];
    this.write(p, this.#word('Temperature'), 43, 196);
    this.#meter(p, 'CPU', temperature(cpu), 20, 223, 196, cpu / 40);
    this.#meter(p, 'MB', temperature(board), 20, 269, 196, board / 55);
    this.write(p, this.#word('Voltage'), 282, 196);
    const v = hw.voltages;
    const rails: [string, number, number, number, number][] = [['CPU', v['vcore'] ?? 0, 257, 223, 5.6], ['3.3V', v['3v3'] ?? 0, 257, 269, 5], ['5V', v['5v'] ?? 0, 444, 223, 15], ['12V', v['12v'] ?? 0, 444, 269, 15]];
    for (const [name, volts, x, y, most] of rails) this.#meter(p, name, `${volts.toFixed(3)}V`, x, y, 165, volts / most);

    this.write(p, this.#word('Fan Speed'), 683, 196);
    const fans = this.#fans();
    const fan = (f: (typeof fans)[number], x: number, top: number): void => {
      if (f.speed) this.#meter(p, f.name, f.speed, x, top, 165, Number.parseInt(f.speed, 10) / 9000);
      else {
        this.write(p, f.name, x, top);
        this.write(p, 'N/A', x + 169 - k.face.measure('N/A'), top, k.faint);
        this.#reading(p, `reading:${f.name}`, at(x, top, 169, 19), `${f.name} N/A`);
      }
    };
    this.write(p, this.#word('System Performance'), 52, 338);
    this.write(p, this.#word('Boot Priority'), 44, 516);
    this.#tiles(p);
    this.#boot(p);

    // Six fans or more: the "+" opens the rest over the page.
    if (this.#more && fans.length > 4) {
      const rows = Math.ceil(fans.length / 2);
      const box = at(638, 183, 380, 44 + rows * 46);
      p.rect(box, 0xff0d1719);
      p.frame(box, 0xff5a6b70);
      this.write(p, this.#word('Fan Speed'), 683, 196);
      p.region({ id: 'ez:fans', role: 'region', rect: box, label: this.#word('Fan Speed'), origin: { tag: 'inferred', rule: 'asus-2011-ez-more-fans' } });
    }
    fans.slice(0, this.#more ? fans.length : 4).forEach((f, i) => fan(f, i % 2 === 0 ? 652 : 837, 223 + 46 * (i >> 1)));
    const plus = at(983, 188, 23, 25);
    const focused = this.control(p, { id: 'ez:more', rect: plus, label: this.#more ? '-' : '+', press: () => { this.#more = !this.#more; }, origin: PLACES });
    p.picture(k.own((this.#more ? 0x113 : 0x110) + (focused ? 2 : p.hovered('ez:more') ? 1 : 0)), plus.x, plus.y);

    this.#button(p, 'ez:exit', at(807, 3, 199, 30), 'Exit/Advanced Mode', 'exit', true);
    p.picture(k.common(0x25a), 825, 8);
    this.write(p, `${this.#word('Exit')}/${this.#word('Advanced Mode')}`, 849, 8);
    this.#button(p, 'ez:language', at(883, 57, 123, 30), this.#language(), 'language');
    p.picture(k.common(0x259), 977, 61);
    this.write(p, this.#language(), 891, 62);
    const bottom: [EzTarget, string, number][] = [['shortcut', 'Shortcut(F3)', 20], ['advanced', 'Advanced Mode(F7)', 190], ['boot', 'Boot Menu(F8)', 687], ['defaults', 'Default(F5)', 857]];
    for (const [target, label, x] of bottom) {
      const text = findText(k.session, new RegExp(`^${label.replace(/[()]/g, '\\$&')}$`))?.text;
      if (!text) continue;
      this.#button(p, `ez:${target}`, at(x, 719, 149, 30), text, target);
      this.#middle(p, text, x + 75, 723);
    }
  }

  // ----- second design

  #bar(p: Painter, x: number, y: number, part: number): void {
    const k = this.#k;
    const width = 192;
    const [left, right] = [k.common(0x221), k.common(0x222)];
    const [lw, rw] = [left?.width ?? 8, right?.width ?? 8];
    p.picture(left, x, y);
    p.picture(k.common(0x230), x + lw, y, { width: width - lw - rw });
    p.picture(right, x + width - rw, y);
    p.picture(k.common(0x227), x + 1, y + 1, { width: Math.round((width - 2) * Math.max(0, Math.min(1, part))) });
  }

  #chooser(p: Painter, id: string, r: Rect, label: string, row: PageRow | null, press?: () => void): void {
    const act = press ? { press } : row && !row.grayed ? this.edit(id, r, row) : { press: () => {} };
    const focused = this.control(p, { id, rect: r, label, role: 'value', ...(row ? { rowKey: row.key, origin: row.origin } : { origin: PLACES }), ...act });
    this.#k.pieces(p, r, focused ? 1 : p.hovered(id) ? 2 : 0);
    p.picture(this.#k.common(0x259), r.x + r.width - 21, r.y + 8);
    this.write(p, label, r.x + 7, r.y + 4);
  }

  #later(p: Painter): void {
    const k = this.#k;
    const hw = k.hardware.get();
    p.picture(k.common(0x200), 0, 0);
    p.picture(k.own(0x200), 0, 0);
    this.#digits(p);

    const total = hw.memory.slots.reduce((n, s) => n + (s.populated ? s.capacityMB : 0), 0);
    const words = (...parts: string[]): string => parts.join('');
    this.write(p, words(k.board, '   ', this.#word('BIOS Version:'), ' ', k.version), 282, 70);
    const cpu = words(this.#word('CPU Type:'), ' ', hw.cpu.model, '   ', this.#word('Speed:'), ` ${Math.round(hw.cpu.baseRatio * hw.cpu.bclkMHz)} MHz`);
    this.write(p, cpu, 282, 97);
    this.write(p, `${this.#word('Total Memory:')} ${total} MB (${hw.memory.generation} ${hw.memory.speedMTs}MHz)`, 282, 124);
    this.#reading(p, 'about', at(281, 70, 600, 73), `${k.board} ${k.version} ${hw.cpu.model}`);

    const degrees = hw.temperatures['cpu'] ?? 30;
    const volts = hw.voltages['vcore'] ?? 0;
    this.write(p, this.#word('CPU Information'), 74, 192);
    const lines: [string, string, number, number][] = [[this.#word('Temp.'), `+${(degrees * 1.8 + 32).toFixed(1)}°F/+${degrees.toFixed(1)}°C`, 225, degrees / 53], [this.#word('Voltage'), `${volts.toFixed(3)}V`, 261, volts / 5]];
    for (const [name, value, top, part] of lines) {
      this.write(p, name, 43, top);
      this.write(p, value, 243 - k.face.measure(value), top);
      this.#bar(p, 43, top + 20, part);
      this.#reading(p, `reading:${name}`, at(43, top, 200, 34), `${name} ${value}`);
    }

    this.write(p, this.#word('DRAM Information'), 306, 192);
    this.#xmp(p);
    hw.memory.slots.slice(0, 4).forEach((s, i) => {
      const text = `DIMM_${s.label.replace(/^.*?([A-H]\d)$/, '$1')}:${s.populated ? `${s.manufacturer} ${s.capacityMB}MB ${hw.memory.speedMTs}MHz` : 'N/A'}`;
      this.write(p, text, 274, 251 + 24 * i);
      this.#reading(p, `dimm:${i}`, at(273, 251 + 24 * i, 340, 19), text);
    });

    this.write(p, this.#word('System Performance'), 72, 348);
    this.write(p, this.#word('Boot Priority'), 71, 500);
    this.#tiles(p);
    this.#boot(p);

    const fans = this.#fans();
    const shown = this.#more ? fans : fans.slice(0, 3);
    if (this.#more && fans.length > 3) {
      const box = at(630, 186, 360, 36 + 36 * fans.length);
      p.picture(k.common(0x200), box.x, box.y, { src: box });
      p.frame(box, 0xff4a4a4a);
      p.region({ id: 'ez:fans', role: 'region', rect: box, label: this.#word('Fan'), origin: { tag: 'inferred', rule: 'asus-2011-ez-more-fans' } });
    }
    this.write(p, this.#word('Fan'), 668, 192);
    shown.forEach((f, i) => {
      const top = 225 + 36 * i;
      this.write(p, f.name, 640, top);
      const speed = f.speed ?? 'N/A';
      this.write(p, speed, f.speed ? 748 : 767, top);
      this.#reading(p, `fan:${i}`, at(640, top, 170, 19), `${f.name} ${speed}`);
      if (f.profile) this.#chooser(p, `ez:profile:${i}`, at(825, top - 3, 130, 29), optionText(f.profile), f.profile);
    });
    const more = at(964, 195, 23, 23);
    if (fans.length > 3) {
      const focused = this.control(p, { id: 'ez:more', rect: more, label: this.#more ? 'Close' : 'More', press: () => { this.#more = !this.#more; }, origin: PLACES });
      p.picture(k.common((this.#more ? 0x311 : 0x30e) + (focused || p.hovered('ez:more') ? 1 : 0)), more.x, more.y);
    } else p.picture(k.common(0x30e), more.x, more.y);

    this.#button(p, 'ez:exit', at(787, 6, 200, 29), 'Exit/Advanced Mode', 'exit', true);
    p.picture(k.common(0x25b), 805, 11);
    this.write(p, `${this.#word('Exit')}/${this.#word('Advanced Mode')}`, 828, 11);
    this.#chooser(p, 'ez:language', at(825, 56, 162, 29), this.#language(), null, () => k.go('language'));
    const bottom: [EzTarget, string, number][] = [['shortcut', 'Shortcut(F3)', 38], ['advanced', 'Advanced Mode(F7)', 208], ['sata', 'SATA Information', 378], ['boot', 'Boot Menu(F8)', 664], ['defaults', 'Default(F5)', 834]];
    for (const [target, label, x] of bottom) {
      const text = findText(k.session, new RegExp(`^${label.replace(/[()]/g, '\\$&')}$`))?.text;
      if (!text) continue;
      this.#button(p, `ez:${target}`, at(x, 724, 150, 29), text, target);
      this.#middle(p, text, x + 75, 728);
    }
  }

  /** The list behind "X.M.P." sets Ai Overclock Tuner; it is there while the setting offers a profile. */
  #xmp(p: Painter): void {
    const row = this.#setting(/^ai overclock tuner$/i);
    const profile = row?.options?.find((o) => /x\.?m\.?p/i.test(o.text));
    const r = at(272, 222, 90, 29);
    if (!row || !profile) {
      this.#chooser(p, 'ez:xmp', r, 'X.M.P.', null, () => {});
      this.write(p, this.#word('Disabled'), 370, 226);
      return;
    }
    const on = row.value === profile.value;
    const off = row.options!.find((o) => /^auto$/i.test(o.text.trim())) ?? row.options![0]!;
    this.#chooser(p, 'ez:xmp', r, 'X.M.P.', row, () => this.open('ez:xmp', r, [{ value: off.value, text: this.#word('Disabled') }, { value: profile.value, text: 'Profile #1' }], row.value, (v) => this.actions.set(row, v)));
    const kept = this.#k.hardware.get().memory.profiles.find((x) => x.kind !== 'JEDEC');
    this.write(p, on ? `Profile #1${kept ? ` ${kept.speedMTs}MHz` : ''}` : this.#word('Disabled'), 370, 226);
  }

  protected paint(p: Painter): void {
    p.region({ id: 'ez', role: 'region', rect: at(0, 0, this.#k.size.width, this.#k.size.height), label: 'EZ Mode', origin: PLACES }, { click: (b) => { if (b === 2) this.back(); } });
    if (this.#second) this.#later(p); else this.#first(p);
  }

  protected paintDrop(p: Painter, d: DropDown): void {
    const { list, options } = d.popup;
    const step = 19;
    const count = Math.min(list.options.viewport, options.length);
    const width = Math.max(d.rect.width, ...options.map((o) => this.#k.face.measure(o.text) + 16));
    const box = at(Math.min(d.rect.x, this.#k.size.width - width), d.rect.y + d.rect.height, width, count * step + 6);
    p.rect(box, 0xff1c1c1c);
    p.frame(box, 0xff878787);
    p.region({ id: 'ez:list', role: 'dialog', rect: box, label: '', origin: { tag: 'inferred', rule: 'asus-2011-dialog-look-not-read' } });
    for (const { index, top } of list.visible()) {
      const r = at(box.x + 1, box.y + 3 + top * step, box.width - 2, step);
      if (this.entry(p, d, index, r)) p.rect(r, this.#k.faint);
      this.write(p, options[index]?.text ?? '', r.x + 7, r.y);
    }
  }
}
