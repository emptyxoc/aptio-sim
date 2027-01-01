import type { FormRef, KeyInput, LayoutPage, Origin, PackContext, PageRow, Rect } from '@aptio/contracts';
import type { Painter, Picture, SetupController, TextFont } from '@aptio/renderer';
import { cutText } from '@aptio/renderer';
import type { PaintTools, Style, Widget } from '../asus/interpreter/index.ts';
import { M, P, arrange, make, paintAll, walk } from '../asus/interpreter/index.ts';
import type { ProgramTexts } from '../asus/sheets.ts';
import { FlashRun, flashDate } from '../gigabyte-windows/flash.ts';
import type { FanPlaces, Point } from '../msi-click5/fans.ts';
import { HiddenSettings, isOn, nearest, optionText, pointsOf, sensorOf, speedOf } from '../msi-click5/fans.ts';
import type { SetupExtras } from '../shared/extras.ts';
import { favouriteRows, memoryOf, toggleFavourite } from '../shared/memory.ts';

export type WindowName = 'favorites' | 'monitor' | 'flash' | 'profile' | 'cpu' | 'memory' | 'log';
/** Root styles of the windows, the same in X870 and Z890. */
const ROOTS: Record<WindowName, number> = { favorites: 0x60a000, monitor: 0x6a000, flash: 0x607000, profile: 0x609000, cpu: 0x606000, memory: 0x606000, log: 0x604000 };

/** The image has the rows and their styles; which stands where was not read from the code. */
const ROWS: Origin = { tag: 'inferred', rule: 'clickx-window-rows-by-style-size' };
const SHOWN: Origin = { tag: 'simulated' };
const WHITE = 0xffffffff;
const LINE = 0x40ffffff;

export interface WindowHost {
  ctx: PackContext;
  tools: PaintTools;
  texts: ProgramTexts;
  extras: SetupExtras;
  layouts: readonly LayoutPage[];
  controller(): SetupController;
  tree(layout: LayoutPage): Widget[];
  style(id: number): Style;
  /** Pictures for "on" and "off". */
  check(on: boolean): Picture | null;
  /** A line of the setup list. */
  row(row: PageRow, focused: boolean): Widget;
}

const mhz = (n: number): string => `${n.toFixed(2)} MHz`;
const two = (n: number): string => String(n).padStart(2, '0');

/** The full-screen windows of Click BIOS X, drawn from their own widget trees. Nothing is read from or written to a real drive. */
export class MsiWindows {
  readonly #host: WindowHost;
  readonly #settings: HiddenSettings;
  readonly #known = new Map<number, LayoutPage | null>();
  name: WindowName | null = null;
  #fans: FanPlaces[] = [];
  #fan = 0;
  readonly #before = new Map<string, { row: PageRow; value: PageRow['value'] }>();
  #flash = new FlashRun();
  #file = false;
  #profile: 'load' | 'save' = 'load';

  constructor(host: WindowHost) {
    this.#host = host;
    this.#settings = new HiddenSettings(host.ctx.session);
  }

