import type { HardwareStore, KeyInput, Origin, PageRow, Rect, SetupSession } from '@aptio/contracts';
import type { Painter, Picture } from '@aptio/renderer';
import { cutText, plainText, wrapText } from '@aptio/renderer';
import type { Frame, Strip } from '../gigabyte-old/layout.ts';
import type { HiddenSettings } from '../msi-click5/fans.ts';
import { isOn, optionText } from '../msi-click5/fans.ts';
import type { Face } from './drawn.ts';
import { DrawnWindow, middle } from './drawn.ts';
import { findText, readFanForms, readFanRows } from './model.ts';
import type { DropDown, WindowActions } from './window.ts';

/**
 * Easy Mode of the Gigabyte setups. Pictures, letters, texts and settings come from the image. The places were measured
 * on pictures of a Z170X-Ultra Gaming (1024 x 768), an X670E AORUS MASTER and an X870 AORUS ELITE WIFI7 (1920 x 1080).
 */
export const EASY: Origin = { tag: 'inferred', rule: 'gigabyte-easy-mode-places-from-pictures' };

export type EasyTarget = 'fan' | 'flash' | 'spd' | 'help' | 'language' | 'defaults' | 'exit' | 'favorites' | 'search' | 'advanced' | 'ezoc';

export interface EasyBase<T = string> {
  session: SetupSession;
  hardware: HardwareStore;
  size: { width: number; height: number };
  settings: HiddenSettings;
  board: string;
  version: string;
  font(size: number): Face | null;
  /** From the top of a line to the foot of its letters. */
  lift(size: number): number;
  background(p: Painter): void;
  go(target: T): void;
}

export interface EasyKit extends EasyBase<EasyTarget> {
  fanName: string;
  picture(number: number): Picture | null;
  frame(p: Painter, f: Frame, r: Rect): void;
  strip(p: Painter, s: Strip, r: Rect): void;
}

const WHITE = 0xffffffff;
const YELLOW = 0xffffd800;
const at = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const RAID = /^(?:sata mode(?: selection)?|enable vmd controller|sata configuration|chipset sata mode|nvme raid mode)$/i;
const XMP = /^(?:extreme memory profile.*|xmp\/expo profile|xmp profile|expo profile)$/i;

interface Reading { label: string; value: string; unit: string }

/** What the Easy Modes of all manufacturers need. */
export abstract class EasyPage<K extends Pick<EasyBase, Exclude<keyof EasyBase, 'go'>> = EasyKit> extends DrawnWindow {
  protected readonly k: K;
  readonly #fans: ReturnType<typeof readFanForms>;

  constructor(kit: K, actions: WindowActions) {
    super(actions);
    this.k = kit;
    this.#fans = readFanForms(kit.session);
  }

  protected face(size: number): Face | null { return this.k.font(size); }

  /** `foot` is where the letters stand. Answers the width. */
  protected put(p: Painter, text: string, x: number, foot: number, argb: number, size: number, align: 'left' | 'centre' | 'right' = 'left'): number {
    const width = this.face(size)?.measure(text) ?? 0;
    this.write(p, text, x - (align === 'left' ? 0 : align === 'right' ? width : width >> 1), foot - this.k.lift(size), argb, size);
    return width;
  }

  protected cut(text: string, size: number, width: number): string { const f = this.face(size); return f ? cutText(text, f.font, width) : text; }
  protected lines(text: string, size: number, width: number): string[] { const f = this.face(size); return f ? wrapText(text, f.font, width).map((l) => l.text) : [text]; }

  protected word(english: string): string {
    return findText(this.k.session, new RegExp(`^${english.replace(/[.*+?^$()[\]\\|{}/]/g, '\\$&')}\\s*$`, 'i'))?.text.trim() ?? english;
  }

  protected note(p: Painter, id: string, rect: Rect, label: string, mask = false): void {
    p.region({ id: `easy:${id}`, role: 'text', rect, label, origin: { tag: 'simulated' } });
    if (mask) p.mask(rect);
  }

  protected base(p: Painter): void {
    this.k.background(p);
    p.region({ id: 'easy', role: 'region', rect: at(0, 0, this.k.size.width, this.k.size.height), label: 'Easy Mode', origin: EASY }, { click: (b) => { if (b === 2) this.back(); } });
  }

  protected row(name: RegExp, own = true): PageRow | null { return this.k.settings.row(this.k.settings.find(name, own)); }
  protected get raid(): PageRow | null { return this.row(RAID); }
  protected flip(row: PageRow | null): void {
    if (!row || row.grayed) return;
    const on = isOn(row);
    if (row.kind === 'checkbox') this.actions.set(row, !on);
    else {
      const next = row.options?.filter((o) => isOn({ ...row, value: o.value }) !== on);
      const pick = next?.find((o) => /ahci|raid|enabled/i.test(o.text)) ?? next?.[0];
      if (pick) this.actions.set(row, pick.value);
    }
  }

