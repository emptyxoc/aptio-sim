import type { FormRef, Origin, PageRow, Rect } from '@aptio/contracts';
import type { Painter, Picture } from '@aptio/renderer';
import { plainText } from '@aptio/renderer';
import type { EasyBase } from '../gigabyte-windows/easy.ts';
import { EasyPage } from '../gigabyte-windows/easy.ts';
import type { WindowActions } from '../gigabyte-windows/window.ts';
import { optionText } from '../msi-click5/fans.ts';

/**
 * ASRock's Easy Mode. Pictures, texts and settings come from the image. Two designs, measured on pictures of a
 * Z390 Extreme4 (manual, 1024 x 768) and a Z790 PG SONIC (1920 x 1080); the other screen size follows from the measured one.
 */
export const ASROCK_EASY: Origin = { tag: 'inferred', rule: 'asrock-easy-mode-places-from-pictures' };

export type AsrockTarget = 'help' | 'defaults' | 'save' | 'discard' | 'language' | 'advanced' | 'instant' | 'internet' | 'tuning';

export interface AsrockKit extends EasyBase<AsrockTarget> {
  /** Boards with a "Power setting" panel have the later design. */
  later: boolean;
  /** By the first digits of the name. */
  named(name: string): Picture | null;
  heading: number;
  bar: number;
  /** Which tools the board has. */
  tools: readonly { target: 'instant' | 'internet' | 'tuning'; label: string }[];
}

const WHITE = 0xffffffff;
const DIM = 0xff77818a;
type Pair = readonly [large: string, small: string];
const HEADER: readonly [AsrockTarget, Pair, Pair][] = [
  ['help', ['D1BF', 'D3E7'], ['0102', '6562']], ['defaults', ['6068', '2795'], ['3211', 'EE07']],
  ['save', ['34E9', '65F4'], ['1A7A', '12A8']], ['discard', ['D3DB', 'DEC8'], ['FBC3', 'CA10']],
];
const TOOL: Record<'instant' | 'internet' | 'tuning', readonly [Pair, Pair]> = {
  instant: [['E89C', 'D68C'], ['5F58', 'E6A1']], internet: [['C019', '99C2'], ['68BA', '71F5']], tuning: [['5495', '72E6'], ['DF4A', 'F8CF']],
};
const COOLER: readonly [RegExp, Pair][] = [[/360/, ['B831', '9400']], [/240/, ['D33B', '8654']], [/120/, ['C6DF', 'C613']], [/./, ['8D6A', '2EEB']]];
const PROFILE = /^(?:load xmp setting|load expo setting|load xmp\/expo setting|dram (?:xmp\/)?(?:expo )?(?:profile|setting)(?: profile)?|xmp profile)$/i;
const RAID = /^(?:enable vmd controller|vmd (?:support|configuration)|sata mode(?: selection)?)$/i;

const mix = (argb: number, part: number): number => {
  const c = (shift: number): number => Math.round(((argb >>> shift) & 0xff) * part) << shift;
  return (0xff000000 | c(16) | c(8) | c(0)) >>> 0;
};

export class AsrockEasy extends EasyPage<AsrockKit> {
  protected readonly list;
  readonly #wide: boolean;
  readonly #sx: number;
  readonly #sy: number;
  readonly #letters: number;
  #fanPage: FormRef | null | undefined;

  constructor(kit: AsrockKit, actions: WindowActions) {
    super(kit, actions);
    this.#wide = kit.size.width === 1920;
    this.#sx = kit.size.width / (kit.later ? 1920 : 1024);
    this.#sy = kit.size.height / (kit.later ? 1080 : 768);
    this.#letters = kit.later ? (this.#wide ? 1 : 16 / 26) : this.#wide ? 26 / 16 : 1;
    const size = this.#wide ? 24 : 15;
    this.list = { size, step: Math.round(size * 1.5), back: 0xff181c20, focus: kit.bar, focusText: WHITE };
    this.focus = 'easy:advanced';
  }

