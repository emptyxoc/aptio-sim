import type { HardwareState, LayoutPage, Origin, PageRow, Rect } from '@aptio/contracts';
import type { Painter } from '@aptio/renderer';
import { cutText, plainText, wrapText } from '@aptio/renderer';
import type { SettingFinder } from '../shared/settings.ts';
import type { Style, StyleSheet, Widget } from './interpreter/index.ts';
import { EMPTY_STYLE, P, make, walk } from './interpreter/index.ts';
import type { BoardFan, CurvePoint } from './qfan-model.ts';
import { headerOf, profileCurve, readFans } from './qfan-model.ts';
import type { Sheets } from './sheets.ts';
import { PART, StoredWindow } from './stored-window.ts';
import type { WindowKit } from './stored-window.ts';

const ROOT = 0xb800;
/** Property numbers of the graph and of boot entries, read from use. */
const E = { padX: 0x16c, padY: 0x16d, bootEntry: 0x196, fanTurning: 0x43e, fanStill: 0x43f } as const;
/** Pictures whose numbers are code in the image; read off the picture pack. */
const PIC = {
  small: { turning: [0x727, 6], still: 0x72d }, large: { turning: [0x740, 6], still: 0x746 }, pumpLarge: 0x75e, gauge: 0x704, gaugeLarge: 0x757,
  temperature: 0x72e,
} as const;
/** Read off hwj-01, tpu-82 and tpu-01 (Z890). */
const MEASURED = { curve: 0xfff2b700, white: 0xffffffff, grey: 0xff9fa0a0, temperatureBar: 15, fanLine: 20, fanLineLarge: 32 } as const;
const SIMULATED: Origin = { tag: 'simulated' };

/** The stored tree of EZ Mode: the one with "Information" and "Boot Priority". */
export function ezPage(sheets: Sheets): LayoutPage | null {
  return sheets.pages.filter((p) => p.nodes[0]?.styleId === ROOT
    && ['Information', 'Boot Priority', 'DRAM Status'].every((t) => p.nodes.some((n) => n.stringId && sheets.texts.english(n.stringId)?.trim() === t)))
    .sort((a, b) => b.nodes.length - a.nodes.length)[0] ?? null;
}

type Mode = 'saving' | 'normal' | 'optimal' | 'ai';

/** EZ Mode over the whole screen. */
export class EzMode extends StoredWindow {
  readonly #find: SettingFinder;
  readonly #boardName: string;
  readonly #cells: Style[];
  readonly #boot: Style[];
  #fans: BoardFan[] = [];
  #fan = 0;
  #mode: Mode = 'normal';
  #scroll = 0;
  /** Place of the boot entry that is being dragged. */
  #held: number | null = null;
  protected override readonly modal = false;

  constructor(kit: WindowKit, page: LayoutPage, find: SettingFinder, boardName: string) {
    // Every text line of this page is followed by 4 more pixels, large texts too (hwj-01, tpu-01).
    super({ ...kit, tools: { ...kit.tools, layout: { ...kit.tools.layout, labelHeight: (size, lines) => lines * this.kit.tools.layout.lineStep(size) + 4 } } }, page);
    this.#find = find;
    this.#boardName = boardName;
    const near = kit.sheets.templates.map((t: StyleSheet) => t.all().filter((s) => s.id >>> 8 === ROOT >>> 8)).filter((l) => l.length > 0);
    this.#boot = near.flat().filter((s) => s.has(E.bootEntry) && s.has(P.picture)).sort((a, b) => a.px(P.picture) - b.px(P.picture));
    // The cell of a fan, its picture, name and speed follow the grid of the fans.
    this.#cells = near.flat().sort((a, b) => a.id - b.id);
  }

  /** Esc asks to leave the setup, as in Advanced Mode. */
  protected override back(): void { this.kit.run('Exit'); }