  protected get fans(): { name: string; speed: string | null }[] {
    return (this.#fans?.fans ?? []).map((f) => {
      const text = plainText(readFanRows(this.k.session, f.form).speed?.valueText ?? '').trim();
      return { name: f.name.replace(/ speed$/i, ''), speed: Number.parseInt(text, 10) > 0 ? `${Number.parseInt(text, 10)} RPM` : null };
    });
  }

  protected get boot(): string[] {
    return this.k.hardware.get().storage.filter((d) => d.bootable).map((d) => (d.bootLabel ? `${d.bootLabel} (${d.port}: ${d.model})` : `${d.port}: ${d.model}`));
  }

  protected get drives(): { name: string; text: string }[] {
    return this.k.hardware.get().storage.filter((d) => d.kind.startsWith('sata') || d.kind === 'optical')
      .map((d, i) => ({ name: `P${/(\d+)$/.exec(d.port)?.[1] ?? i}`, text: `${d.model} (${d.capacityGB.toFixed(1)}GB)` }));
  }

  protected get memory(): { name: string; text: string | null }[] {
    const { memory } = this.k.hardware.get();
    const speed = memory.profiles.find((x) => x.kind === 'JEDEC')?.speedMTs ?? memory.speedMTs;
    return memory.slots.map((s) => ({ name: `${memory.generation}_${s.label.replace(/^.*?([A-H]\d)$/, '$1')}`, text: s.populated ? `${s.manufacturer} ${s.capacityMB / 1024}GB ${speed}` : null }));
  }

  protected get readings(): Record<'cpu' | 'ram' | 'cpuT' | 'sysT' | 'cpuV' | 'ramV' | 'pch' | 'mos', Reading> {
    const { cpu, memory, voltages: v, temperatures: t } = this.k.hardware.get();
    const degrees = (n: number | undefined): string => (n === undefined ? '-' : n.toFixed(1));
    return {
      cpu: { label: this.word('CPU Frequency'), value: (cpu.currentRatio * cpu.bclkMHz).toFixed(2), unit: 'MHz' },
      ram: { label: this.word('Memory Frequency'), value: memory.speedMTs.toFixed(2), unit: 'MHz' },
      cpuT: { label: this.word('CPU Temp.'), value: degrees(t['cpu']), unit: '°C' },
      sysT: { label: this.word('System Temp.'), value: degrees(t['board']), unit: '°C' },
      cpuV: { label: this.word('CPU Voltage'), value: (v['vcore'] ?? 0).toFixed(3), unit: 'V' },
      ramV: { label: this.word('Memory Voltage'), value: (v['dram'] ?? 0).toFixed(3), unit: 'V' },
      pch: { label: 'PCH', value: degrees(t['chipset']), unit: '°C' },
      mos: { label: 'VRM MOS', value: degrees(t['vrm']), unit: '°C' },
    };
  }

  protected get cpuName(): string { return this.k.hardware.get().cpu.model; }
  protected get total(): number { return this.k.hardware.get().memory.slots.reduce((n, s) => n + (s.populated ? s.capacityMB : 0), 0); }

  protected choose(id: string, rect: Rect, row: PageRow | null): { press(): void; step?(d: 1 | -1): void } {
    return row && !row.grayed ? this.edit(id, rect, row) as { press(): void } : { press: () => {} };
  }

  protected abstract readonly list: { size: number; step: number; back: number; focus: number; focusText: number };

  protected paintDrop(p: Painter, d: DropDown): void {
    const { size, step, back, focus, focusText } = this.list;
    const f = this.face(size);
    if (!f) return;
    const { list, options } = d.popup;
    const count = Math.min(list.options.viewport, options.length);
    const width = Math.max(d.rect.width, ...options.map((o) => f.measure(o.text) + 16));
    const height = count * step + 4;
    const y = d.rect.y + d.rect.height + height <= this.k.size.height ? d.rect.y + d.rect.height : d.rect.y - height;
    const box = at(Math.min(d.rect.x, this.k.size.width - width), y, width, height);
    p.rect(box, back);
    p.clip(box, () => {
      for (const { index, top } of list.visible()) {
        const r = at(box.x + 2, box.y + 2 + top * step, box.width - 4, step);
        const on = this.entry(p, d, index, r);
        if (on) p.rect(r, focus);
        this.write(p, options[index]?.text ?? '', r.x + 6, r.y + middle(step, f.line), on ? focusText : WHITE, size);
      }
    });
  }
}

// ----- 100 to 400 series, 1024 x 768

const TILE: Frame = [0x2907, 0x2a07, 0x2b07, 0x2c07, 0x2d07, 0x2e07, 0x2f07, 0x3007, 0x3107];
const OPEN_TILE: Frame = [0x2907, 0x2a07, 0x2b07, 0x2c07, 0x2d07, 0x2e07, 0x3907, 0x3a07, 0x3b07];

export class EdgeEasy extends EasyPage {
  protected readonly list = { size: 18, step: 24, back: 0xff20242c, focus: 0xffb01018, focusText: WHITE };

  constructor(kit: EasyKit, actions: WindowActions) { super(kit, actions); this.focus = 'easy:dram'; }