  has(name: WindowName): boolean { return this.#layout(ROOTS[name]) !== null; }

  open(name: WindowName, mode: 'load' | 'save' = 'load'): boolean {
    if (!this.has(name)) return false;
    this.name = name;
    this.#profile = mode;
    if (name === 'monitor') {
      this.#fans = this.#settings.fans();
      this.#before.clear();
      for (const row of this.#fanRows()) this.#before.set(row.key, { row, value: row.value });
    }
    if (name === 'flash') { this.#flash = new FlashRun(); this.#file = false; }
    this.#host.ctx.requestRedraw();
    return true;
  }

  close(): void {
    if (this.#flash.running) return;
    this.name = null;
    this.#host.controller().refresh();
    this.#host.ctx.requestRedraw();
  }

  key(input: KeyInput): boolean {
    if (this.#flash.running) return true;
    const k = input.key.toLowerCase();
    if (k === 'escape') { this.close(); return true; }
    if (k === 'f12' || k === 'f1') return false;
    if (this.name === 'monitor') {
      if (k === 'arrowdown' || k === 'arrowup') this.#fan = Math.max(0, Math.min(this.#fans.length - 1, this.#fan + (k === 'arrowdown' ? 1 : -1)));
      else if (k === 'f') this.#full();
      else if (k === 'd') this.#defaults();
      else if (k === 'c') this.#cancel();
    } else if (this.name === 'profile') {
      if (k === 'f8') this.#profile = 'load';
      else if (k === 'f9') this.#profile = 'save';
      else if (/^[1-6]$/.test(k)) this.#useProfile(Number(k));
    } else if (this.name === 'cpu' || this.name === 'memory') {
      if (this.name === 'memory' && /^[1-6]$/.test(k)) this.#memoryPage = Number(k) - 1;
      else if (/^arrow(left|right)$|^tab$/.test(k)) this.name = this.name === 'cpu' ? 'memory' : 'cpu';
    } else if (this.name === 'flash') {
      if (k === 'arrowdown' || k === 'arrowup') this.#file = true;
      else if (k === 'enter') this.#startFlash();
    } else if (this.name === 'favorites') this.#favoriteKey(k);
    else if (k === 'enter') this.close();
    this.#host.ctx.requestRedraw();
    return true;
  }

  draw(p: Painter, timeMs: number): void {
    const { name } = this;
    const layout = name && this.#layout(ROOTS[name]);
    if (!name || !layout) return;
    const root = this.#host.tree(layout).find((w) => w.style.id === ROOTS[name]);
    if (!root) return;
    const at = new Map([...walk([root])].map((w) => [w.widgetId, w]));
    p.clear(0xff000000);
    p.region({ id: 'window', role: 'dialog', rect: { x: 0, y: 0, ...this.#host.ctx.size }, label: name, ...(root.origin ? { origin: root.origin } : {}) }, { click: (b) => { if (b === 2) this.close(); } });
    if (name === 'monitor') this.#monitor(at);
    else if (name === 'flash') this.#mflash(at, root, timeMs);
    else if (name === 'profile') this.#profiles(at);
    else if (name === 'log') this.#log(at);
    else if (name === 'favorites') this.#favorites(at);
    else this.#core(at, name);
    for (const w of walk([root])) {
      if (w.kind !== 'button' || w.region) continue;
      // The picture 50h of every window is its cross.
      if (/-0050-/.test(w.style.guid(P.pictureFile) ?? '')) this.#button(w, 'close', 'Close', () => this.close());
    }
    paintAll(p, [arrange(root, 0, 0, this.#host.ctx.size.width, this.#host.tools.layout)], this.#host.tools);
  }

  // ----- parts

  #layout(root: number): LayoutPage | null {
    let found = this.#known.get(root);
    if (found === undefined) this.#known.set(root, found = this.#host.layouts.find((l) => l.role !== 'templates' && this.#host.tree(l).some((w) => w.style.id === root)) ?? null);
    return found;
  }

  /** The styles write pictures as group and number. */
  #picture(group: number, index: number): Picture | null {
    const hex = (n: number): string => n.toString(16).toUpperCase().padStart(4, '0');
    return this.#host.tools.assets.file(`004D5349-${hex(group)}-${hex(index)}-55AA-55AA55AA55AA`) ?? null;
  }

  #t(english: string): string { return (this.#host.texts.find(english) ?? english).trim(); }

  #button(w: Widget | undefined, id: string, label: string, press: () => void, origin?: Origin): void {
    if (!w) return;
    w.region = { id: `win:${id}`, role: 'button', label: w.text?.trim() || label, ...(origin ? { origin } : {}) };
    w.handlers = { click: (b) => { if (b === 2) this.close(); else { press(); this.#host.ctx.requestRedraw(); } }, cursor: 'pointer' };
  }

  #label(id: number, text: string, more: Partial<Widget> = {}): Widget { return make('label', this.#host.style(id), { text, ...more }); }

  #print(p: Painter, s: Style, text: string, r: Rect, align: 'left' | 'centre' | 'right' = 'left', colour?: number): void {
    const { assets, rules } = this.#host.tools;
    const size = s.px(P.fontSize) || 16;
    const font: TextFont | null = assets.font(s);
    if (!font) return;
    const cut = cutText(text, font, r.width);
    const x = align === 'left' ? r.x : align === 'right' ? r.x + r.width - font.width(cut) : r.x + ((r.width - font.width(cut)) >> 1);
    p.text(font, cut, x, r.y + Math.round((r.height - size) / 2) + rules.ascent(size), colour ?? s.num(P.colour) ?? WHITE);
  }

  /** Changes a setting of a hidden form, by the same rules as on a page. */
  #set(row: PageRow, value: PageRow['value']): void {
    const r = this.#host.ctx.session.setValue(row.key, value as never);
    if (!r.ok) this.#host.controller().refuse(r.reason);
    this.#host.ctx.requestRedraw();
  }

  // ----- Hardware Monitor

  #fanRows(): PageRow[] {
    return this.#fans.flatMap((f) => [f.smart, f.type, f.source, f.up, f.down, f.fixed, ...f.levels.flatMap((l) => [l.t, l.duty])]).flatMap((x) => this.#settings.row(x) ?? []);
  }
  /** For many settings at once: what cannot be changed now stays, without a message for each. */
  #put(key: string, value: PageRow['value']): void {
    const row = this.#fanRows().find((r) => r.key === key);
    if (row && !row.grayed && row.value !== value) this.#host.ctx.session.setValue(key, value as never);
    this.#host.ctx.requestRedraw();
  }
  #full(): void {
    for (const f of this.#fans) for (const l of f.levels) { const row = this.#settings.row(l.duty); if (row) this.#put(row.key, nearest(row, 100)); }
  }
  #defaults(): void {
    for (const row of this.#fanRows()) { const v = row.question?.defaults.standard; if (v !== undefined && v !== null) this.#put(row.key, v); }
  }
  #cancel(): void { for (const [key, { value }] of this.#before) this.#put(key, value); }

  #monitor(at: Map<number, Widget>): void {
    const { ctx } = this.#host;
    const hw = ctx.hardware.get();
    const text = (id: number, value: string): void => { const w = at.get(id); if (w) w.text = value; };
    const fan = this.#fans[this.#fan] ?? null;

    const list = at.get(0x5a034);
    if (list) {
      list.children = this.#fans.map((f, i) => {
        const { rpm } = speedOf(f, this.#settings, hw);
        const chosen = i === this.#fan;
        return make('panel', this.#host.style(0x6a02d), {
          region: { id: `win:fan:${i}`, role: 'button', label: `${f.name} ${rpm} RPM`, focused: chosen, origin: ROWS },
          handlers: { click: () => { this.#fan = i; ctx.requestRedraw(); }, cursor: 'pointer' },
          paint: (p, r) => {
            const pic = chosen ? this.#picture(0x98, 0xd) : null;
            if (pic) p.picture(pic, r.x, r.y);
            // Written here because the arrow lies behind the text.
            for (const [id, value] of [[0x6a02f, f.name], [0x6a030, optionText(this.#settings.row(f.type))], [0x6a032, `${rpm} RPM`]] as const) {
              const s = this.#host.style(id);
              const place = { x: r.x + s.px(P.x), y: r.y + s.px(P.y), width: s.px(P.width), height: s.px(P.height) };
              this.#print(p, s, value, place, 'left', chosen ? WHITE : undefined);
              if (id === 0x6a032) p.mask(place);
            }
          },
        });
      });
    }

    const panel = at.get(0x5a000);
    if (panel && fan) panel.children.push(...this.#fanSettings(fan));
    const graph = at.get(0x5a01a);
    // The stored places of the seven points are only examples.
    if (graph) { graph.children = []; graph.kind = 'control'; if (fan) graph.paint = (p, r) => this.#graph(p, r, fan); }
    const scale = (id: number, row: number, values: number[]): void => {
      const w = at.get(id);
      if (w) w.children = values.map((v) => this.#label(row, String(v)));
    };
    scale(0x5a025, 0x6a01f, Array.from({ length: 11 }, (_x, i) => 100 - 10 * i));
    scale(0x5a027, 0x6a021, Array.from({ length: 11 }, (_x, i) => 15000 - 1500 * i));

    const names = (this.#fans.map((f) => this.#settings.row(f.source)).find((r) => r?.options?.length)?.options ?? []).map((o) => o.text.trim()).filter((n) => n !== '');
    const pair = (row: number, name: number, value: number, a: string, b: string): Widget => {
      const line = make('panel', this.#host.style(row), { children: [this.#label(name, a)] });
      const s = this.#host.style(value);
      line.children.push(make('label', s, { text: b, set: { x: s.px(P.x) || this.#host.style(name).px(P.width) + 20 }, region: { id: `win:reading:${a}`, role: 'text', label: `${a} ${b}`, origin: SHOWN } }));
      return line;
    };
    const temperatures = at.get(0x5a02b);
    if (temperatures) temperatures.children = names.slice(0, 7).map((n) => { const c = sensorOf(n, hw); return pair(0x6a025, 0x6a026, 0x6a027, n, `${c}°C/${Math.round(c * 1.8 + 32)}°F`); });
    const volts = at.get(0x5a030);
    const rails: [string, string][] = [['CPU Core', 'vcore'], ['CPU NB/SOC', 'soc'], ['CPU SA', 'vccsa'], ['CPU VDDIO', 'vddio'], ['DRAM', 'dram'], ['System 12V', '12v'], ['System 5V', '5v'], ['System 3.3V', '3v3']];
    if (volts) volts.children = rails.flatMap(([n, id]) => (hw.voltages[id] === undefined ? [] : [pair(0x6a029, 0x6a02a, 0x6a02b, n, `${hw.voltages[id].toFixed(3)} V`)]));

    text(0x5a029, '°C');
    this.#button(at.get(0x5a00c), 'full', 'All Set FullSpeed(F)', () => this.#full());
    this.#button(at.get(0x5a00d), 'default', 'All Set Default(D)', () => this.#defaults());
    this.#button(at.get(0x5a00e), 'cancel', 'All Set Cancel(C)', () => this.#cancel());
    const say = (title: string, body: string): void => this.#host.controller().message({ title, text: body, buttons: [{ id: 'ok', label: this.#t('Ok') }] });
    this.#button(at.get(0x5a007), 'about', 'About', () => say(this.#t('ABOUT'), this.#host.texts.get(this.#host.texts.search(/^Copyright .*Micro-Star/)[0] ?? -1) ?? ''));
    this.#button(at.get(0x5a008), 'help', 'Help', () => say(this.#t('HELP'), [this.#t('You can set CPU target temperature and set Fan duty cycle.'), '', ...[['ESC', 'Exit'], ['(F)key', 'All set full speed'], ['(D)key', 'All set default'], ['(C)key', 'All set cancel']].map(([k, v]) => `${this.#t(k!)}  ${this.#t(v!)}`)].join('\n')));
    const warning = this.#settings.row(this.#settings.find(/^fan fail warning(?: control| notification)?$/i));
    const bell = at.get(0x5a00a);
    if (bell && warning) this.#button(bell, 'warning', warning.prompt, () => this.#toggle(warning), warning.origin);
    else if (bell) this.#button(bell, 'warning', 'Fan Fail Warning Notification', () => this.#host.ctx.request({ type: 'blocked-function', name: 'Fan Fail Warning Notification', reason: 'not-drawn' }));
  }

  #toggle(row: PageRow): void {
    const on = isOn(row);
    const other = row.kind === 'checkbox' ? !on : row.options?.find((o) => isOn({ ...row, value: o.value }) !== on)?.value;
    if (other !== undefined) this.#set(row, other as PageRow['value']);
  }

  /** Left: the switch and four lists. Right of them: one line for each point, in the colour of its dot. */
  #fanSettings(fan: FanPlaces): Widget[] {
    const style = (id: number): Style => this.#host.style(id);
    const area = style(0x6a035);
    const left = style(0x6a036);
    const right = style(0x6a037);
    const x = area.px(P.x) + left.px(P.x);
    let y = area.px(P.y) + left.px(P.y);
    const out: Widget[] = [];
    const smart = this.#settings.row(fan.smart);
    const on = isOn(smart);
    if (smart) {
      const label = this.#t('Smart Fan Mode');
      out.push(make('control', style(0x6a03a), {
        set: { x, y }, region: { id: 'win:smart', role: 'value', label: `${label} ${on ? 'on' : 'off'}`, rowKey: smart.key, origin: smart.origin },
        handlers: { click: () => this.#toggle(smart), cursor: 'pointer' },
        paint: (p, r) => {
          const s = style(0x6a03f);
          this.#print(p, s, label, { x: r.x + s.px(P.x), y: r.y, width: s.px(P.width), height: r.height });
          const pic = this.#host.check(on);
          if (pic) p.picture(pic, r.x + style(0x6a03e).px(P.x), r.y + ((r.height - pic.height) >> 1));
        },
      }));
      y += 54;
    }
    for (const [name, place] of [['Fan Type', fan.type], ['Temperature Source', fan.source], ['Step Up Time', fan.up], ['Step Down Time', fan.down]] as const) {
      const row = this.#settings.row(place);
      if (!row) continue;
      out.push(this.#label(0x6a046, name, { set: { x, y } }));
      const s = style(0x6a045);
      out.push(make('control', s, {
        set: { x, y: y + 36 },
        region: { id: `win:set:${name}`, role: 'value', label: `${name} ${optionText(row)}`, rowKey: row.key, origin: row.origin },
        handlers: { click: () => this.#host.controller().choose(row.prompt.trim(), row.options ?? [], row.value, (v) => this.#set(row, v as PageRow['value'])), cursor: 'pointer' },
        paint: (p, r) => {
          const back = this.#host.tools.assets.of(s, 'normal');
          if (back) p.picture(back, r.x, r.y, { width: r.width, height: r.height }); else p.frame(r, LINE);
          const arrow = this.#host.tools.assets.file(s.guid(M.iconFile) ?? '');
          if (arrow) p.picture(arrow, r.x + r.width - 6 - arrow.width, r.y + ((r.height - arrow.height) >> 1));
          this.#print(p, s, optionText(row), { x: r.x + 10, y: r.y, width: r.width - 46, height: r.height });
        },
      }));
      y += 80;
    }
    if (!on) return out;
    const rows = area.px(P.x) + right.px(P.x);
    pointsOf(fan, this.#settings).slice(0, 7).forEach((q, i) => {
      const top = area.px(P.y) + left.px(P.y) + 46 * i;
      const badge = style(0x6a054 + i);
      const cell = (what: 't' | 'duty', s: Style, dx: number, value: string, unit: string): Widget => {
        const row = this.#settings.row(fan.levels[i]?.[what]);
        const step = (by: number): void => { this.#move(fan, i, q.t + (what === 't' ? by : 0), q.duty + (what === 'duty' ? by : 0)); };
        return make('control', s, {
          set: { x: rows + dx, y: top }, region: { id: `win:${what}:${i}`, role: 'value', label: `${value} ${unit}`, ...(row ? { rowKey: row.key } : {}), origin: row?.origin ?? ROWS },
          handlers: {
            click: () => { if (row) this.#host.controller().askText(row.prompt.trim(), value, 5, (v) => { const n = Number.parseFloat(String(v)); if (Number.isFinite(n)) this.#move(fan, i, what === 't' ? n : q.t, what === 'duty' ? n : q.duty); }); },
            wheel: (d) => step(-Math.sign(d)), cursor: 'text',
          },
          paint: (p, r) => {
            p.rect(r, s.num(P.background) ?? 0xff444444);
            this.#print(p, s, value, r, 'centre');
            this.#print(p, style(0x6a05c), unit, { x: r.x + r.width + 8, y: r.y, width: 39, height: r.height });
          },
        });
      };
      out.push(cell('t', badge, 0, String(Math.round(q.t)), '°C'), cell('duty', style(0x6a053), 200, String(q.duty), '%'));
    });
    return out;
  }

  /** Temperature across, speed upwards, as in the older monitor windows of MSI. */
  #graph(p: Painter, r: Rect, fan: FanPlaces): void {
    const hw = this.#host.ctx.hardware.get();
    for (let i = 0; i <= 10; i++) {
      p.rect({ x: r.x, y: Math.round(r.y + r.height * i / 10), width: r.width, height: 1 }, LINE);
      p.rect({ x: Math.round(r.x + r.width * i / 10), y: r.y, width: 1, height: r.height }, LINE);
    }
    const on = isOn(this.#settings.row(fan.smart));
    const points = on ? pointsOf(fan, this.#settings) : [];
    const place = (q: Pick<Point, 't' | 'duty'>): { x: number; y: number } => ({ x: r.x + r.width * q.t / 100, y: r.y + r.height * (1 - q.duty / 100) });
    const colour = (i: number): number => this.#host.style(0x6a054 + Math.min(6, i)).num(P.background) ?? WHITE;
    const now = speedOf(fan, this.#settings, hw);
    const green = 0xffd3e736;
    if (points.length === 0) p.rect({ x: r.x, y: Math.round(place({ t: 0, duty: now.duty }).y), width: r.width, height: 2 }, green);
    points.forEach((q, i) => { if (i > 0) p.polyline([place(points[i - 1]!), place(q)], colour(i), 2); });
    points.forEach((q, i) => {
      const { x, y } = place(q);
      const id = `win:point:${i}`;
      const dot = this.#picture(0x98, 1 + Math.min(6, i));
      if (dot) p.picture(dot, Math.round(x - dot.width / 2), Math.round(y - dot.height / 2)); else p.circle(x, y, 10, colour(i));
      const row = this.#settings.row(fan.levels[i]?.duty);
      p.region({ id, role: 'value', rect: { x: x - 14, y: y - 14, width: 28, height: 28 }, label: `${q.t}°C ${q.duty}%`, origin: row?.origin ?? ROWS, ...(row ? { rowKey: row.key } : {}) }, {
        drag: (px, py) => this.#move(fan, i, (px - r.x) * 100 / r.width, 100 - (py - r.y) * 100 / r.height), cursor: 'pointer',
      });
    });
    const here = place({ t: sensorOf(optionText(this.#settings.row(fan.source)) || 'CPU', hw), duty: now.duty });
    p.rect({ x: Math.round(here.x), y: r.y, width: 1, height: r.height }, green);
    p.mask({ x: Math.round(here.x) - 6, y: r.y, width: 12, height: r.height });
  }

  /** Points stay in order, inside the limits the board gives them. */
  #move(fan: FanPlaces, i: number, t: number, duty: number): void {
    const points = pointsOf(fan, this.#settings);
    const temperature = this.#settings.row(fan.levels[i]?.t);
    const speed = this.#settings.row(fan.levels[i]?.duty);
    if (temperature) this.#set(temperature, nearest(temperature, Math.min(points[i + 1]?.t ?? 100, Math.max(points[i - 1]?.t ?? 0, t))));
    if (speed) this.#set(speed, nearest(speed, Math.min(points[i + 1]?.duty ?? 100, Math.max(points[i - 1]?.duty ?? 0, duty))));
  }

  // ----- M-Flash

  /** "MAG X870 TOMAHAWK WIFI (MS-7E51)", "1.A94" -> "E7E51AMS.1A94", the way MSI names its files. */
  #fileName(): string {
    const { identity, hardware } = this.#host.ctx;
    const number = /MS-([0-9A-Z]{4})/i.exec(identity.board.value ?? '')?.[1] ?? '0000';
    return `E${number}${hardware.get().cpu.manufacturer === 'AMD' ? 'AMS' : 'IMS'}.${(identity.biosVersion.value ?? '').replace(/[^0-9A-Z]/gi, '')}`;
  }

  #startFlash(): void {
    if (!this.#file) { this.#file = true; return; }
    this.#host.controller().ask('M-Flash', `${this.#t('Update BIOS')}\n${this.#fileName()}`, () => { this.#flash.choose('update'); this.#flash.take(); this.#flash.start(); this.#host.ctx.requestRedraw(); });
  }

  #mflash(at: Map<number, Widget>, root: Widget, timeMs: number): void {
    const { ctx } = this.#host;
    const hw = ctx.hardware.get();
    const run = this.#flash;
    run.tick(timeMs);
    const text = (id: number, value: string): void => { const w = at.get(id); if (w) w.text = value; };
    // Two pages lie on top of each other: the file list, and the update itself.
    const hidden = run.phase === 'idle' ? 0x507005 : 0x507004;
    root.children = root.children.filter((w) => w.widgetId !== hidden);
    const own = this.#settings.fans()[0];
    const rpm = own ? speedOf(own, this.#settings, hw).rpm : hw.cooling.find((f) => f.kind === 'cpu')?.rpm ?? 0;
    const model = ctx.identity.board.value ?? '-';
    const version = ctx.identity.biosVersion.value ?? '-';
    const date = flashDate(ctx.identity);
    const heat = `${Math.round(hw.temperatures['cpu'] ?? 40)}°C`;
    for (const id of [0x507008, 0x50703b]) text(id, heat);
    for (const id of [0x50700b, 0x50703d]) text(id, `${rpm} RPM`);
    if (run.phase !== 'idle') {
      text(0x507038, model);
      text(0x507039, `${version}  ${date}`);
      const done = run.phase === 'done';
      const share = done ? 100 : run.phase === 'updating' ? run.progress : 0;
      text(0x507035, done ? this.#t('Done') : this.#t('BIOS is updating'));
      text(0x50703f, `${share}%`);
      const bar = at.get(0x50703e);
      if (bar) { bar.kind = 'control'; bar.paint = (p, r) => { p.rect(r, 0xff333333); p.rect({ ...r, width: Math.round(r.width * share / 100) }, 0xffd3e736); p.mask(r); }; }
      if (run.running) ctx.requestRedraw();
      return;
    }
    text(0x50700d, this.#file ? `\\${this.#fileName()}` : '\\');
    for (const [id, value] of [[0x50701b, model.replace(/\s*\(.*$/, '')], [0x50701c, version], [0x50701d, date]] as const) text(id, value);
    if (this.#file) for (const [id, value] of [[0x50701e, model.replace(/\s*\(.*$/, '')], [0x50701f, version], [0x507020, date]] as const) text(id, value);
    const usb = hw.storage.find((d) => d.kind === 'usb');
    const list = (id: number, lines: { text: string; chosen: boolean; press: () => void }[]): void => {
      const box = at.get(id);
      if (!box) return;
      box.kind = 'control';
      box.paint = (p, r) => lines.forEach((l, i) => {
        const row = { x: r.x + 10, y: r.y + 4 + 40 * i, width: r.width - 20, height: 36 };
        const region = `win:file:${id.toString(16)}:${i}`;
        if (l.chosen || p.hovered(region)) p.rect(row, l.chosen ? 0x805f6613 : 0x30ffffff);
        this.#print(p, box.style, l.text, { ...row, x: row.x + 10, width: row.width - 20 });
        p.region({ id: region, role: 'button', rect: row, label: l.text, focused: l.chosen, origin: { tag: 'simulated', rule: 'flash-stick-and-file' } }, { click: (b) => { if (b === 2) this.close(); else { l.press(); ctx.requestRedraw(); } }, cursor: 'pointer' });
      });
    };
    list(0x507010, [{ text: usb ? `${usb.name || usb.model}` : 'USB Flash Drive', chosen: !this.#file, press: () => { this.#file = false; } }]);
    list(0x507013, [{ text: this.#fileName(), chosen: this.#file, press: () => { if (this.#file) this.#startFlash(); else this.#file = true; } }]);
    this.#button(at.get(0x50700f), 'refresh', 'Refresh', () => { this.#file = false; });
  }

  // ----- Profile

  #useProfile(slot: number): void {
    const { extras } = this.#host;
    const c = this.#host.controller();
    const name = `${this.#t('Profile')} ${slot}`;
    if (this.#profile === 'save') c.ask(name, `${this.#t('Save profile to ROM')}?`, () => extras.keepProfile(slot, name));
    else if (extras.storedProfile(slot)) c.ask(name, `${this.#t('Load profile from ROM')}?`, () => extras.loadProfile(slot));
  }

  #profiles(at: Map<number, Widget>): void {
    const { ctx, extras } = this.#host;
    const saving = this.#profile === 'save';
    // Texts of both halves stand in the same place.
    const drop = new Set(saving ? [0x50904c, 0x50904a, 0x509057, 0x50905f] : [0x50904d, 0x50904b, 0x509058, 0x509060]);
    for (const w of at.values()) w.children = w.children.filter((x) => !drop.has(x.widgetId));
    const tab = (id: number, on: boolean, name: 'load' | 'save'): void => {
      const w = at.get(id);
      if (!w) return;
      w.state = on ? 'focus' : 'normal';
      this.#button(w, `mode:${name}`, name, () => { this.#profile = name; });
      if (on) w.region = { ...w.region!, focused: true };
    };
    tab(0x509035, !saving, 'load');
    tab(0x509036, saving, 'save');
    let kept: ReturnType<SetupExtras['storedProfile']> = null;
    for (let i = 0; i < 6; i++) {
      const slot = i + 1;
      const stored = extras.storedProfile(slot);
      kept ??= stored;
      const b = at.get(0x509038 + i);
      if (b && stored) b.text = stored.name;
      this.#button(b, `slot:${slot}`, `Profile ${slot}`, () => this.#useProfile(slot));
      this.#button(at.get(0x50903e + i), `rename:${slot}`, 'Rename', () => { if (stored) this.#host.controller().askText(this.#t('Setting Name'), stored.name, 20, (v) => { stored.name = String(v) || stored.name; }); });
      this.#button(at.get(0x509044 + i), `delete:${slot}`, 'Delete', () => extras.dropProfile(slot));
    }
    const hw = ctx.hardware.get();
    const text = (id: number, value: string): void => { const w = at.get(id); if (w) w.text = value; };
    const version = ctx.identity.biosVersion.value ?? '-';
    text(0x50900b, version);
    if (kept) {
      const when = new Date(kept.savedMs);
      text(0x50900d, kept.name);
      text(0x50902f, version);
      text(0x509031, `${two(when.getUTCMonth() + 1)}/${two(when.getUTCDate())}/${when.getUTCFullYear()}`);
      text(0x509033, `${two(when.getUTCHours())}:${two(when.getUTCMinutes())}:${two(when.getUTCSeconds())}`);
    }
    // White: the setup now. Green: the profile. The full length of a bar was not found in the data.
    const bars: [number, number, string, number][] = [
      [0x509014, 0x509020, mhz(hw.cpu.bclkMHz), hw.cpu.bclkMHz / 200], [0x509016, 0x509022, hw.cpu.currentRatio.toFixed(2), hw.cpu.currentRatio / 100],
      [0x509018, 0x509024, `${(hw.voltages['vcore'] ?? 0).toFixed(3)} V`, (hw.voltages['vcore'] ?? 0) / 2], [0x50901a, 0x509026, `${hw.memory.speedMTs} MT/s`, hw.memory.speedMTs / 12000],
    ];
    for (const [bar, label, value, part] of bars) {
      for (const [id, colour, shown] of [[bar, WHITE, true], [bar + 1, 0xffd3e736, kept !== null]] as const) {
        const w = at.get(id);
        if (!w) continue;
        w.kind = 'control';
        w.paint = (p, r) => { p.rect(r, 0xff333333); if (shown) p.rect({ ...r, width: Math.round(r.width * Math.min(1, part)) }, colour); };
      }
      text(label, value);
      text(label + 1, kept ? value : '0');
    }
  }

  // ----- Core Center

  #core(at: Map<number, Widget>, page: 'cpu' | 'memory'): void {
    const { ctx } = this.#host;
    const root = at.get(0x506000);
    const memory = page === 'memory';
    if (root) root.children = root.children.filter((w) => w.widgetId !== (memory ? 0x506003 : 0x506039));
    for (const [id, own] of [[0x506002, 'cpu'], [0x506038, 'memory']] as const) {
      const w = at.get(id);
      if (!w) continue;
      w.state = own === page ? 'focus' : 'normal';
      this.#button(w, `page:${own}`, own, () => { this.name = own; });
      if (own === page) w.region = { ...w.region!, focused: true };
    }
    const hw = ctx.hardware.get();
    if (!memory) {
      const { cpu } = hw;
      const slow = cpu.efficiencyCores ?? 0;
      const fast = cpu.cores - slow;
      const amd = cpu.manufacturer === 'AMD';
      const none = '0';
      // Caches of the small cores: 96 KB for each core and 4096 KB for four of them, as on Arrow Lake.
      const slowL2 = Math.ceil(slow / 4) * 4096;
      const kb = (n: number): string => `${n} KB`;
      const values: [RegExp, string][] = [
        [/^cpu frequency/i, `${Math.round(cpu.currentRatio * cpu.bclkMHz)} MHz`], [/^cpu ratio/i, `x ${cpu.currentRatio.toFixed(2)}`], [/^cpuid/i, cpu.cpuid],
        [/^core number/i, String(cpu.cores)], [/^p-core number/i, String(fast)], [/^e-core number/i, String(slow)],
        [/^ucode/i, cpu.microcode], [/^stepping/i, String(Number.parseInt(cpu.cpuid.slice(-1), 16) || 0)],
        [/^cache l1/i, kb(cpu.cores * (amd ? 80 : 112))], [/^p-core l1/i, kb(fast * 112)], [/^e-core l1/i, slow ? kb(slow * 96) : none],
        [/^cache l2/i, kb(cpu.cacheL2KB)], [/^p-core l2/i, kb(Math.max(0, cpu.cacheL2KB - slowL2))], [/^e-core l2/i, slow ? kb(slowL2) : none], [/^cache l3/i, kb(cpu.cacheL3KB)],
        [/^sse5/i, this.#t('No')], [/^(mmx|pse|pat|sse)/i, this.#t('Yes')],
      ];
      const panel = at.get(0x506003);
      const show = (w: Widget, value: string): void => { w.text = value; w.region = { id: `win:cpu:${w.widgetId.toString(16)}`, role: 'text', label: value, origin: SHOWN }; };
      // Which captions there are depends on the board: Intel boards count P and E cores. The value stands behind its caption.
      const labels = panel ? [...walk([panel])].filter((w) => w.kind === 'label') : [];
      labels.forEach((w, i) => {
        const caption = this.#host.texts.toEnglish(labels[i - 1]?.text ?? '').trim();
        const value = /:$/.test(caption) ? values.find(([re]) => re.test(caption))?.[1] : undefined;
        if (value !== undefined) show(w, value);
      });
      const brand = at.get(0x506007);
      if (brand) show(brand, cpu.model);
      return;
    }
    const parent = at.get(0x506039);
    if (!parent) return;
    // One page for each profile; the dots and arrows below change between them.
    const pages = parent.children.filter((w) => w.style.id === 0x60604e);
    const { slots, profiles, generation } = hw.memory;
    const count = Math.max(1, Math.min(pages.length, profiles.length));
    this.#memoryPage = Math.min(this.#memoryPage, count - 1);
    parent.children = parent.children.filter((w) => !pages.includes(w) || w === pages[0]);
    const profile = profiles[this.#memoryPage];
    const names: [string, (s: (typeof slots)[number]) => string][] = [
      ['Manufacturer', (s) => s.manufacturer], ['Memory Size', (s) => `${s.capacityMB} MB`], ['Memory Type', () => generation], ['Part Number', (s) => s.part],
      ['Speed', () => `${profile?.speedMTs ?? hw.memory.speedMTs} MT/s`], ['tCL', () => String(profile?.timings.cl ?? hw.memory.timings.cl)], ['tRCD', () => String(profile?.timings.rcd ?? hw.memory.timings.rcd)],
      ['tRP', () => String(profile?.timings.rp ?? hw.memory.timings.rp)], ['tRAS', () => String(profile?.timings.ras ?? hw.memory.timings.ras)], ['Voltage', () => `${(profile?.voltage ?? hw.voltages['dram'] ?? 0).toFixed(3)} V`],
    ];
    const table = pages[0];
    if (table) {
      const columns = table.children;
      const cell = (text: string, id: number): Widget => make('label', this.#host.style(id), { text });
      if (columns[1]) columns[1].children = names.map(([n]) => cell(this.#t(n), 0x60605e));
      slots.slice(0, 8).forEach((s, i) => { const col = columns[2 + i]; if (col) col.children = s.populated ? names.map(([, value]) => cell(value(s), 0x60605f)) : []; });
      table.region = { id: 'win:spd', role: 'region', label: 'SPD', origin: ROWS };
    }
    const label = at.get(0x50605e);
    if (label && profile) label.text = profile.kind === 'JEDEC' ? this.#t('JEDEC Standard') : profile.label;
    const dots = at.get(0x506057);
    if (dots) dots.children = dots.children.slice(0, count).map((w, i) => { this.#button(w, `dot:${i}`, `Profile ${i + 1}`, () => { this.#memoryPage = i; }); w.state = i === this.#memoryPage ? 'focus' : 'normal'; return w; });
    this.#button(at.get(0x506055), 'previous', 'Previous', () => { this.#memoryPage = Math.max(0, this.#memoryPage - 1); });
    this.#button(at.get(0x506056), 'next', 'Next', () => { this.#memoryPage = Math.min(count - 1, this.#memoryPage + 1); });
  }
  #memoryPage = 0;

  // ----- Favorites

  #list = 1;
  #entry = 0;
  #sorting = false;

  #entries(): PageRow[] { const { session } = this.#host.ctx; return favouriteRows(session, memoryOf(session), this.#list); }

  /** Asks for the list, then stores the focused setting there. */
  store(row: PageRow, ref: FormRef): void {
    const { session } = this.#host.ctx;
    const names = [1, 2, 3, 4, 5].map((n) => ({ value: n, text: this.#t(`Favorite ${n}`) }));
    this.#host.controller().choose(this.#t('Select a Favorite to store'), names, null, (v) => {
      const f = { ref, key: row.key, group: Number(v) };
      const m = memoryOf(session);
      if (!m.favourites.some((x) => x.key === f.key && x.group === f.group)) toggleFavourite(m, f);
    });
  }

  #remove(row: PageRow | undefined): void {
    const m = memoryOf(this.#host.ctx.session);
    if (row) m.favourites = m.favourites.filter((f) => f.key !== row.key || f.group !== this.#list);
    this.#entry = Math.max(0, Math.min(this.#entry, this.#entries().length - 1));
  }

  #shift(by: number): void {
    const m = memoryOf(this.#host.ctx.session);
    const own = m.favourites.filter((f) => f.group === this.#list);
    const key = this.#entries()[this.#entry]?.key;
    const i = own.findIndex((f) => f.key === key);
    const a = own[i];
    const b = own[i + by];
    if (!a || !b) return;
    const at = m.favourites.indexOf(a);
    m.favourites[m.favourites.indexOf(b)] = a;
    m.favourites[at] = b;
    this.#entry += by;
  }

  #favoriteKey(k: string): void {
    const rows = this.#entries();
    const row = rows[this.#entry];
    if (k === 'arrowdown' || k === 'arrowup') this.#entry = Math.max(0, Math.min(rows.length - 1, this.#entry + (k === 'arrowdown' ? 1 : -1)));
    else if (k === 'tab') { this.#list = this.#list % 5 + 1; this.#entry = 0; }
    else if (k === 'f2') this.#remove(row);
    else if (this.#sorting && (k === '+' || k === '-')) this.#shift(k === '+' ? 1 : -1);
    else if (k === 'enter' && row) this.#change(row);
  }

  #change(row: PageRow): void {
    const c = this.#host.controller();
    if (row.grayed) return;
    if (row.kind === 'checkbox') this.#toggle(row);
    else if (row.kind === 'oneOf') c.choose(row.prompt.trim(), row.options ?? [], row.value, (v) => this.#set(row, v as PageRow['value']));
    else if (row.kind === 'numeric') c.askText(row.prompt.trim(), row.entry && typeof row.value === 'number' ? row.entry.edit(row.value) : row.valueText.trim(), 16, (v) => { const n = row.entry ? row.entry.parse(String(v)) : Number(String(v)); if (n !== null && Number.isFinite(n)) this.#set(row, n); });
    else {
      // Everything else is changed on its own page.
      const f = memoryOf(this.#host.ctx.session).favourites.find((x) => x.key === row.key && x.group === this.#list);
      this.close();
      if (row.target) this.#host.extras.show(row.target); else if (f) this.#host.extras.show(f.ref);
    }
  }

  #favorites(at: Map<number, Widget>): void {
    const rows = this.#entries();
    for (const w of at.values()) w.children = w.children.filter((x) => x.widgetId !== (this.#sorting ? 0x50a022 : 0x50a027) && x.widgetId !== 0x50a013);
    for (let i = 1; i <= 5; i++) {
      const w = at.get(0x50a005 + i);
      this.#button(w, `favorite:${i}`, `Favorite ${i}`, () => { this.#list = i; this.#entry = 0; });
      if (w && i === this.#list) { w.state = 'focus'; w.region = { ...w.region!, focused: true }; }
    }
    ([[0x50a003, false], [0x50a004, true]] as const).forEach(([id, sort]) => {
      const w = at.get(id);
      this.#button(w, sort ? 'sort' : 'edit', sort ? 'Sort Mode' : 'Edit Mode', () => { this.#sorting = sort; });
      if (w && sort === this.#sorting) w.state = 'focus';
    });
    this.#button(at.get(0x50a017), 'clear', 'Delete All List', () => {
      this.#host.controller().ask(this.#t('Delete All List'), `${this.#t('Delete All List')}?`, () => { const m = memoryOf(this.#host.ctx.session); m.favourites = m.favourites.filter((f) => f.group !== this.#list); });
    });
    const name = at.get(0x50a00c);
    if (name) name.paint = (p, r) => {
      const back = this.#host.tools.assets.of(name.style, 'normal');
      if (back) p.picture(back, r.x, r.y, { width: r.width, height: r.height });
      this.#print(p, name.style, this.#t(`Favorite ${this.#list}`), { x: r.x + 10, y: r.y, width: r.width - 20, height: r.height });
    };
    const help = at.get(0x50a01c);
    if (help) help.text = rows[this.#entry]?.help ?? '';
    const list = at.get(0x50a014);
    if (!list) return;
    list.region = { id: 'win:list', role: 'region', label: this.#t(`Favorite ${this.#list}`) };
    list.children = rows.map((row, i) => {
      const w = this.#host.row(row, i === this.#entry);
      w.region = { id: `win:entry:${i}`, role: 'row', label: row.prompt, rowKey: row.key, origin: row.origin, focused: i === this.#entry };
      w.handlers = { click: (b) => { this.#entry = i; if (b === 2) this.#remove(row); else if (!this.#sorting) this.#change(row); this.#host.ctx.requestRedraw(); }, cursor: 'pointer' };
      return w;
    });
  }

  // ----- BIOS Log

  /** The board lists the settings of the last save. Only the window for looking at them is used here, so one button and one title stay. */
  #log(at: Map<number, Widget>): void {
    const window = at.get(0x504001);
    if (!window) return;
    window.children = window.children.filter((w) => ![0x504003, 0x50400d, 0x50400e].includes(w.widgetId));
    const body = at.get(0x50400c);
    const lines = this.#host.extras.lastSaved().map((c) => `${c.prompt.trim()}  [${c.from}] -> [${c.to}]`);
    if (body) { body.text = lines.length > 0 ? lines.join('\n') : ''; body.region = { id: 'win:log', role: 'text', label: body.text, origin: SHOWN }; }
    this.#button(at.get(0x50400f), 'ok', 'Ok', () => this.close());
  }
}