  protected fill(p: Painter, all: Widget[]): void {
    const { texts } = this.kit.sheets;
    const hw = this.kit.hardware();
    if (this.#fans.length === 0) this.#fans = readFans(this.kit.list().session, texts);
    const parent = new Map<Widget, Widget>();
    for (const w of all) for (const c of w.children) parent.set(c, w);
    const named = (re: RegExp): Widget | undefined => all.find((w) => w.kind === 'label' && re.test(this.english(w)));
    /** The labels that follow a heading in its own group. */
    const after = (heading: Widget | undefined): Widget[] => {
      const group = heading && parent.get(heading);
      const list = group ? [...walk(group.children)].filter((w) => w.kind === 'label') : [];
      return heading ? list.slice(list.indexOf(heading) + 1) : [];
    };

    for (const w of all) if (w.kind === 'button' && w.text) this.#namedButton(p, w);
    const clock = all.find((w) => w.widgetClass === PART.clock);
    if (clock) {
      clock.paint = (q, r) => this.kit.clock(q, r, clock.style, this.focus === 'clock' || q.hovered('clock'));
      this.later(-1, clock, (rect) => ({ id: 'clock', rect, label: 'Date and time', origin: SIMULATED, press: () => this.kit.run('Date and time') }));
    }

    this.#information(hw, after(named(/^Information$/i)));
    const temperature = after(named(/^CPU Temperature$/i)).at(0);
    const degrees = (v: number | undefined): string => (v === undefined ? 'N/A' : `${Math.round(v)}°C`);
    this.#value(temperature, degrees(hw.temperatures['cpu']), 'CPU Temperature');
    const voltage = all.find((w) => w.kind === 'label' && /voltage$/i.test(this.english(w)));
    const right = after(voltage);
    const volts = `${(hw.voltages['vcore'] ?? 0).toFixed(3)} V`;
    // Z890 shows both kinds of cores (tpu-01).
    this.#value(right[0], hw.voltages['vcore'] === undefined ? 'N/A' : voltage && /^P\/E/i.test(this.english(voltage)) ? `${volts} / ${((hw.voltages['vcore'] ?? 0) * 0.9).toFixed(3)} V` : volts, 'CPU Voltage');
    this.#value(right[2], degrees(hw.temperatures['board']), 'Motherboard Temperature');
    const graph = temperature && parent.get(temperature);
    if (graph) {
      const grid = this.kit.tools.assets.of(graph.style, 'normal');
      // The value stands on top of the graph.
      graph.kind = 'panel';
      graph.children.unshift(make('control', EMPTY_STYLE, { paint: (q, r) => {
        const area = { x: r.x, y: r.y, width: graph.style.px(P.width), height: graph.style.px(P.height) };
        if (grid) q.picture(grid, area.x, area.y, { width: area.width, height: area.height });
        this.#temperature(q, area, hw.temperatures['cpu']);
      } }));
    }

    const slots = hw.memory.slots;
    after(named(/^DRAM Status$/i)).forEach((w, i) => {
      const s = slots[i];
      if (s) this.#lines(w, [`${s.label}: ${s.populated ? `${s.manufacturer} ${s.capacityMB}MB ${hw.memory.speedMTs}MHz` : 'N/A'}`]);
    });
    this.#storage(all, hw, after(named(/^Storage Information$/i)), after(named(/^SATA Information$/i)));
    this.#profiles(p, all, hw);
    this.#raid(p, all.find((w) => w.widgetClass === PART.switch), named(/^Intel Rapid Storage/i));
    this.#fanGrid(p, all, parent, hw, named(/^CPU FAN$/i));
    this.#tuning(p, all);
    this.#bootList(p, all, named(/^Boot Priority$/i));
  }

  #value(w: Widget | undefined, text: string, name: string): void {
    if (!w) return;
    w.text = text;
    w.region = { id: `ez:${name}`, role: 'value', label: `${name}: ${text}`, origin: SIMULATED };
  }