  /** A tile with its heading; the heading of the chosen one is lit. */
  #tile(p: Painter, r: Rect, title: string, open: boolean, focused = false): void {
    this.k.frame(p, open ? OPEN_TILE : TILE, r);
    if (focused) {
      p.rect(at(r.x + 6, r.y + 5, r.width - 28, 18), 0xff8a0f14);
      p.rect(at(r.x + 6, r.y + 22, r.width - 28, 1), 0xffc01820);
    }
    this.put(p, title, r.x + 6, r.y + 20, YELLOW, 18);
  }

  #stripes(p: Painter, r: Rect): void {
    const [left, middlePart, right] = [0x2904, 0x2a04, 0x2b04].map((n) => this.k.picture(n));
    p.clip(r, () => { for (let x = r.x + 25; x < r.x + r.width - 25; x += 25) p.picture(middlePart, x, r.y); });
    p.picture(left, r.x, r.y);
    p.picture(right, r.x + r.width - 25, r.y);
  }

  #button(p: Painter, id: string, x: number, label: string, press: () => void): void {
    const focused = this.control(p, { id, rect: at(x, 42, 100, 64), label, press, origin: EASY });
    const pic = this.k.picture(focused || p.hovered(id) ? 0x0c04 : 0x0b04);
    p.picture(pic, x + middle(100, pic?.width ?? 100), 90);
    this.put(p, label, x + 50, 89, focused || p.hovered(id) ? WHITE : 0xffff8c1e, 18, 'centre');
  }

  protected paint(p: Painter): void {
    const { k } = this;
    const hw = k.hardware.get();
    const s = this.readings;
    this.base(p);
    p.picture(k.picture(0x0b04), 64, 90);
    this.put(p, this.word('Easy Mode'), 114, 89, WHITE, 18, 'centre');

    this.#tile(p, at(40, 123, 226, 164), this.word('Information'), true);
    const about = [k.board, `BIOS Ver.${k.version}`, ...this.lines(this.cpuName, 18, 214).slice(0, 2), `Speed: ${s.cpu.value}MHz`, `Memory: ${this.total}MB`];
    about.forEach((t, i) => this.put(p, this.cut(t, 18, 216), 46, 169 + 18 * i, WHITE, 18));
    this.note(p, 'info', at(46, 150, 214, 112), about.join('\n'));

    this.#tile(p, at(280, 123, 226, 164), this.word('CPU Temperature'), true);
    p.picture(k.picture(0x1402), 294, 156, { width: 205, height: 116, filter: 'linear' });
    const hot = hw.temperatures['cpu'] ?? 30;
    const y = Math.round(290 - 1.5 * Math.min(80, hot));
    p.rect(at(339, y - 1, 118, 2), 0xffff8c1e);
    p.picture(k.picture(0x1502), 455, y - 17);
    this.put(p, `${s.cpuT.value} °C`, 484, 180, WHITE, 26, 'right');
    this.note(p, 'cpu-temperature', at(284, 150, 216, 124), `${s.cpuT.value} °C`, true);

    this.#tile(p, at(520, 123, 226, 164), this.word('CPU Vcore'), true);
    this.put(p, `${s.cpuV.value} V`, 533, 180, WHITE, 26);
    this.put(p, this.word('System Temperature'), 526, 208, YELLOW, 18);
    this.put(p, `${s.sysT.value} °C`, 539, 244, WHITE, 26);
    this.note(p, 'vcore', at(526, 154, 214, 96), `${s.cpuV.value} V, ${s.sysT.value} °C`, true);

    const oc = at(760, 123, 234, 270);
    const ez = this.control(p, { id: 'easy:ezoc', rect: oc, label: this.word('EZ OC'), press: () => k.go('ezoc'), origin: EASY });
    this.#tile(p, oc, this.word('EZ OC'), false, ez);
    (['Energy Saving', 'Performance', 'Quietness'] as const).forEach((t, i) => {
      this.put(p, this.word(t), 876, 168 + 30 * i, WHITE, 18, 'centre');
      p.rect(at(766, 175 + 30 * i, 218, 3), 0xff3a3a3a);
      p.rect(at(766, 175 + 30 * i, 103, 3), 0xffff0000);
    });
    p.picture(k.picture(0x2208), 811, 245);
    this.#stripes(p, at(766, 362, 222, 25));
    // Only chipsets that allow overclocking have the levels.
    const free = /(?:^|[^A-Z])[ZX]\d{2,3}/i.test(`${k.board} ${hw.board.chipset}`);
    this.put(p, free ? this.word('Normal') : this.word('Not Supported Here'), 876, 380, free ? WHITE : 0xffa0a0a0, 18, 'centre');

    const xmp = this.row(XMP);
    const bar = at(55, 438, 316, 25);
    const dram = this.control(p, { id: 'easy:dram', rect: at(40, 296, 346, 180), label: this.word('DRAM Status'), role: 'value', ...(xmp ? { rowKey: xmp.key, origin: xmp.origin } : { origin: EASY }), ...this.choose('easy:dram', bar, xmp) });
    this.#tile(p, at(40, 296, 346, 180), this.word('DRAM Status'), true, dram);
    this.put(p, `${this.word('Frequency:')} ${s.ram.value}MHz`, 46, 342, WHITE, 18);
    hw.memory.slots.slice(0, 4).forEach((m, i) => this.put(p, `DIMM_${i + 1}: ${m.populated ? m.capacityMB : 'N/A'}`, 46, 368 + 20 * i, m.populated ? WHITE : 0xffa0a0a0, 18));
    if (xmp) {
      this.#stripes(p, bar);
      this.put(p, `X.M.P.  ${optionText(xmp)}`, 213, 455, dram ? YELLOW : WHITE, 18, 'centre');
    }

    this.#tile(p, at(400, 296, 346, 214), this.word('SATA Information'), false);
    this.drives.slice(0, 6).forEach((d, i) => { this.put(p, this.cut(`${d.name}: ${d.text}`, 18, 326), 414, 342 + 26 * i, WHITE, 18); this.note(p, `sata:${i}`, at(414, 326 + 26 * i, 326, 22), `${d.name}: ${d.text}`); });

    const { raid } = this;
    const on = isOn(raid);
    const rst = this.control(p, { id: 'easy:raid', rect: at(760, 411, 234, 99), label: this.word('Intel Rapid Storage Tech.'), role: 'value', ...(raid ? { rowKey: raid.key, origin: raid.origin } : { origin: EASY }), press: () => this.flip(raid) });
    this.#tile(p, at(760, 411, 234, 99), hw.cpu.manufacturer === 'AMD' ? this.word('AMD RAIDXpert2 Tech.') : this.word('Intel Rapid Storage Tech.'), false, rst);
    this.put(p, 'ON', 833, 459, on ? WHITE : 0xffa0a0a0, 18, 'centre');
    this.put(p, 'OFF', 919, 459, on ? 0xffa0a0a0 : WHITE, 18, 'centre');
    p.picture(k.picture(on ? 0x2908 : 0x2808), 791, 470);

    this.#tile(p, at(40, 491, 346, 230), this.word('Boot Sequence'), true);
    this.boot.slice(0, 3).forEach((b, i) => {
      const lines = this.lines(b, 18, 290).slice(0, 2);
      p.picture(k.picture(0x0b08), 54, 537 + 54 * i);
      lines.forEach((t, j) => this.put(p, t, 91, (lines.length > 1 ? 554 : 563) + 54 * i + 18 * j, WHITE, 18));
      this.note(p, `boot:${i}`, at(54, 537 + 54 * i, 326, 40), b);
    });
    if (this.boot.length === 0) this.put(p, this.word('No Bootable Device Found'), 213, 600, WHITE, 18, 'centre');

    this.#tile(p, at(400, 528, 346, 210), this.word('FAN Profile'), true);
    this.fans.slice(0, 8).forEach((f, i) => {
      const x = 406 + 167 * (i % 2);
      const top = 559 + 44 * (i >> 1);
      p.picture(k.picture(0x0a09), x, top, { src: { x: 12, y: 10, width: 36, height: 36 }, width: 30, height: 30, filter: 'linear', alpha: f.speed ? 1 : 0.45 });
      const colour = f.speed ? WHITE : 0xffa0a0a0;
      this.put(p, this.cut(f.name, 18, 130), x + 35, top + 15, colour, 18);
      this.put(p, f.speed ?? 'N/A', x + 35, top + 37, colour, 18);
      this.note(p, `fan:${i}`, at(x, top, 165, 42), `${f.name} ${f.speed ?? 'N/A'}`, true);
    });

    const curve = at(760, 528, 234, 210);
    const fan = this.control(p, { id: 'easy:fan', rect: curve, label: k.fanName, press: () => k.go('fan'), origin: EASY });
    this.#tile(p, curve, k.fanName, true, fan);
    p.picture(k.picture(0x0a02), 771, 567);

    this.#button(p, 'easy:advanced', 584, this.word('Classic'), () => k.go('advanced'));
    this.#button(p, 'easy:exit', 687, this.word('Save & Exit'), () => k.go('exit'));
    p.picture(k.picture(0x4604), 92, 692);
    this.put(p, this.word('Help'), 141, 723, WHITE, 18);
    p.region({ id: 'easy:help', role: 'button', rect: at(92, 692, 90, 50), label: 'Help', origin: EASY }, { click: () => k.go('help'), cursor: 'pointer' });
  }
}