  // Everything below is given in the pixels of the measured picture.
  #r(x: number, y: number, width: number, height: number): Rect {
    return { x: Math.round(x * this.#sx), y: Math.round(y * this.#sy), width: Math.round(width * this.#sx), height: Math.round(height * this.#sy) };
  }
  #size(size: number): number { return Math.round(size * this.#letters); }

  /** `y` is the middle of the letters. */
  #text(p: Painter, text: string, x: number, y: number, argb: number, size: number, align: 'left' | 'centre' | 'right' = 'left', width = 0): void {
    const s = this.#size(size);
    const shown = width > 0 ? this.cut(text, s, Math.round(width * this.#sx)) : text;
    this.put(p, shown, Math.round(x * this.#sx), Math.round(y * this.#sy + 0.35 * s), argb, s, align);
  }
  #pic([large, small]: Pair): Picture | null { return this.k.named(this.#wide ? large : small) ?? this.k.named(this.#wide ? small : large); }
  /** Centred, in its own size where the board has one for this screen. */
  #icon(p: Painter, pair: Pair, x: number, y: number, room = 0): void {
    const pic = this.#pic(pair);
    if (!pic) return;
    const scale = room > 0 ? Math.min(1, (room * this.#sx) / pic.width) : this.k.named(this.#wide ? pair[0] : pair[1]) ? 1 : this.#letters;
    const width = Math.round(pic.width * scale);
    const height = Math.round(pic.height * scale);
    p.picture(pic, Math.round(x * this.#sx - width / 2), Math.round(y * this.#sy - height / 2), { width, height, filter: 'linear' });
  }
  #panel(p: Painter, x: number, y: number, width: number, height: number, argb = 0xb0101418): void { p.rect(this.#r(x, y, width, height), argb); }
  #line(p: Painter, x: number, y: number, width: number): void { const r = this.#r(x, y, width, 1); p.rect({ ...r, height: 1 }, 0xff6a7278); }

  #face(p: Painter, r: Rect, value: boolean, focused: boolean): void {
    const { bar } = this.k;
    p.gradient(r, value ? [{ at: 0, argb: mix(bar, 0.35) }, { at: 1, argb: mix(bar, focused ? 1 : 0.6) }] : [{ at: 0, argb: mix(bar, focused ? 0.8 : 0.4) }, { at: 1, argb: 0xff050708 }]);
    p.frame(r, focused ? this.k.heading : 0xff50585c);
  }

  #button(p: Painter, target: AsrockTarget, r: Rect, label: string, size: number): void {
    const id = `easy:${target}`;
    const focused = this.control(p, { id, rect: r, label, press: () => this.k.go(target), origin: ASROCK_EASY }) || p.hovered(id);
    this.#face(p, r, false, focused);
    const s = this.#size(size);
    this.put(p, this.cut(label, s, r.width - 8), r.x + (r.width >> 1), r.y + (r.height >> 1) + Math.round(0.35 * s), focused ? this.k.heading : 0xffc8c8c8, s, 'centre');
  }

  /** "XMP Profile | Auto": the name on the left, the value on the right. */
  #pair(p: Painter, id: string, name: string, row: PageRow | null, x: number, y: number, width: number, height: number, size: number): void {
    if (!row) return;
    const left = this.#r(x, y, width, height);
    const right = this.#r(x + width, y, width, height);
    const both = { ...left, width: left.width + right.width };
    const text = id === 'easy:raid' && /^ahci/i.test(optionText(row)) ? 'Disabled' : optionText(row);
    const focused = this.control(p, { id, rect: both, label: `${name} ${text}`, role: 'value', rowKey: row.key, origin: row.origin, ...(row.kind === 'checkbox' ? { press: () => this.flip(row) } : this.choose(id, right, row)) });
    this.#face(p, left, false, focused);
    this.#face(p, right, true, focused);
    this.#text(p, name, x + width / 2, y + height / 2, WHITE, size, 'centre', width - 6);
    this.#text(p, row.kind === 'checkbox' ? (row.value ? 'Enabled' : 'Disabled') : text, x + width * 1.5, y + height / 2, focused ? WHITE : 0xffa8aeb2, size, 'centre', width - 6);
  }

  /** Intel's memory menu has the same setting; ASRock's own begins with "Auto". */
  get #profile(): PageRow | null {
    const rows = this.k.settings.all(PROFILE).flatMap((p) => this.k.settings.row(p) ?? []).filter((r) => r.visible);
    return rows.find((r) => /^auto$/i.test(r.options?.[0]?.text.trim() ?? '')) ?? rows[0] ?? null;
  }

  /** The fans in the order of "H/W Monitor". */
  #fans(): { name: string; rpm: string | null }[] {
    const { session } = this.k;
    if (this.#fanPage === undefined) {
      this.#fanPage = null;
      for (const set of session.model.formSets) {
        const table = session.model.stringTables.find((t) => t.id === set.stringTableId)?.languages ?? {};
        const en = table[Object.keys(table).find((l) => /^en/i.test(l)) ?? ''] ?? {};
        const form = set.forms.find((f) => f.items.some((i) => i.kind === 'text' && /^CPU Fan ?\d* Speed$/i.test((en[i.promptId] ?? '').trim())));
        if (form) { this.#fanPage = { formSetId: set.id, formId: form.formId }; break; }
      }
    }
    if (!this.#fanPage) return this.k.hardware.get().cooling.map((c) => ({ name: c.label, rpm: c.connected ? String(c.rpm) : null }));
    return session.page(this.#fanPage).rows.filter((r) => r.kind === 'text' && r.visible && /fan.* speed$/i.test(plainText(r.prompt).trim())).map((r) => {
      const n = /(\d+)\s*(?:RPM)?/i.exec(plainText(r.valueText))?.[1];
      return { name: plainText(r.prompt).trim().replace(/ speed$/i, ''), rpm: n && Number(n) > 0 ? n : null };
    });
  }

  #storage(): { name: string; text: string | null }[] {
    const { storage } = this.k.hardware.get();
    const sata = storage.filter((d) => d.kind !== 'nvme' && !d.kind.startsWith('usb'));
    const ports = Array.from({ length: Math.max(6, sata.length) }, (_, i) => {
      const d = sata.find((s) => Number(/(\d+)$/.exec(s.port)?.[1] ?? -1) === i);
      return { name: `SATA3_${i}`, text: d?.model ?? null };
    });
    const nvme = storage.filter((d) => d.kind === 'nvme').map((d, i) => ({ name: `M2_${i + 1}`, text: d.model as string | null }));
    return [...ports, ...nvme, ...(nvme.length < 2 ? [{ name: `M2_${nvme.length + 1}`, text: null }] : [])];
  }

  #modules(): { name: string; text: string | null }[] { return this.memory.map((m) => ({ name: m.name, text: m.text?.replace(/ (\d+)$/, ' ($1)') ?? null })); }

  #about(): string[] {
    const { cpu } = this.k.hardware.get();
    return [this.cpuName, `${this.word('Processor Speed:')} ${Math.round(cpu.currentRatio * cpu.bclkMHz)}MHz`, `${this.word('Total Memory:')} ${this.total / 1024}GB`];
  }

  #header(p: Painter, centres: readonly number[], y: number, buttons: readonly [AsrockTarget, string, Rect][], size: number): void {
    HEADER.forEach(([target, normal, bright], i) => {
      const id = `easy:${target}`;
      const x = centres[i]!;
      const w = 54 * (this.k.later ? 1 : 0.7);
      const focused = this.control(p, { id, rect: this.#r(x - w / 2, y - w / 2, w, w), label: { help: 'Help', defaults: 'Load UEFI Defaults', save: 'Save Changes and Exit', discard: 'Discard Changes' }[target as 'help'], press: () => this.k.go(target), origin: ASROCK_EASY });
      this.#icon(p, focused || p.hovered(id) ? bright : normal, x, y);
    });
    for (const [target, label, r] of buttons) this.#button(p, target, r, label, size);
  }

  #boots(p: Painter, x: number, y: number, step: number, width: number, height: number, size: number, count: number): void {
    const k = this.k.later ? 1 : 0.6;
    this.boot.slice(0, count).forEach((b, i) => {
      const top = y + step * i;
      const r = this.#r(x, top, width, height);
      this.#face(p, r, false, false);
      const pair: Pair = /windows|uefi/i.test(b) ? ['2A9C', '2612'] : /usb/i.test(b) ? ['1EE4', '4886'] : /dvd|cd/i.test(b) ? ['4FA8', 'AAB8'] : ['86ED', '3CCF'];
      this.#icon(p, pair, x + 33 * k, top + height / 2);
      const s = this.#size(size);
      const lines = this.lines(b, s, Math.round((width - 90 * k) * this.#sx)).slice(0, 2);
      lines.forEach((t, j) => this.#text(p, t, x + 66 * k + (j ? 10 * k : 0), top + height / 2 + (lines.length > 1 ? (j ? 1 : -1) * height * 0.22 : 0), 0xffb4babe, size));
      for (let j = -1; j < 2; j++) this.#line(p, x + width - 22 * k, top + height / 2 + j * 5 * k, 17 * k);
      this.note(p, `boot:${i}`, r, b);
    });
  }

  protected paint(p: Painter): void {
    this.base(p);
    this.#icon(p, ['4C3E', 'D5BF'], (this.#wide ? 246 : 173) / this.#sx, (this.#wide ? 40 : 30) / this.#sy);
    if (this.k.later) this.#later(p); else this.#earlier(p);
  }

  protected get language(): string { return this.word('English'); }

  #later(p: Painter): void {
    const { k } = this;
    const c = k.heading;
    const s = this.readings;
    const hw = k.hardware.get();
    this.#header(p, [778, 848, 918, 988], 28, [['language', this.language, this.#r(1321, 6, 269, 43)], ['advanced', this.word('Advanced Mode(F6)'), this.#r(1609, 6, 269, 43)]], 22);

    this.#panel(p, 22, 57, 757, 208);
    this.#text(p, `${k.board} ${k.version}`, 401, 84, c, 36, 'centre', 740);
    this.#line(p, 27, 109, 748);
    this.#about().forEach((t, i) => this.#text(p, t, 45, 138 + 49 * i, WHITE, 26, 'left', 720));
    this.note(p, 'info', this.#r(45, 65, 720, 190), this.#about().join('\n'));

    this.#panel(p, 788, 57, 811, 208);
    this.#text(p, this.word('CPU Temperature'), 814, 73, c, 26);
    const graph = this.#r(814, 88, 304, 146);
    p.rect(graph, 0x50a0b0b8);
    p.rect({ ...graph, y: graph.y + graph.height - 1, height: 1 }, 0xffffc81e);
    this.#text(p, `${s.cpuT.value} °C`, 814, 220, WHITE, 28);
    this.note(p, 'cpu-temperature', graph, `${s.cpuT.value} °C`, true);
    ([[this.word('M/B Temperature'), `${s.sysT.value} °C`], [this.word('CPU Voltage'), `${s.cpuV.value} V`]] as const).forEach(([name, value], i) => {
      this.#text(p, name, 1193, 133 + 60 * i, c, 26);
      this.#text(p, value, 1567, 133 + 60 * i, WHITE, 28, 'right');
      this.note(p, `reading:${i}`, this.#r(1450, 115 + 60 * i, 120, 36), `${name} ${value}`, true);
    });

    this.#panel(p, 1608, 57, 290, 208);
    this.#clock(p, 1875, 109, 80, [198, 234], 26, 'right');

    this.#panel(p, 22, 273, 884, 356);
    this.#text(p, this.word('DRAM Information'), 26, 290, c, 28);
    this.#modules().slice(0, 8).forEach((m, i, all) => this.#text(p, `${m.name}: ${m.text ?? 'None'}`, 296, 346 + (all.length > 4 ? 28 : 45) * i, m.text ? WHITE : DIM, 24));
    this.#pair(p, 'easy:xmp', this.word(hw.cpu.manufacturer === 'AMD' ? 'EXPO Profile' : 'XMP Profile'), this.#profile, 234, 570, 230, 48, 24);

    this.#panel(p, 22, 636, 884, 429);
    this.#text(p, this.word('Storage Configuration'), 26, 652, c, 28);
    this.#storage().slice(0, 14).forEach((d, i) => this.#text(p, `${d.name}: ${d.text ?? 'N/A'}`, i < 7 ? 72 : 504, 709 + 43 * (i % 7), d.text ? WHITE : DIM, 22, 'left', 395));
    const raid = this.row(RAID);
    this.#pair(p, 'easy:raid', /vmd/i.test(raid?.prompt ?? '') ? this.word('VMD Support') : this.word('RAID Mode'), raid, 234, 1006, 230, 48, 24);

    const power = this.row(/^load intel base power limit(?: settings)?$/i);
    const top = power ? 484 : 273;
    if (power) {
      this.#panel(p, 915, 273, 444, 202);
      this.#text(p, this.word('Power setting'), 919, 290, c, 28);
      this.#text(p, this.word('Load Intel Base Power Limit'), 1137, 374, WHITE, 24, 'centre', 430);
      const r = this.#r(989, 422, 296, 45);
      const focused = this.control(p, { id: 'easy:power', rect: r, label: optionText(power), role: 'value', rowKey: power.key, origin: power.origin, ...this.choose('easy:power', r, power) });
      this.#face(p, r, false, focused);
      this.#text(p, optionText(power), 1137, 444, WHITE, 24, 'centre');
    }
    this.#panel(p, 915, top, 444, 1065 - top);
    this.#text(p, this.word('Fan Status'), 919, top + 16, c, 28);
    this.#fans().slice(0, power ? 8 : 12).forEach((f, i) => {
      const x = i % 2 ? 1188 : 989;
      const y = top + 67 + (power ? 92 : 98) * (i >> 1);
      const name = f.name.replace(/^chassis fan (\d)/i, 'CHA_FAN$1').replace(/^cpu fan (\d)/i, 'CPU_FAN$1').replace(/^mos fan (\d)/i, 'MOS_FAN$1');
      this.#text(p, name, x, y, f.rpm ? WHITE : DIM, 24, 'left', 165);
      if (f.rpm) this.#text(p, f.rpm, x + 95, y + 36, WHITE, 38, 'right'); else this.#text(p, 'N/A', x, y + 31, DIM, 24);
      this.note(p, `fan:${i}`, this.#r(x, y + 14, 110, 44), `${name} ${f.rpm ?? 'N/A'}`, true);
    });
    this.#line(p, 919, 919, 437);
    const cooler = this.row(/^cpu cooler type$/i);
    const setting = cooler ?? this.row(/^cpu fan ?1 setting$/i);
    if (setting) {
      this.#text(p, cooler ? this.word('CPU Cooler Type') : setting.prompt.trim(), 1137, 949, c, 26, 'centre');
      const text = optionText(setting);
      const r = this.#r(918, 980, 438, 80);
      const focused = this.control(p, { id: 'easy:cooler', rect: r, label: text, role: 'value', rowKey: setting.key, origin: setting.origin, ...this.choose('easy:cooler', r, setting) });
      this.#face(p, r, false, focused);
      this.#icon(p, (cooler ? COOLER.find(([re]) => re.test(text)) ?? COOLER[3]! : COOLER[3]!)[1], 958, 1020, 80);
      this.#text(p, text, 1020, 1020, WHITE, 22, 'left', 330);
    }

    this.#panel(p, 1368, 273, 530, 581);
    this.#text(p, this.word('Boot Priority'), 1371, 290, c, 28);
    this.#boots(p, 1383, 333, 85, 500, 78, 22, 6);
    this.#panel(p, 1368, 863, 530, 202);
    this.#text(p, this.word('Tools'), 1373, 880, c, 28);
    const step = k.tools.length > 2 ? 62 : 80;
    k.tools.forEach((t, i) => this.#button(p, t.target, this.#r(1394, (k.tools.length > 2 ? 896 : 910) + step * i, 477, step - (k.tools.length > 2 ? 8 : 16)), t.label, 28));
  }

  #clock(p: Painter, x: number, y: number, size: number, rows: readonly [number, number] | readonly [number], small: number, align: 'right' | 'centre'): void {
    const now = new Date(this.k.hardware.get().clockMs);
    const two = (n: number): string => String(n).padStart(2, '0');
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][now.getUTCDay()]!;
    const date = `${two(now.getUTCMonth() + 1)}/${two(now.getUTCDate())}/${now.getUTCFullYear()}`;
    const time = `${two(now.getUTCHours())}:${two(now.getUTCMinutes())}`;
    const colour = align === 'right' ? WHITE : this.k.heading;
    this.#text(p, time, x, y, colour, size, align);
    if (rows.length === 2) { this.#text(p, day, x + 2, rows[0], 0xffc0c6ca, small, align); this.#text(p, date, x + 2, rows[1], 0xffc0c6ca, small, align); } else this.#text(p, `${day} ${date}`, x - 3, rows[0], colour, small, align);
    const width = align === 'right' ? 215 : 160;
    this.note(p, 'clock', this.#r(align === 'right' ? x - width : x - width / 2, y - size / 2, width + 4, rows[rows.length - 1]! - y + size), `${time} ${day} ${date}`, true);
  }

  #earlier(p: Painter): void {
    const { k } = this;
    const c = k.heading;
    const s = this.readings;
    const hw = k.hardware.get();
    this.#header(p, [542, 587, 635, 680], 22, [['language', this.language, this.#r(707, 7, 150, 30)], ['advanced', this.word('Advanced Mode(F6)'), this.#r(868, 7, 150, 30)]], 14);

    this.#panel(p, 13, 42, 486, 146, 0x903a4044);
    this.#text(p, `${k.board} ${k.version}`, 256, 60, c, 22, 'centre', 470);
    this.#line(p, 18, 76, 476);
    this.#about().forEach((t, i) => this.#text(p, t, 26, 95 + 35 * i, WHITE, 18, 'left', 465));
    this.note(p, 'info', this.#r(26, 48, 465, 135), this.#about().join('\n'));

    this.#panel(p, 524, 50, 197, 124, 0xa0000000);
    this.#clock(p, 622, 87, 52, [154], 18, 'centre');
    this.#line(p, 543, 137, 158);
    this.#panel(p, 740, 42, 272, 146, 0x70000000);
    const hot = (n: number): Pair => (n >= 70 ? ['1DB3', 'CF9E'] : ['B1F6', 'BEAD']);
    ([[this.word('CPU Temperature'), `${s.cpuT.value} °C`, hot(Number(s.cpuT.value))], [this.word('M/B Temperature'), `${s.sysT.value} °C`, hot(Number(s.sysT.value))], [this.word('CPU Voltage'), `${s.cpuV.value} V`, ['FE8C', '147E']]] as [string, string, Pair][]).forEach(([name, value, pill], i) => {
      const y = 71 + 41.5 * i;
      this.#text(p, name, 755, y, mix(c, 0.65), 16);
      this.#icon(p, pill, 950, y);
      this.#text(p, value, 991, y, WHITE, 16, 'right');
      this.note(p, `reading:${i}`, this.#r(897, y - 15, 107, 30), `${name} ${value}`, true);
    });

    const title = (pair: Pair, text: string, x: number, y: number): void => { this.#icon(p, pair, x + 13, y); this.#text(p, text, x + 28, y, c, 16); };
    title(['2DED', 'EE97'], this.word('DRAM Information'), 16, 210);
    this.#modules().slice(0, 4).forEach((m, i) => {
      this.#panel(p, 18, 233 + 34 * i, 476, 26, i % 2 ? 0x90424242 : 0x90101010);
      this.#text(p, `${m.name}: ${m.text ?? 'None'}`, 156, 246 + 34 * i, m.text ? WHITE : DIM, 16);
    });
    const profile = this.#profile;
    const fast = hw.memory.profiles.filter((q) => q.kind !== 'JEDEC')[0];
    if (profile && fast) {
      this.#panel(p, 18, 378, 476, 25, 0xff3f6a94);
      const t = fast.timings;
      this.#text(p, `Profile 1: ${hw.memory.generation}-${fast.speedMTs} ${t.cl}-${t.rcd}-${t.rp}-${t.ras} ${fast.voltage.toFixed(2)}V`, 256, 390, WHITE, 14, 'centre');
    }
    this.#pair(p, 'easy:xmp', this.word('XMP Profile'), profile, 106, 410, 150, 31, 16);

    title(['E4B1', 'FEE3'], this.word('Storage Configuration'), 16, 464);
    this.#storage().slice(0, 10).forEach((d, i) => {
      const x = i < 5 ? 20 : 260;
      const y = 511 + 44 * (i % 5);
      this.#panel(p, x, y - 16, 232, 33, i % 2 ? 0x90524844 : 0x90282828);
      this.#text(p, `${d.name} : ${d.text ?? 'N/A'}`, x + 116, y, d.text ? WHITE : DIM, 14, 'centre', 226);
    });
    this.#pair(p, 'easy:raid', this.word('RAID Mode'), this.row(RAID), 106, 724, 150, 31, 16);

    title(['8065', '3BE5'], this.word('Fan Status'), 509, 210);
    const fans = this.#fans().slice(0, 7);
    const step = Math.min(48, 240 / Math.max(1, fans.length));
    fans.forEach((f, i) => {
      const y = 254 + step * i;
      this.#text(p, f.name, 518, y, f.rpm ? WHITE : DIM, 16);
      this.#text(p, f.rpm ?? 'N/A', 713, y, f.rpm ? WHITE : DIM, f.rpm ? 24 : 16, 'right');
      this.note(p, `fan:${i}`, this.#r(650, y - 13, 66, 26), `${f.name} ${f.rpm ?? 'N/A'}`, true);
    });
    this.#line(p, 510, 481, 229);
    const setting = this.row(/^cpu fan ?1 setting$/i);
    if (setting) {
      const text = optionText(setting);
      this.#text(p, setting.prompt.trim(), 623, 515, c, 16, 'centre');
      const r = this.#r(508, 550, 231, 48);
      const focused = this.control(p, { id: 'easy:cooler', rect: r, label: text, role: 'value', rowKey: setting.key, origin: setting.origin, ...this.choose('easy:cooler', r, setting) });
      this.#face(p, r, true, focused);
      this.#icon(p, ['8D6A', '2EEB'], 532, 574, 42);
      const lit = this.#pic(['72D6', '2F7D']);
      const unlit = this.#pic(['54AF', '4C20']);
      const bars = this.#r(557, 556, 22, 36);
      const level = [/silent/i, /standard/i, /performance/i, /full/i].findIndex((re) => re.test(text)) + 1 || 2;
      if (unlit) p.picture(unlit, bars.x, bars.y, { width: bars.width, height: bars.height, filter: 'linear' });
      if (lit) p.picture(lit, bars.x, bars.y, { src: { x: 0, y: 0, width: Math.round((lit.width * level) / 4), height: lit.height }, width: Math.round((bars.width * level) / 4), height: bars.height, filter: 'linear' });
      this.#text(p, text.replace(/ mode$/i, ''), 595, 575, WHITE, 18);
    }

    title(['E21C', '1323'], this.word('Tools'), 509, 623);
    const count = Math.max(2, k.tools.length);
    k.tools.forEach((t, i) => {
      const width = 226 / count;
      const x = 511 + width * (i + 0.5);
      const id = `easy:${t.target}`;
      const focused = this.control(p, { id, rect: this.#r(x - width / 2 + 2, 664, width - 4, 88), label: t.label, press: () => k.go(t.target), origin: ASROCK_EASY }) || p.hovered(id);
      this.#icon(p, TOOL[t.target][focused ? 1 : 0], x, 708, width - 6);
    });

    title(['0672', 'E124'], this.word('Boot Priority'), 749, 210);
    this.#boots(p, 754, 240, 56, 249, 50, 14, 8);
  }
}