  #lines(w: Widget, lines: string[]): void {
    this.captioned(w, lines);
    w.region = { id: `ez-line:${w.widgetId}`, role: 'text', label: lines.join('\n'), origin: SIMULATED };
  }

  #namedButton(p: Painter, w: Widget): void {
    const name = this.english(w);
    // "Switch all" and the tuning button have their own rules below.
    if (/^(switch all|normal)$/i.test(name)) return;
    const bottom = /\((F5|F10|F7|Insert)\)$/i.test(name) || /^search on faq$/i.test(name);
    const id = `button:${w.widgetId}`;
    this.button(p, w, id, bottom ? 9 : /^boot menu/i.test(name) ? 8 : /fan (control|tuning)$/i.test(name) ? 5 : 0, () => this.kit.run(/fan (control|tuning)$/i.test(name) ? 'Qfan Control(F6)' : name));
  }

  #information(hw: HardwareState, [board, cpu, speed, memory]: Widget[]): void {
    const total = hw.memory.slots.reduce((a, s) => a + (s.populated ? s.capacityMB : 0), 0);
    const set = (w: Widget | undefined, text: string): void => { if (w) { w.text = text; w.region = { id: `ez-line:${w.widgetId}`, role: 'text', label: text, origin: SIMULATED }; } };
    set(board, `${this.#boardName}    ${this.t('BIOS Ver.').replace(/\s*%s.*$/, '')} ${hw.board.biosVersion}`);
    set(cpu, hw.cpu.model);
    set(speed, `Speed: ${Math.round(hw.cpu.currentRatio * hw.cpu.bclkMHz)} MHz`);
    set(memory, `Memory: ${total} MB (${hw.memory.generation} ${hw.memory.speedMTs}MHz)`);
  }

  /** The newest value stands at the right edge; the past is not kept. */
  #temperature(p: Painter, r: Rect, value: number | undefined): void {
    const fill = this.kit.tools.assets.picture(PIC.temperature);
    if (value === undefined || !fill) return;
    const height = Math.round((r.height * Math.max(0, Math.min(100, value))) / 100);
    const width = Math.round((MEASURED.temperatureBar * r.width) / 200);
    p.clip({ x: r.x + r.width - width, y: r.y + r.height - height, width, height }, () => p.picture(fill, r.x + r.width - fill.width, r.y + r.height - fill.height));
  }

  /** The list of drives stores no places for its lines. */
  #stack(all: Widget[], lines: Widget[]): void {
    const list = all.find((w) => w.kind === 'panel' && lines[0] !== undefined && w.children.includes(lines[0]));
    if (!list) return;
    const { layout } = this.kit.tools;
    let y = 0;
    for (const w of list.children) {
      w.set = { ...w.set, y };
      y += layout.labelHeight(layout.fontSize(w.style), (w.text ?? '').split('\n').length) + list.style.px(P.gapY);
    }
    // Boards with many ports have more lines than room.
    const view = list.style.px(P.height);
    if (view <= 0 || y <= view) return;
    const s = this.scrollOf('drives', view, y, null);
    list.scroll = s.top;
    list.region = { id: 'drives', role: 'region', label: '' };
    list.handlers = { wheel: (d) => s.by(Math.sign(d) * 21) };
    list.paint = (p, r) => p.rect({ x: r.x + r.width - 9, y: r.y + Math.round((s.top / y) * view), width: 3, height: Math.round((view * view) / y) }, MEASURED.white);
  }

  #storage(all: Widget[], hw: HardwareState, groups: Widget[], ports: Widget[]): void {
    const size = (gb: number): string => (gb > 0 ? `(${gb.toFixed(1)}GB)` : '');
    if (groups.length > 0) {
      const usb = hw.storage.filter((d) => d.kind === 'usb').map((d) => `${d.model} ${size(d.capacityGB)}`);
      const sata = hw.storage.filter((d) => d.kind.startsWith('sata') || d.kind === 'optical').map((d) => `${d.port}: ${d.model} ${size(d.capacityGB)}`);
      const nvme = hw.storage.filter((d) => d.kind === 'nvme').map((d) => `${d.port}: ${d.model} ${size(d.capacityGB)}`);
      const lists = [[this.#raidOn() ? 'RAID:' : 'AHCI:', ...sata], ['NVME:', ...nvme], ['USB:', ...usb]].filter((l) => l.length > 1);
      lists.slice(0, groups.length).forEach((l, i) => this.#lines(groups[i]!, l));
      this.#stack(all, groups);
      return;
    }
    // Older boards: one stored line for each port, "P1: N/A".
    for (const w of ports) {
      const port = /^P(\d+): /.exec(this.english(w))?.[1];
      if (port === undefined) continue;
      const drive = hw.storage.find((d) => d.kind !== 'usb' && d.kind !== 'nvme' && new RegExp(`(^|\\D)${port}$`).test(d.port));
      this.#lines(w, [`P${port}: ${drive ? `${drive.model} ${size(drive.capacityGB)}` : 'N/A'}`]);
    }
    this.#stack(all, ports);
  }

  // ----- memory profile

  /** Newer files hold a group for each kind of profile on the same place; the board shows the one that fits. */
  #profiles(p: Painter, all: Widget[], hw: HardwareState): void {
    const combos = all.filter((w) => w.widgetClass === PART.combo);
    const kindOf = (w: Widget): string => {
      const label = all.slice(0, all.indexOf(w)).reverse().find((x) => x.kind === 'label' && x.text && /^(X\.?M\.?P|D\.?O\.?C\.?P|EXPO|AEMP)/i.test(this.english(x)));
      return label ? this.english(label).replace(/\./g, '').toUpperCase().replace(/^(XMP|DOCP|EXPO|AEMP).*$/, '$1') : '';
    };
    const profiles = hw.memory.profiles.filter((x) => x.kind !== 'JEDEC');
    const wanted = profiles.some((x) => x.kind === 'EXPO') ? ['EXPO', 'DOCP', 'XMP'] : hw.cpu.manufacturer === 'AMD' ? ['DOCP', 'EXPO', 'XMP'] : ['XMP', 'DOCP', ''];
    const chosen = wanted.map((k) => combos.find((c) => kindOf(c) === k)).find((c) => c) ?? combos[0];
    for (const c of combos) {
      const at = all.indexOf(c);
      const before = all.slice(0, at).reverse().find((x) => x.kind === 'label' && x.text && /^(X\.?M\.?P|D\.?O\.?C\.?P|EXPO|AEMP)/i.test(this.english(x)));
      const status = all.slice(at + 1).find((x) => x.kind === 'label');
      if (c !== chosen) { this.hide(c); if (before) this.hide(before); if (status) this.hide(status); continue; }
      const row = this.#find.row(/^ai overclock tuner$/i);
      const on = row?.options?.find((o) => /x\.?m\.?p|d\.?o\.?c\.?p|expo/i.test(o.text));
      const off = row?.options?.find((o) => /^auto$/i.test(o.text.trim())) ?? row?.options?.[0];
      const active = on !== undefined && row?.options?.some((o) => o.value === row.value && /x\.?m\.?p|d\.?o\.?c\.?p|expo/i.test(o.text));
      const names = [{ value: -1, text: this.t('Disabled') }, ...(on ? profiles.map((_, i) => ({ value: i, text: `Profile#${i + 1}` })) : [])];
      const id = 'xmp';
      const state = this.state(p, id);
      const text = active ? names[1]?.text ?? '' : names[0]!.text;
      c.paint = (q, r) => this.kit.rows.field(q, r, c.style, { text, state, caret: false, arrowRight: 4 }, c.style.px(P.contentY));
      if (status) {
        const x = profiles[0];
        this.#value(status, active && x ? `${x.kind} ${hw.memory.generation}-${x.speedMTs} ${x.timings.cl}-${x.timings.rcd}-${x.timings.rp}-${x.timings.ras}-${x.voltage.toFixed(2)}V` : this.t('Disabled'), 'Memory profile');
      }
      const pick = (v: unknown): void => { if (row && on && off) this.actions.set(row, (v as number) < 0 ? off.value : on.value); };
      this.later(3, c, (rect) => ({ id, rect, label: text, role: 'value', ...(row ? { rowKey: row.key } : {}), press: () => this.open(id, rect, names, active ? 0 : -1, pick), step: () => pick(active ? -1 : 0) }));
    }
  }

  // ----- RAID switch

  #raidRow(): PageRow | null { return this.#find.row(/^sata mode( selection)?$/i); }

  #raidOn(): boolean {
    const row = this.#raidRow();
    return row?.options?.some((o) => o.value === row.value && /raid|rst|optane/i.test(o.text)) ?? false;
  }

  #raid(p: Painter, w: Widget | undefined, heading: Widget | undefined): void {
    if (!w) return;
    const row = this.#raidRow();
    if (!row) { this.hide(w); if (heading) this.hide(heading); return; }
    const on = this.#raidOn();
    const id = 'raid';
    const other = row.options?.find((o) => /raid|rst|optane/i.test(o.text) !== on);
    const state = this.state(p, id, !other);
    w.paint = (q, r) => this.kit.rows.switch(q, r, w.style, on, state, [this.t('On'), this.t('Off')]);
    const turn = (): void => { if (other) this.actions.set(row, other.value); };
    if (other) this.later(4, w, (rect) => ({ id, rect, label: on ? 'On' : 'Off', role: 'value', rowKey: row.key, press: turn, step: turn }));
  }

  // ----- fans

  #fanGrid(p: Painter, all: Widget[], parent: Map<Widget, Widget>, hw: HardwareState, heading: Widget | undefined): void {
    const title = all.findIndex((w) => w.kind === 'label' && /^FAN Profile$/i.test(this.english(w)));
    const grid = all.find((w, i) => i > title && w.kind === 'flow' && w.children.length === 0);
    const outer = grid && parent.get(grid);
    const frame = grid?.style.has(P.height) && grid.style.px(P.height) > 0 ? grid : outer;
    const next = this.#cells.filter((s) => grid?.style.id !== undefined && s.id > grid.style.id && s.id < grid.style.id + 8);
    const cell = next.find((s) => !s.has(P.fontSize));
    const icon = next.find((s) => cell !== undefined && s.id > cell.id && !s.has(P.fontSize));
    const label = next.find((s) => s.has(P.fontSize));
    if (grid && frame && cell && icon && label) {
      const tall = icon.px(P.width) > 31;
      const line = tall ? MEASURED.fanLineLarge : MEASURED.fanLine;
      grid.children = this.#fans.slice(0, 32).map((fan, i) => {
        const header = headerOf(hw, fan);
        const rpm = header?.connected ? `${header.rpm} RPM` : 'N/A';
        const id = `fan:${i}`;
        const x = icon.px(P.width) + Math.max(2, cell.px(P.gapX));
        const w = make('panel', cell, {
          region: { id: `${id}:cell`, role: 'region', label: `${fan.name}: ${rpm}`, origin: SIMULATED },
          children: [
            make('control', icon, { set: { x: 0, y: 0 }, paint: (q, r) => this.#fanPicture(q, r, icon, fan, header?.connected ?? false, tall) }),
            make('label', label, { text: fan.name, set: { x, y: 0, ...(this.focus === id ? { colour: MEASURED.curve } : {}) } }),
            make('label', label, { text: rpm, set: { x, y: line, colour: header?.connected ? MEASURED.white : MEASURED.grey } }),
          ],
        });
        this.later(4.5 + i / 1000, w, (rect) => ({ id, rect, label: `${fan.name}: ${rpm}`, press: () => { this.#fan = i; } }));
        return w;
      });
      this.#scrollFans(grid, frame, cell);
    }
    const fan = this.#fans[this.#fan];
    if (heading && fan && this.#fan > 0) heading.text = fan.name;
    const plot = all.find((w) => w.widgetClass === PART.graph && w.style.has(E.padX));
    if (plot && fan) plot.paint = (q, r) => this.#curve(q, r, plot.style, this.#points(fan));
  }

  #scrollFans(grid: Widget, frame: Widget, cell: Style): void {
    const columns = Math.max(1, Math.floor(grid.style.px(P.width) / Math.max(1, cell.px(P.width))));
    const step = cell.px(P.height) + grid.style.px(P.gapY);
    const total = Math.ceil(grid.children.length / columns) * step;
    const view = frame.style.px(P.height);
    const most = Math.max(0, total - view);
    const focused = /^fan:(\d+)$/.exec(this.focus);
    if (focused) {
      const top = Math.floor(Number(focused[1]) / columns) * step;
      this.#scroll = Math.max(top + step - view, Math.min(top, this.#scroll));
    }
    this.#scroll = Math.max(0, Math.min(most, this.#scroll));
    frame.scroll = this.#scroll;
    if (most === 0) return;
    frame.region = { id: 'fans', role: 'region', label: 'Fans' };
    frame.handlers = { wheel: (d) => { this.#scroll += Math.sign(d) * step; this.actions.redraw(); } };
    // The white bar at the right edge of tpu-82.
    frame.paint = (p, r) => p.rect({ x: r.x + r.width - 9, y: r.y + Math.round((this.#scroll / total) * view), width: 3, height: Math.round((view / total) * view) }, MEASURED.white);
  }

  #fanPicture(p: Painter, r: Rect, s: Style, fan: BoardFan, turning: boolean, tall: boolean): void {
    const set = tall ? PIC.large : PIC.small;
    const { assets } = this.kit.tools;
    const pump = tall && /PUMP/i.test(fan.name) ? assets.picture(PIC.pumpLarge) : null;
    const own = turning ? s.num(E.fanTurning) : s.num(E.fanStill);
    const pic = pump ?? assets.picture(own ?? (turning ? set.turning[0] : set.still));
    if (pic) p.picture(pic, r.x, r.y, { width: r.width, height: r.height });
  }

  #points(fan: BoardFan): CurvePoint[] {
    const { session } = this.kit.list();
    const value = (key: string): number => Number(session.getValue(key) ?? 0);
    const stored = fan.points.map((x) => ({ t: value(x.t[0]!.key), duty: value(x.duty[0]!.key) }));
    const own = fan.profile && session.getValue(fan.profile.row.key);
    const name = (['standard', 'silent', 'turbo', 'full'] as const).find((k) => fan.profile?.values[k] !== undefined && fan.profile.values[k] === own);
    return name ? profileCurve(name, stored, fan.curves) : stored;
  }

  #curve(p: Painter, r: Rect, s: Style, points: CurvePoint[]): void {
    const first = points[0];
    const last = points.at(-1);
    if (!first || !last) return;
    const x0 = r.x + s.px(E.padX);
    const y0 = r.y + s.px(E.padY);
    const width = r.width - 2 * s.px(E.padX);
    const height = r.height - 2 * s.px(E.padY);
    const at = (t: number, duty: number): { x: number; y: number } => ({ x: x0 + (t / 100) * width, y: y0 + height - (duty / 100) * height });
    p.polyline([at(0, 0), at(0, first.duty), ...points.map((c) => at(c.t, c.duty)), at(100, last.duty)], MEASURED.curve, 1);
    p.region({ id: 'ez-curve', role: 'picture', rect: r, label: points.map((c) => `${c.t} °C ${c.duty} %`).join(', '), origin: { tag: 'inferred', rule: 'asus-fan-profile-curve' } });
  }

  // ----- EZ System Tuning, AI Overclocking

  #tuning(p: Painter, all: Widget[]): void {
    const gauges = all.filter((w) => w.widgetClass === PART.gauge).sort((a, b) => b.style.px(P.width) - a.style.px(P.width));
    const gauge = gauges[0];
    if (!gauge) return;
    const { assets } = this.kit.tools;
    const { texts } = this.kit.sheets;
    const ai = all.some((w) => /^AI Overclocking$/i.test(this.english(w)));
    const ratio = ai ? this.#find.row(/^(cpu core ratio|performance core ratio)$/i) : null;
    const optimized = ratio?.options?.find((o) => /^AI Optimi[sz]ed$/i.test(o.text.trim()));
    if (ai) this.#mode = optimized && ratio?.value === optimized.value ? 'ai' : 'normal';
    const modes: [Mode, string][] = ai ? [['normal', 'Normal'], ...(optimized ? [['ai', 'AI Optimized'] as [Mode, string]] : [])]
      : [['saving', 'Power Saving'], ['normal', 'Normal'], ['optimal', 'ASUS Optimal']];
    const names = modes.filter(([, t]) => t === 'Normal' || texts.idOf(t) !== null || ai);
    const at = Math.max(0, names.findIndex(([m]) => m === this.#mode));
    const stored = gauge.style.px(P.picture);
    // The gauges stand side by side in the pack. Files from 2018 on have a second red one for AI, and green at the end.
    // The large screen has a set of its own, green first, although the page still names the small one (tpu-01).
    const small = assets.picture(PIC.gauge) ?? assets.picture(stored);
    const tall = gauge.style.px(P.width) > 200 && assets.picture(PIC.gaugeLarge)?.width === gauge.style.px(P.width);
    const greenFirst = tall || (small?.width ?? 0) < 100;
    const base = tall ? PIC.gaugeLarge : PIC.gauge;
    const number = base + { saving: greenFirst ? 0 : 4, normal: greenFirst ? 1 : 0, optimal: greenFirst ? 2 : 1, ai: tall ? 3 : greenFirst ? 2 : 2 }[this.#mode];
    const pic = assets.picture(number) ?? small;
    // Three bars beside the gauge of the older pages: quiet, performance, energy saving.
    const bars = gauges[1];
    if (bars) { const b = assets.picture(bars.style.px(P.picture) + { saving: 0, normal: 1, optimal: 2, ai: 2 }[this.#mode]); if (b) bars.paint = (q, r) => q.picture(b, r.x, r.y); }
    if (pic) {
      gauge.paint = (q, r) => q.picture(pic, r.x, r.y);
      gauge.region = { id: 'ez-gauge', role: 'picture', label: names[at]?.[1] ?? 'Normal', origin: number === stored ? { tag: 'extracted' } : { tag: 'inferred', rule: 'asus-ez-tuning-picture' } };
    }
    const go = (to: number): void => {
      const next = names[(to + names.length) % names.length];
      if (!next) return;
      this.#mode = next[0];
      if (!ai || !ratio) return;
      const auto = ratio.options?.find((o) => /^auto$/i.test(o.text.trim()));
      if (next[0] === 'ai' && optimized) this.actions.set(ratio, optimized.value);
      else if (auto) this.actions.set(ratio, auto.value);
    };
    // Around the gauge: the name between two arrows. All three are stored without a text.
    const buttons = all.slice(all.indexOf(gauge)).filter((w) => w.kind === 'button' && !w.text).slice(0, 3);
    const name = buttons.find((w) => w.style.px(P.width) > 60);
    const arrows = buttons.filter((w) => w !== name);
    if (name) { name.text = this.t(names[at]?.[1] ?? 'Normal'); this.button(p, name, 'tuning', 6.1, () => go(at + 1)); }
    arrows.forEach((w, i) => this.button(p, w, i === 0 ? 'tuning-previous' : 'tuning-next', i === 0 ? 6 : 6.2, () => go(at + (i === 0 ? -1 : 1))));
  }

  // ----- boot priority

  #bootList(p: Painter, all: Widget[], heading: Widget | undefined): void {
    const list = heading && all.slice(all.indexOf(heading)).find((w) => w.kind === 'column' && w.children.length === 0);
    const every = all.find((w) => w.kind === 'button' && /^switch all$/i.test(this.english(w)));
    if (every) this.button(p, every, 'switch-all', 6.5, () => this.kit.missing(plainText(every.text ?? 'Switch all')));
    if (!list || this.#boot.length === 0) return;
    const order = this.#find.bootOrder();
    const pitch = this.#boot[0]!.px(P.height) + list.style.px(P.childGap);
    const room = Math.max(1, Math.floor((list.style.px(P.height) + list.style.px(P.childGap)) / pitch));
    const focused = Number(/^boot:(\d+)$/.exec(this.focus)?.[1] ?? 0);
    const first = Math.max(0, Math.min(order.length - room, focused - room + 1));
    let top = 0;
    list.children = order.slice(first, first + room).map((b, n) => {
      const i = first + n;
      const id = `boot:${i}`;
      const style = this.#bootStyle(b.text);
      const state = this.state(p, id);
      const w = make('control', style, { paint: (q, r) => {
        if (i === first) top = r.y;
        const { assets, layout, rules } = this.kit.tools;
        const pic = assets.of(style, state);
        if (pic) q.picture(pic, r.x, r.y, { width: r.width, height: r.height });
        const font = assets.font(style);
        if (!font) return;
        const size = layout.fontSize(style);
        // Two lines at most, clear of the dots at the lower right (hwj-01).
        const left = style.px(P.innerPad);
        const lines = wrapText(b.text, font, r.width - left - Math.round(left / 2)).slice(0, 2).map((l) => l.text);
        const step = layout.lineStep(size);
        const y = r.y + Math.round((r.height - lines.length * step) / 2);
        lines.forEach((line, k) => q.text(font, cutText(line, font, r.width - left - 8, ''), r.x + left, y + k * step + rules.ascent(size), style.num(P.colour) ?? MEASURED.white));
      } });
      const move = (to: number): void => { if (to < 0 || to >= order.length || to === i) return; this.#find.moveBoot(i, to); this.focus = `boot:${to}`; };
      this.later(7 + i / 1000, w, (rect) => {
        p.region({ id: `${id}:place`, role: 'region', rect, label: `Boot ${i + 1}` });
        return { id, rect, label: b.text, role: 'row', rowKey: b.row.key, press: () => {}, step: (d) => move(i - d), 
          drag: (_x: number, y: number) => {
            const from = this.#held ?? i;
            const to = Math.max(0, Math.min(order.length - 1, first + Math.floor((y - top) / pitch)));
            if (to !== from) { this.#find.moveBoot(from, to); this.focus = `boot:${to}`; }
            this.#held = to;
          },
          release: () => { this.#held = null; } };
      });
      return w;
    });
  }

  /** Icon by the kind of device. The entries lie in the pack as optical, disk, USB, wireless, floppy, network, unknown. */
  #bootStyle(text: string): Style {
    const seven = this.#boot.filter((s, i, all) => all.findIndex((x) => x.px(P.picture) === s.px(P.picture)) === i);
    const usb = /usb|flash|datatraveler|cruzer|ultra fit|^uefi: (?!os)/i.test(text) && !/manager/i.test(text);
    const at = /dvd|cd-?rom|optical/i.test(text) ? 0 : usb ? 2 : /network|pxe|ipv[46]|lan/i.test(text) ? 5 : 1;
    return seven[at] ?? seven[0]!;
  }
}