// ----- 400 to 700 series, 1920 x 1080

export class ClassicEasy extends EasyPage {
  protected readonly list = { size: 25, step: 31, back: 0xff20242c, focus: 0xffff6a00, focusText: 0xff303030 };
  readonly #ink: { text: number; heading: number; faint: number; line: number; focus: number };
  #tab = 0;

  constructor(kit: EasyKit, actions: WindowActions, ink: { text: number; heading: number; faint: number }) {
    super(kit, actions);
    const light = (ink.text & 0xff) < 0x90;
    this.#ink = { ...ink, line: light ? 0xffd8d8d8 : 0xff202020, focus: light ? 0xff6a6a6a : 0xff6b2c05 };
    this.focus = 'easy:advanced';
  }

  protected override get ink(): number { return this.#ink.text; }

  #box(p: Painter, r: Rect, title = '', open = false): void {
    const { line } = this.#ink;
    if (open) { p.rect(at(r.x, r.y, r.width, 1), line); p.rect(at(r.x, r.y, 1, r.height), line); p.rect(at(r.x + r.width - 1, r.y, 1, r.height), line); } else p.frame(r, line, 2);
    if (title !== '') this.put(p, title, r.x + 8, r.y + 29, this.#ink.heading, 25);
  }

  /** "MB: X670E": the name in grey, then the value, broken inside the box. */
  #pair(p: Painter, name: string, value: string, x: number, foot: number, width: number): number {
    const { text, faint } = this.#ink;
    const used = this.put(p, `${name} `, x, foot, faint, 25);
    const f = this.face(25);
    if (!f) return foot;
    const words = value.split(' ');
    let first = '';
    while (words.length && f.measure(`${first} ${words[0]}`) < width - used) first = `${first} ${words.shift()}`.trim();
    this.put(p, first || words.shift() || '', x + used, foot, text, 25);
    if (words.length === 0) return foot;
    this.put(p, this.cut(words.join(' '), 25, width), x, foot + 25, text, 25);
    return foot + 25;
  }

  protected paint(p: Painter): void {
    const { k } = this;
    const { text, heading, faint } = this.#ink;
    const hw = k.hardware.get();
    const s = this.readings;
    this.base(p);
    p.picture(k.picture(0x0108), 1360, 106);
    p.picture(k.picture(0x0508), 639, 0);

    this.#box(p, at(22, 168, 482, 238), this.word('Information'));
    let foot = 223;
    for (const [name, value] of [['MB:', k.board], ['BIOS Ver.', k.version], ['CPU:', this.cpuName], ['RAM:', `${this.total / 1024}GB`]] as const) foot = this.#pair(p, name, value, 31, foot, 462) + 28;
    this.note(p, 'info', at(31, 200, 462, 200), `${k.board} ${k.version} ${this.cpuName}`);

    this.#box(p, at(521, 168, 862, 238));
    let x = 530;
    for (const pair of [[s.cpu, s.ram], [s.cpuT, s.sysT], [s.cpuV, s.ramV], [s.pch, s.mos]]) {
      let wide = 0;
      pair.forEach((r, i) => {
        const label = this.put(p, r.label, x, 197 + 74 * i, heading, 25);
        const value = this.put(p, r.value, x, 238 + 74 * i, text, 39);
        const unit = this.put(p, r.unit, x + value + 5, 238 + 74 * i, text, 25);
        this.note(p, `reading:${r.label}`, at(x, 206 + 74 * i, value + unit + 5, 36), `${r.label} ${r.value} ${r.unit}`, true);
        wide = Math.max(wide, label, value + unit + 5);
      });
      x += wide + 36;
    }

    this.#box(p, at(22, 412, 677, 268), this.word('DRAM Status'));
    this.memory.slice(0, 5).forEach((m, i) => {
      const used = this.put(p, `${m.name}: `, 31, 473 + 25 * i, faint, 25);
      this.put(p, m.text ? `${m.text}MHz` : 'N/A', 31 + used, 473 + 25 * i, m.text ? text : faint, 25);
    });
    const xmp = this.row(XMP);
    if (xmp) {
      const bar = at(38, 628, 646, 28);
      const focused = this.control(p, { id: 'easy:xmp', rect: bar, label: `X.M.P. ${optionText(xmp)}`, role: 'value', rowKey: xmp.key, origin: xmp.origin, ...this.choose('easy:xmp', bar, xmp) });
      k.strip(p, [0x2c04, 0x2d04, 0x2e04], bar);
      this.put(p, `${/expo/i.test(xmp.prompt) ? 'XMP/EXPO' : 'X.M.P.'}  ${optionText(xmp)}`, 361, 650, focused ? YELLOW : WHITE, 25, 'centre');
      const fast = hw.memory.profiles.find((q) => q.kind !== 'JEDEC');
      if (isOn(xmp) && fast) {
        const t = fast.timings;
        this.put(p, `${xmp.prompt.includes('EXPO') ? 'XMP/EXPO' : 'X.M.P.'} - ${hw.memory.generation}-${fast.speedMTs} ${t.cl}-${t.rcd}-${t.rp}-${t.ras}-${fast.voltage.toFixed(2)}`, 38, 616, heading, 25);
      }
    }

    this.#box(p, at(716, 412, 722, 268));
    const nvme = hw.storage.filter((d) => d.kind === 'nvme');
    const pages: [string, { name: string; text: string }[]][] = [['SATA', this.drives], ['PCIE', [{ name: 'PCIEX16', text: 'PCIe x16' }]], ['M.2', nvme.map((d) => ({ name: d.port, text: `${d.model} (${d.capacityGB}GB)` }))]];
    pages.forEach(([name], i) => {
      const r = at(732 + 128 * i, 420, 120, 33);
      const id = `easy:tab:${i}`;
      const focused = this.control(p, { id, rect: r, label: name, role: 'tab', press: () => { this.#tab = i; }, origin: EASY });
      p.picture(k.picture(this.#tab === i ? 0x0304 : focused || p.hovered(id) ? 0x0204 : 0x0404), r.x, r.y, { width: r.width, height: r.height, filter: 'linear' });
      this.put(p, name, r.x + 60, 445, this.#tab === i ? YELLOW : WHITE, 25, 'centre');
    });
    const rows = pages[this.#tab]![1];
    if (rows.length === 0) this.put(p, 'N/A', 733, 476, text, 25);
    rows.slice(0, 7).forEach((d, i) => {
      const used = this.put(p, `${d.name} : `, 733, 476 + 29 * i, faint, 25);
      this.put(p, this.cut(d.text, 25, 690 - used), 733 + used, 476 + 29 * i, text, 25);
      this.note(p, `device:${i}`, at(733, 455 + 29 * i, 690, 28), `${d.name}: ${d.text}`);
    });

    this.#box(p, at(22, 686, 677, 226), '', true);
    const boots = this.boot;
    this.put(p, this.word('Boot Sequence'), 30, 715, heading, 25);
    boots.slice(0, 4).forEach((b, i) => {
      const lines = this.lines(b, 25, 590).slice(0, 2);
      p.picture(k.picture(0x0b08), 38, 734 + 54 * i);
      lines.forEach((t, j) => this.put(p, t, 75, (lines.length > 1 ? 750 : 762) + 54 * i + 25 * j, text, 25));
      this.note(p, `boot:${i}`, at(38, 734 + 54 * i, 640, 50), b);
    });
    if (boots.length === 0) this.put(p, this.word('No Bootable Device Found'), 361, 885, text, 25, 'centre');

    this.#box(p, at(716, 686, 722, 226), k.fanName, true);
    const { fans } = this;
    const across = fans.length > 8 ? 3 : 2;
    fans.slice(0, across * 4).forEach((f, i) => {
      const left = 726 + Math.trunc(705 / across) * (i % across);
      const top = 731 + 62 * Math.trunc(i / across);
      p.picture(k.picture(0x0a09), left, top, { src: { x: 12, y: 10, width: 36, height: 36 }, width: 55, height: 55, filter: 'linear', alpha: f.speed ? 1 : 0.45 });
      const colour = f.speed ? text : faint;
      this.put(p, this.cut(f.name, 25, Math.trunc(705 / across) - 62), left + 64, top + 20, colour, 25);
      this.put(p, f.speed ?? 'N/A', left + 64, top + 50, colour, 25);
      this.note(p, `fan:${i}`, at(left, top, 230, 58), `${f.name} ${f.speed ?? 'N/A'}`, true);
    });

    const { raid } = this;
    const on = isOn(raid);
    this.#box(p, at(1455, 412, 448, 129), hw.cpu.manufacturer === 'AMD' ? this.word('AMD RAIDXpert2 Tech.') : this.word('Intel Rapid Storage Tech.'));
    this.control(p, { id: 'easy:raid', rect: at(1593, 458, 172, 54), label: `RAID ${on ? 'ON' : 'OFF'}`, role: 'value', ...(raid ? { rowKey: raid.key, origin: raid.origin } : { origin: EASY }), press: () => this.flip(raid) });
    this.put(p, 'ON', 1637, 482, on ? text : faint, 25, 'centre');
    this.put(p, 'OFF', 1722, 482, on ? faint : text, 25, 'centre');
    p.picture(k.picture(on ? 0x2908 : 0x2808), 1593, 493);

    this.#box(p, at(1455, 547, 448, 320), '', true);
    const buttons: [EasyTarget, string, number][] = [
      ['language', languageName(k.session), 0x3208], ['help', 'Help (F1)', 0x1e08], ['advanced', 'Advanced Mode (F2)', 0x3808], ['fan', `${k.fanName} (F6)`, 0x3508],
      ['defaults', 'Load Optimized Defaults (F7)', 0x3708], ['flash', 'Q-Flash (F8)', 0x3308], ['exit', 'Save & Exit (F10)', 0x3608], ['favorites', 'Favorites (F11)', 0x3408],
    ];
    buttons.forEach(([target, label, icon], i) => {
      const r = at(1463, 557 + 58 * i, 432, 50);
      const id = `easy:${target}`;
      const shown = target === 'language' || target === 'fan' ? label : this.word(label);
      const focused = this.control(p, { id, rect: r, label: shown, press: () => k.go(target), origin: EASY }) || p.hovered(id);
      p.picture(k.picture(0x0104), r.x, r.y, { width: r.width, height: r.height, filter: 'linear' });
      const pic = k.picture(icon);
      if (pic) p.picture(pic, 1510 - (pic.width >> 1), r.y + 26 - (pic.height >> 1));
      this.put(p, this.cut(shown, 25, 352), 1536, r.y + 34, focused ? YELLOW : WHITE, 25);
    });
  }
}

const languageName = (session: SetupSession): string => {
  const { model, language } = session;
  const table = model.stringTables.find((t) => t.id === model.formSets.find((f) => f.id === model.rootMenu[0]?.formSetId)?.stringTableId);
  const own = table?.languages[language]?.[1]?.trim() ?? '';
  return own !== '' && own.length < 24 ? own : 'English';
};

// ----- 600 to 800 series with "UC BIOS"

export interface ModernEasyLook {
  text: number; accent: number; faint: number; grayed: number; line: number; field: number;
  /** Header pictures: Easy Mode (chosen), Advanced Mode (normal, hovered) and their places. */
  easy: { picture: Picture | null; x: number }; advanced: { normal: Picture | null; hover: Picture | null; x: number };
  chip(p: Painter, r: Rect, active: boolean): void;
  button(p: Painter, r: Rect, active: boolean): void;
  toggle: { on: Picture | null; off: Picture | null };
  icons: Record<'help' | 'language' | 'defaults' | 'exit' | 'favorites' | 'search' | 'flash' | 'memory' | 'fan' | 'disk', Picture | null>;
  corner: { art: Picture | null; drive: Picture | null; x3d: Picture | null };
  smallFan: Picture | null;
  /** The box of the fans has their function as its title (theme of 2023). */
  fanTitle?: boolean;
}

const QUICK = [/^re-size bar support$/i, /^preferred operating mode$/i, /^multi-theme$/i, /^csm support$/i, /^fast boot$/i, /^80 port display mode$/i];
const MEMORY = [/^ddr5 auto booster$/i, XMP, /^(?:xmp\/)?expo high bandwidth support$|^xmp\/expo high bandwidth support$/i, /^low latency support$/i];

export class ModernEasy extends EasyPage {
  protected readonly list: { size: number; step: number; back: number; focus: number; focusText: number };
  readonly #look: ModernEasyLook;
  /** The mode tab has the focus from the start, but lights up only once a key was used. */
  #byKey = false;

  override key(input: KeyInput): boolean { this.#byKey = true; return super.key(input); }

  constructor(kit: EasyKit, actions: WindowActions, look: ModernEasyLook) {
    super(kit, actions);
    this.#look = look;
    this.list = { size: 24, step: 28, back: look.field, focus: look.accent, focusText: 0xff101010 };
    this.focus = 'easy:advanced';
  }

  protected override get ink(): number { return this.#look.text; }

  #box(p: Painter, r: Rect, title: string): void {
    p.frame(r, this.#look.line, 2);
    if (title !== '') this.put(p, title, r.x + 16, r.y - 6, this.#look.text, 24);
  }

  #button(p: Painter, id: string, r: Rect, icon: Picture | null, label: string, press: () => void, colour = this.#look.text, header = false): void {
    const active = this.control(p, { id, rect: r, label, press, origin: EASY }) || p.hovered(id);
    if (header) this.#look.chip(p, r, active); else this.#look.button(p, r, active);
    const width = (this.face(24)?.measure(label) ?? 0) + (icon ? icon.width + 9 : 0);
    const x = r.x + middle(r.width, width);
    if (icon) p.picture(icon, x, r.y + middle(r.height, icon.height));
    this.put(p, label, x + (icon ? icon.width + 9 : 0), r.y + (r.height >> 1) + 8, colour, 24);
  }

  /** A setting as a switch, or as a drop-down list. */
  #setting(p: Painter, row: PageRow, x: number, foot: number, field: Rect): void {
    const look = this.#look;
    const id = `easy:${row.key}`;
    const colour = row.grayed ? look.grayed : look.text;
    this.put(p, this.cut(row.prompt.trim(), 24, field.x - x - 6), x, foot, colour, 24);
    const two = row.kind === 'checkbox' || (row.options?.length === 2 && row.options.some((o) => /^disabled?$/i.test(o.text.trim())));
    const meta = { role: 'value' as const, rowKey: row.key, origin: row.origin };
    if (two) {
      const on = isOn(row);
      const pic = on ? look.toggle.on : look.toggle.off;
      const r = at(field.x + (field.width >> 1) - ((pic?.width ?? 60) >> 1) + 8, field.y + 1, pic?.width ?? 60, pic?.height ?? 30);
      const focused = this.control(p, { id, rect: r, label: `${row.prompt} ${on ? 'ON' : 'OFF'}`, press: () => this.flip(row), ...meta });
      p.picture(pic, r.x, r.y, { alpha: row.grayed ? 0.4 : 1 });
      if (focused) p.frame({ x: r.x - 2, y: r.y - 2, width: r.width + 4, height: r.height + 4 }, look.accent);
      return;
    }
    const focused = this.control(p, { id, rect: field, label: optionText(row), ...meta, ...this.choose(id, field, row) });
    const value = this.cut(optionText(row), 24, field.width - 32);
    p.rect(field, focused ? look.accent : look.field);
    const ink = focused ? 0xff101010 : row.grayed ? 0xff808080 : WHITE;
    this.put(p, value, field.x + 6, field.y + 23, ink, 24);
    p.rect(at(field.x + field.width - 23, field.y + 1, 1, field.height - 2), ink);
    const c = { x: field.x + field.width - 11, y: field.y + (field.height >> 1) };
    p.polygon([{ x: c.x - 6, y: c.y - 5 }, { x: c.x + 6, y: c.y - 5 }, { x: c.x, y: c.y + 6 }], ink);
  }

  protected paint(p: Painter): void {
    const { k } = this;
    const look = this.#look;
    const hw = k.hardware.get();
    const s = this.readings;
    this.base(p);
    p.picture(look.easy.picture, look.easy.x, 0);
    const advanced = look.advanced.normal;
    const mode = at(look.advanced.x, 0, advanced?.width ?? 400, 54);
    const active = this.control(p, { id: 'easy:advanced', rect: mode, label: 'Advanced Mode', press: () => k.go('advanced'), origin: EASY });
    p.picture((active && this.#byKey) || p.hovered('easy:advanced') ? look.advanced.hover : advanced, mode.x, 0);
    const header: [EasyTarget, string, Picture | null][] = [
      ['help', 'Help (F1)', look.icons.help], ['language', languageName(k.session), look.icons.language], ['defaults', 'Load Defaults (F7)', look.icons.defaults],
      ['exit', 'Save & Exit (F10)', look.icons.exit], ['favorites', 'Favorites (F11)', look.icons.favorites], ['search', 'Search (Alt-F)', look.icons.search],
    ];
    header.forEach(([target, label, icon], i) => this.#button(p, `easy:${target}`, at(40 + 311 * i, 108, 280, 46), icon, target === 'language' ? label : this.word(label), () => k.go(target), look.text, true));

    this.#box(p, at(40, 232, 478, 336), this.word('Information'));
    let foot = 273;
    for (const [name, value] of [['MB:', k.board], ['BIOS Ver.', k.version], ['CPU:', this.cpuName], ['RAM:', `${this.total / 1024}GB`]] as const) {
      this.put(p, name, 64, foot, look.faint, 24);
      const lines = this.lines(value, 24, 320).slice(0, 2);
      lines.forEach((t, i) => this.put(p, t, 184, foot + 24 * i, look.text, 24));
      foot += 36 + 24 * (lines.length - 1);
    }
    this.note(p, 'info', at(64, 250, 440, foot - 280), `${k.board} ${k.version} ${this.cpuName}`);

    const card = (r: Reading, x: number, y: number, width: number): void => {
      this.put(p, r.label, x, y, look.text, 22);
      p.rect(at(x, y + 4, width, 1), look.line);
      const used = this.put(p, r.value, x, y + 57, look.text, 48);
      const unit = this.put(p, r.unit, x + used + 6, y + 57, look.faint, 28);
      this.note(p, `reading:${r.label}`, at(x, y + 16, used + unit + 8, 46), `${r.label} ${r.value} ${r.unit}`, true);
    };
    card(s.cpu, 740, 228, 191);
    card(s.cpuT, 977, 228, 106);
    card(s.cpuV, 1128, 228, 118);
    card({ ...s.ram, unit: 'MT/s' }, 740, 346, 191);
    card(s.sysT, 977, 346, 106);
    card(s.ramV, 1128, 346, 118);

    const turbo = this.row(/^x3d turbo mode$/i, false);
    p.frame(at(1440, 194, 438, 242), look.line, 2);
    const { art, drive, x3d } = look.corner;
    if (art && !turbo) p.picture(art, 1440 + middle(438, art.width), 194 + middle(242, Math.min(242, art.height)), { src: { x: 0, y: 0, width: art.width, height: Math.min(242, art.height) } });
    const title = turbo ? x3d ?? null : drive;
    if (title) p.picture(title, 1440 + middle(438, title.width), 200);
    if (turbo) {
      const r = at(1457, 329, 404, 38);
      this.control(p, { id: 'easy:x3d', rect: r, label: 'X3D Turbo Mode', role: 'value', rowKey: turbo.key, origin: turbo.origin, press: () => this.flip(turbo) });
      look.button(p, r, isOn(turbo) || this.focus === 'easy:x3d');
      this.put(p, turbo.prompt.trim(), 1658, 356, look.text, 24, 'centre');
    }

    this.#box(p, at(40, 604, 478, 390), this.word('DRAM Status'));
    this.memory.slice(0, 4).forEach((m, i) => {
      this.put(p, m.name, 64, 632 + 36 * i, look.faint, 24);
      this.put(p, m.text ? `${m.text}MT/s` : 'N/A', 184, 632 + 36 * i, m.text ? look.text : look.faint, 24);
    });
    MEMORY.flatMap((re) => { const row = this.row(re); return row && (row.options?.length || row.kind === 'checkbox') ? [row] : []; })
      .forEach((row, i) => this.#setting(p, row, 56, 797 + 44 * i, at(356, 775 + 44 * i, 146, 28)));

    this.#box(p, at(520, 472, 494, 240), look.fanTitle ? k.fanName : '');
    this.fans.slice(0, 2).forEach((f, i) => {
      const x = 536 + 231 * i;
      if (look.smallFan) p.picture(look.smallFan, x, 496, { width: 26, height: 26, filter: 'linear', alpha: f.speed ? 1 : 0.5 });
      this.put(p, f.name, x + 34, 516, f.speed ? look.text : look.faint, 24);
      this.put(p, f.speed ?? 'N/A', x + 34, 544, f.speed ? look.text : look.faint, 24);
      this.note(p, `fan:${i}`, at(x, 496, 220, 54), `${f.name} ${f.speed ?? 'N/A'}`, true);
    });
    this.#button(p, 'easy:fan', at(568, 588, 400, 72), look.icons.fan, k.fanName, () => k.go('fan'));

    this.#box(p, at(1016, 472, 422, 240), this.word('Peripherals'));
    const nvme = hw.storage.filter((d) => d.kind === 'nvme');
    const lines: [string, string][] = [['PCIE', ''], ['PCIEX16 : ', 'N/A'], ['M.2', ''], ...nvme.map((d): [string, string] => [`${d.port} : `, d.model]), ...(this.drives.length ? [['SATA', ''] as [string, string]] : []), ...this.drives.map((d): [string, string] => [`${d.name} : `, d.text])];
    lines.slice(0, 8).forEach(([name, value], i) => {
      const used = this.put(p, name, 1049, 522 + 25 * i, look.faint, 24);
      this.put(p, this.cut(value, 24, 378 - used), 1049 + used, 522 + 25 * i, look.text, 24);
    });
    this.note(p, 'peripherals', at(1049, 500, 380, 205), lines.map((l) => l.join('')).join('\n'));

    this.#box(p, at(1440, 472, 438, 240), this.word('Boot Sequence'));
    this.boot.slice(0, 3).forEach((b, i) => {
      if (look.icons.disk) p.picture(look.icons.disk, 1492 - (look.icons.disk.width >> 1), 527 + 72 * i);
      this.lines(b, 24, 340).slice(0, 2).forEach((t, j) => this.put(p, t, 1528, 544 + 72 * i + 24 * j, look.text, 24));
      this.note(p, `boot:${i}`, at(1470, 524 + 72 * i, 400, 60), b);
    });
    if (this.boot.length === 0) this.put(p, this.word('No Bootable Device Found'), 1659, 596, look.text, 24, 'centre');

    this.#box(p, at(520, 748, 1358, 246), this.word('Quick Access'));
    ([['flash', 'Q-Flash', look.icons.flash], ['spd', 'SPD Info', look.icons.memory]] as const).forEach(([target, label, icon], i) => this.#button(p, `easy:${target}`, at(544 + 447 * i, 773, 415, 37), icon, this.word(label), () => k.go(target)));
    QUICK.flatMap((re) => { const row = this.row(re) ?? this.row(re, false); return row && (row.options?.length ?? 0) > 1 || row?.kind === 'checkbox' ? [row] : []; }).slice(0, 9)
      .forEach((row, i) => { const x = 544 + 447 * (i % 3); const y = 828 + 55 * Math.trunc(i / 3); this.#setting(p, row, x, y + 26, at(x + 279, y, 136, 30)); });
  }
}
