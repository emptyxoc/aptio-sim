import type { HardwareState, LayoutPage, Origin, Question, QuestionValue, Rect, SetupSession, Size } from '@aptio/contracts';
import type { Painter } from '@aptio/renderer';
import { cutText, plainText } from '@aptio/renderer';
import { BoardWindow } from '../gigabyte-windows/window.ts';
import type { DropDown } from '../gigabyte-windows/window.ts';
import type { PaintTools, Placed, Style, Widget, WidgetState } from './interpreter/index.ts';
import { P, arrange, box, make, paintAll, placedWalk, walk } from './interpreter/index.ts';
import type { BoardFan, CurvePoint, FanProfile } from './qfan-model.ts';
import { CURVE_ORIGIN, degreesOf, headerOf, profileCurve, profileOf, readFans } from './qfan-model.ts';
import type { RowBuilder } from './rows.ts';
import type { Sheets } from './sheets.ts';

const ROOT = 0xa800;
const HANDLE_AREA = 0xe000;
const CLASS = { list: 0x7d2, line: 0x7d3, flow: 0x7d4, switch: 0x3eb, combo: 0x3f0, check: 0x3fd, edit: 0x3ee, fan: 0x3fb, box: 0x402 } as const;
/** Property numbers only this page uses, read from use. */
const Q = { chosenColour: 0x400, padX: 0x16c, padY: 0x16d, pad: 0x42d, textWide: 0x14c, uncheckedOff: 0x1a8, checkedOff: 0x1aa, fanTurning: 0x43e, fanStill: 0x43f } as const;
/** Read off tpu-14 and tpu-15 (Z890) and lan-12 (Z97). Curve colour and fan pictures are code in the image. */
const MEASURED = {
  curve: { new: 0xffff0000, old: 0xfff2b700 }, chosenFanShare: 0x10, nameTop: 4, cellInset: 3, popupGap: 6, grey: 0xff9f9f9f, white: 0xffffffff,
  fanTurning: 0x740, fanStill: 0x746,
} as const;
const WINDOW: Origin = { tag: 'inferred', rule: 'asus-qfan-page' };
const SIMULATED: Origin = { tag: 'simulated' };

export interface QFanKit {
  session: SetupSession;
  hardware(): HardwareState;
  sheets: Sheets;
  tools: PaintTools;
  rows: RowBuilder;
  size: Size;
  /** The question of the "Q-Fan Tuning" button. */
  tune(): void;
  missing(name: string): void;
  close(): void;
  redraw(): void;
}

/** The stored tree of the Q-Fan page. Other pages use the same numbers, so its texts decide. */
export function qfanPage(sheets: Sheets): LayoutPage | null {
  return sheets.pages.find((p) => p.nodes[0]?.styleId === ROOT && ['Standard', 'Silent', 'Turbo'].every((t) => p.nodes.some((n) => n.stringId && sheets.texts.english(n.stringId) === t))) ?? null;
}

/** Row styles behind the page, found by their shape. */
interface Parts { fan: Style | null; line: Style | null; labels: Style[]; combos: Style[]; cell: Style | null; icon: Style | null; sensor: Style | null }

export class QFanWindow extends BoardWindow {
  readonly #kit: QFanKit;
  readonly #page: LayoutPage;
  readonly #tools: PaintTools;
  readonly #parts: Parts;
  readonly #handles: Style[];
  /** Values from before the changes that were not applied yet. */
  readonly #before = new Map<string, QuestionValue>();
  #fans: BoardFan[];
  #at = 0;
  #typing: { id: string; text: string } | null = null;
  #scroll = 0;
  #sensorScroll = 0;

  constructor(kit: QFanKit, page: LayoutPage) {
    super({ set: (row, value) => this.#write([[row.key, value as QuestionValue]]), close: () => this.#leave(), redraw: () => kit.redraw() });
    this.#kit = kit;
    this.#page = page;
    // Measured on tpu-14: texts of 19 to 22 pixels have tighter lines than the menus of the older boards.
    this.#tools = kit.size.height > 768 ? { ...kit.tools, layout: { ...kit.tools.layout, lineStep: (s) => Math.ceil(s * 1.164) } } : kit.tools;
    this.#handles = kit.sheets.templates.flatMap((t) => (t.get(HANDLE_AREA) ? t.all().filter((s) => s.id > HANDLE_AREA && s.has(P.picture)) : []));
    this.#fans = readFans(kit.session, kit.sheets.texts);
    this.#parts = this.#findParts();
    this.focus = 'fan:0';
  }

  /** Upper and lower edge of the page: what the menu shows there is gone while it is open. */
  get band(): { top: number; bottom: number } {
    const s = this.#page.nodes.length > 0 ? [...walk(this.#kit.sheets.tree(this.#page))].find((w) => w.kind === 'picture' && !w.style.has(P.picture) && w.style.px(P.y) > 0 && w.style.px(P.height) > 300)?.style : undefined;
    return s ? { top: s.px(P.y), bottom: s.px(P.y) + s.px(P.height) } : { top: 0, bottom: this.#kit.size.height };
  }

  get #fan(): BoardFan | null { return this.#fans[this.#at] ?? null; }

  // ----- values

  #write(values: [string, QuestionValue][]): void {
    const { session } = this.#kit;
    for (const [key, value] of values) {
      const old = session.getValue(key);
      if (old === value || !session.setValue(key, value).ok) continue;
      if (!this.#before.has(key)) this.#before.set(key, old);
      if (this.#before.get(key) === value) this.#before.delete(key);
    }
    this.#fans = readFans(session, this.#kit.sheets.texts);
  }

  #undo(): void {
    const old = [...this.#before];
    this.#before.clear();
    for (const [key, value] of old) this.#kit.session.setValue(key, value);
    this.#fans = readFans(this.#kit.session, this.#kit.sheets.texts);
  }

  /** Only "Apply" keeps a change. */
  #leave(): void {
    this.#undo();
    this.#kit.close();
  }

  /** The questions of one point that belong to the hand-made curve in use. */
  #bank(fan: BoardFan, all: Question[]): Question[] {
    const banks = fan.bank?.options;
    if (!banks || all.length < 2 * banks.length) return all;
    const each = Math.floor(all.length / banks.length);
    const at = Math.max(0, banks.findIndex((o) => o.value === fan.bank!.value)) * each;
    return all.slice(at, at + each);
  }

  #stored(fan: BoardFan): CurvePoint[] {
    const n = (q: Question[]): number => Number(this.#kit.session.getValue(this.#bank(fan, q)[0]!.key) ?? 0);
    return fan.points.map((p) => ({ t: n(p.t), duty: n(p.duty) }));
  }

  #profile(fan: BoardFan): FanProfile | null {
    const { profile } = fan;
    if (!profile) return null;
    const value = this.#kit.session.getValue(profile.row.key);
    const found = (Object.entries(profile.values) as [FanProfile, QuestionValue][]).find(([, v]) => v === value)?.[0] ?? null;
    // Boards before 2020 have no value for "Full Speed" in their forms, but a button for it.
    if (found === 'manual' && profile.values.full === undefined && fan.points.length > 0 && this.#stored(fan).every((p) => p.duty === 100)) return 'full';
    return found;
  }

  #choose(fan: BoardFan, to: FanProfile): void {
    const values = fan.profile?.values;
    if (!values) return;
    const points = (list: CurvePoint[]): [string, QuestionValue][] => list.flatMap((c, i) => this.#pointValues(fan, i, c));
    if (values[to] !== undefined) {
      const reset = to === 'manual' && this.#profile(fan) === 'full' && values.full === undefined;
      this.#write([[fan.profile!.row.key, values[to]!], ...(reset ? points(profileCurve('standard', this.#base(fan), fan.curves)) : [])]);
    } else if (to === 'full' && values.manual !== undefined) {
      this.#write([[fan.profile!.row.key, values.manual], ...points(this.#stored(fan).map((p) => ({ t: p.t, duty: 100 })))]);
    }
  }

  #pointValues(fan: BoardFan, i: number, to: CurvePoint): [string, QuestionValue][] {
    const p = fan.points[i];
    if (!p) return [];
    return [...this.#bank(fan, p.t).map((q): [string, QuestionValue] => [q.key, to.t]), ...this.#bank(fan, p.duty).map((q): [string, QuestionValue] => [q.key, to.duty])];
  }

  /** The curve the image stores as its default. */
  #base(fan: BoardFan): CurvePoint[] {
    return fan.points.map((p) => ({ t: defaultOf(p.t[0]!), duty: defaultOf(p.duty[0]!) }));
  }

  /** Points stay in order in both directions and inside the limits of their questions. */
  #move(fan: BoardFan, i: number, to: CurvePoint): void {
    const all = this.#stored(fan);
    const p = fan.points[i];
    if (!p) return;
    const fit = (v: number, q: Question, low: number, high: number): number => Math.round(Math.min(Math.min(high, q.range?.max ?? 100), Math.max(Math.max(low, q.range?.min ?? 0), v)));
    this.#write(this.#pointValues(fan, i, {
      t: fit(to.t, p.t[0]!, all[i - 1]?.t ?? 0, all[i + 1]?.t ?? 100),
      duty: fit(to.duty, p.duty[0]!, all[i - 1]?.duty ?? 0, all[i + 1]?.duty ?? 100),
    }));
  }

  // ----- keys

  protected override own(key: string): boolean {
    const cell = /^cell:(t|duty):(\d+)$/.exec(this.focus);
    if (!cell) { this.#typing = null; return false; }
    if (/^\d$/.test(key)) {
      const text = (this.#typing?.id === this.focus ? this.#typing.text : '') + key;
      this.#typing = { id: this.focus, text: text.slice(-3) };
      return true;
    }
    if (!this.#typing) return false;
    if (key === 'Backspace') { this.#typing.text = this.#typing.text.slice(0, -1); return true; }
    this.#endTyping();
    return key === 'Enter';
  }

  #endTyping(): void {
    const at = /^cell:(t|duty):(\d+)$/.exec(this.#typing?.id ?? '');
    const text = this.#typing?.text ?? '';
    this.#typing = null;
    const fan = this.#fan;
    if (!at || !fan || text === '') return;
    const i = Number(at[2]);
    const old = this.#stored(fan)[i];
    if (old) this.#move(fan, i, { ...old, [at[1]!]: Number(text) });
  }

  // ----- drawing

  #findParts(): Parts {
    const { sheets } = this.#kit;
    const all = [...walk(sheets.tree(this.#page))];
    const near = (s: Style): boolean => s.id >>> 8 === ROOT >>> 8;
    const lists = all.filter((w) => w.widgetClass === CLASS.list && w.children.length === 0);
    const none: Parts = { fan: null, line: null, labels: [], combos: [], cell: null, icon: null, sensor: null };
    for (const list of lists) {
      for (const sheet of sheets.templates) {
        const styles = sheet.all().filter(near);
        const fan = styles.find((s) => s.id > list.style.id && s.id <= list.style.id + 8 && s.has(P.fontSize) && s.has(P.backgroundFocus) && s.px(P.height) > 0);
        const line = styles.find((s) => s.has(P.backgroundFocus) && s.flag(P.autoHeight) && !s.has(P.fontSize));
        if (!fan && !line) continue;
        const after = line ? styles.filter((s) => s.id > line.id && s.has(P.fontSize)) : [];
        const fixed = (s: Style): boolean => s.has(P.height) && !s.has(P.fontSize);
        return {
          fan: fan ?? null, line: line ?? null,
          labels: after.filter((s) => !s.has(P.entryBackground) && !(s.flag(P.autoHeight) && !s.has(P.minHeight))), combos: after.filter((s) => s.has(P.entryBackground)),
          cell: line ? styles.find((s) => fixed(s) && !s.has(P.picture)) ?? null : null, icon: line ? styles.find((s) => fixed(s) && s.has(P.picture) && !s.has(P.pictureFocus)) ?? null : null,
          sensor: line ? styles.find((s) => s.has(P.fontSize) && s.flag(P.autoHeight) && !s.has(P.minHeight)) ?? null : null,
        };
      }
    }
    return none;
  }

  #state(p: Painter, id: string, off = false): WidgetState {
    if (off) return 'disabled';
    const over = p.hovered(id);
    return this.focus === id ? (over ? 'focusHover' : 'focus') : over ? 'hover' : 'normal';
  }

  protected paint(p: Painter): void {
    const { size, sheets } = this.#kit;
    const { texts } = sheets;
    if (this.#typing && this.#typing.id !== this.focus) this.#endTyping();
    const picked = /^fan:(\d+)$/.exec(this.focus);
    if (picked && this.#fans[Number(picked[1])]) this.#at = Number(picked[1]);
    this.#at = Math.max(0, Math.min(this.#at, this.#fans.length - 1));
    const fan = this.#fan;
    const profile = fan ? this.#profile(fan) : null;
    const manual = profile === 'manual';
    p.modal();
    const root = sheets.tree(this.#page)[0];
    if (!root) return;
    const all = [...walk([root])];
    p.region({ id: 'qfan-window', role: 'dialog', rect: { x: 0, y: 0, ...size }, label: texts.find('Q-Fan Control') ?? 'Q-Fan', origin: WINDOW }, { click: (b) => { if (b === 2) { this.back(); this.actions.redraw(); } } });

    /** What is asked for after the layout is known, in the order of the keyboard. */
    const later: { order: number; widget: Widget; run: (r: Rect) => void }[] = [];
    const add = (order: number, widget: Widget, run: (r: Rect) => void): void => { later.push({ order, widget, run }); };
    const hide = (w: Widget): void => { w.kind = 'unknown'; w.children = []; delete w.paint; };
    const english = (w: Widget): string => (w.text === undefined ? '' : plainText(texts.toEnglish(w.text)).trim());

    // The graph is stored twice, the second time in grey for a fan without control.
    const pictures = all.filter((w) => w.kind === 'picture' && w.style.has(P.picture));
    const twice = pictures.filter((a) => pictures.some((b) => a !== b && [P.x, P.y, P.width, P.height].every((k) => a.style.px(k) === b.style.px(k))));
    if (twice.length === 2) hide(twice[profile === null ? 0 : 1]!);

    const areaStyle = sheets.templates.map((t) => t.get(HANDLE_AREA)).find((s) => s) ?? null;
    const area = areaStyle && all.find((w) => w.kind === 'panel' && w.children.length === 0 && w.style.px(P.width) === areaStyle.px(P.width) && w.style.px(P.height) === areaStyle.px(P.height));
    if (area && fan && profile) {
      area.paint = (q, r) => this.#curve(q, this.#plot(r, areaStyle), profile === 'manual' ? this.#stored(fan) : profileCurve(profile, this.#base(fan), fan.curves), fan.curves?.origin ?? CURVE_ORIGIN);
      if (manual) add(3, area, (r) => this.#points(p, fan, this.#plot(r, areaStyle)));
    }

    const lists = all.filter((w) => w.widgetClass === CLASS.list && w.children.length === 0);
    const names = this.#parts.fan && lists.find((w) => this.#parts.fan!.id > w.style.id && this.#parts.fan!.id <= w.style.id + 8);
    if (names) this.#names(p, names, add);
    const options = lists.find((w) => w !== names);
    if (options && fan) this.#options(p, options, fan, add);
    const sensors = all.find((w) => w.widgetClass === CLASS.flow && w.children.length === 0 && w.style.flag(P.autoHeight));
    if (sensors) this.#sensors(sensors, all.find((w) => w.children.includes(sensors)) ?? null);

    let readings = 0;
    let modes = 0;
    const lines = new Map<Widget, 't' | 'duty'>();
    for (const w of all) {
      if (w.widgetClass === CLASS.line) {
        const head = english(w.children[0]!);
        if (/^temperature/i.test(head)) lines.set(w, 't');
        else if (/^duty/i.test(head)) lines.set(w, 'duty');
      }
    }
    for (const w of all) {
      const text = english(w);
      const kind = w.widgetClass;
      // The numbers under the curve of the B850-I NEO are as wide as their digits: only then they stand below the grid lines.
      if (w.kind === 'label' && w.style.flag(Q.textWide) && w.text) w.set = { ...w.set, width: Math.ceil(this.#tools.assets.font(w.style)?.width(w.text) ?? 0) };
      if (w.kind === 'label') {
        if (/^(mode|auto)$/i.test(text)) hide(w);
        else if (text === 'N/A') this.#reading(w, readings++ === 0 ? 'temperature' : 'speed', fan);
        else if (/^Select your target fan/i.test(text) && manual) w.text = texts.get(texts.search(/^We suggest raising your fan\/pump duty/)[0] ?? -1) ?? w.text!;
        else if (/^fan (stop|off)$/i.test(text)) { if (fan?.stop.keys.length === 0) hide(w); else w.state = fan?.stop.row ? 'normal' : 'disabled'; }
      } else if (kind === CLASS.fan) this.#fanPicture(w, fan);
      else if (kind === CLASS.switch) this.#switch(p, w, fan, add);
      else if (kind === CLASS.combo && /^(mode|auto)$/i.test(text)) { if (modes++ === 0) this.#mode(p, w, fan, add); else hide(w); }
      // lan-12: no box for a fan whose forms know no stop.
      else if (kind === CLASS.check) { if (fan?.stop.keys.length === 0) hide(w); else this.#check(p, w, fan, add); }
      else if (kind === CLASS.box && text === '' && w.style.has(P.entryBackground)) this.#fanList(p, w, add);
      else if (profileOf(text) && fan) this.#profileButton(p, w, fan, profileOf(text)!, profile, add);
      else if (w.kind === 'button' || (kind === CLASS.box && text !== '')) this.#button(p, w, text, hide, add);
    }
    for (const [line, what] of lines) line.children.slice(1).forEach((w, i) => { if (w.widgetClass === CLASS.edit || w.widgetClass === CLASS.box) this.#cell(p, w, what, i, fan, profile, add); });

    const placed = arrange(root, 0, 0, size.width, this.#tools.layout);
    paintAll(p, [placed], this.#tools);
    const at = new Map<Widget, Placed>();
    for (const x of placedWalk([placed])) at.set(x.widget, x);
    later.sort((a, b) => a.order - b.order).forEach((l) => { const x = at.get(l.widget); if (x) l.run(x.rect); });
  }

  #names(p: Painter, list: Widget, add: Add): void {
    const style = this.#parts.fan!;
    const height = style.px(P.height);
    const room = Math.max(1, Math.floor(list.style.px(P.height) / Math.max(1, height)));
    this.#scroll = Math.max(0, Math.min(this.#scroll, this.#fans.length - room, this.#at), this.#at - room + 1);
    list.kind = 'column';
    list.children = this.#fans.slice(this.#scroll, this.#scroll + room).map((f, n) => {
      const i = n + this.#scroll;
      const id = `fan:${i}`;
      const state = this.#state(p, id);
      const focused = this.focus === id;
      const chosen = i === this.#at && !focused;
      const accent = style.num(P.colourHover) ?? MEASURED.white;
      const w = make('control', style, { state, paint: (q, r) => {
        if (chosen) q.rect(r, ((MEASURED.chosenFanShare << 24) | (accent & 0xffffff)) >>> 0);
        const font = this.#tools.assets.font(style);
        // Read off lan-12 and tpu-14: the older pages keep the name of the chosen fan white, also where they store red on red (R6E).
        const colour = this.#kit.size.height <= 768 && i === this.#at ? MEASURED.white : chosen ? accent : style.state(P.colour, state) ?? MEASURED.white;
        if (font) q.text(font, cutText(f.name, font, r.width, ''), r.x + style.px(P.contentX), r.y + MEASURED.nameTop + this.#tools.rules.ascent(style.px(P.fontSize)), colour);
      } });
      add(1, w, (r) => this.control(p, { id, rect: r, label: f.name, role: 'tab', press: () => { this.#at = i; } }));
      return w;
    });
  }

  /** Newer boards name the fan in a drop-down list. */
  #fanList(p: Painter, w: Widget, add: Add): void {
    const id = 'fan-list';
    if (this.focus.startsWith('fan:')) this.focus = id;
    const state = this.#state(p, id);
    w.paint = (q, r) => this.#kit.rows.field(q, r, w.style, { text: this.#fan?.name ?? '', state, caret: false });
    add(1, w, (r) => this.control(p, {
      id, rect: r, label: this.#fan?.name ?? '', role: 'value',
      press: () => this.open(id, r, this.#fans.map((f, i) => ({ value: i, text: f.name })), this.#at, (i) => { this.#at = i as number; }),
      step: (d) => { this.#at = Math.max(0, Math.min(this.#fans.length - 1, this.#at + d)); },
    }));
  }

  #profileButton(p: Painter, w: Widget, fan: BoardFan, own: FanProfile, chosen: FanProfile | null, add: Add): void {
    const id = own === chosen ? 'profile' : `profile:${own}`;
    w.kind = 'button';
    const usable = chosen !== null && (fan.profile!.values[own] !== undefined || (own === 'full' && fan.profile!.values.manual !== undefined));
    if (own === chosen) {
      w.state = 'focus';
      const quiet = w.style.num(Q.chosenColour);
      if (this.focus !== id && quiet !== null) w.set = { ...w.set, colour: quiet };
    } else w.state = usable ? (p.hovered(id) ? 'hover' : 'normal') : 'disabled';
    if (!usable) return;
    const order: FanProfile[] = ['standard', 'silent', 'turbo', 'full', 'manual'];
    const go = (d: 1 | -1): void => {
      for (let i = order.indexOf(own) + d; order[i]; i += d) if (order[i] === 'full' || fan.profile!.values[order[i]!] !== undefined) { this.#choose(fan, order[i]!); return; }
    };
    add(4, w, (r) => {
      const label = w.text ?? '';
      if (own !== chosen) {
        p.region({ id, rect: r, role: 'button', label }, { click: (b) => { if (b === 0) { this.focus = 'profile'; this.#choose(fan, own); this.actions.redraw(); } else if (b === 2) { this.back(); this.actions.redraw(); } }, cursor: 'pointer' });
        return;
      }
      this.control(p, { id, rect: r, label, rowKey: fan.profile!.row.key, step: go, press: () => { if (own === 'manual' && fan.bank) this.open(id, r, fan.bank.options ?? [], fan.bank.value, (v) => this.actions.set(fan.bank!, v)); } });
    });
  }

  #button(p: Painter, w: Widget, text: string, hide: (w: Widget) => void, add: Add): void {
    // Seen on no picture: the page shows it only for a group of fans.
    if (/^(apply to|apply all)$/i.test(text)) { hide(w); return; }
    const changed = this.#before.size > 0;
    const actions: [RegExp, string, boolean, () => void][] = [
      [/^undo$/i, 'undo', changed, () => this.#undo()],
      [/^redo$/i, 'redo', false, () => {}],
      [/^apply$/i, 'apply', changed, () => { this.#before.clear(); }],
      [/^(q-?fan tuning|optimize all)$/i, 'tuning', true, () => this.#kit.tune()],
      [/^exit/i, 'exit', true, () => this.back()],
    ];
    const known = actions.find(([re]) => re.test(text));
    const id = known?.[1] ?? `button:${w.widgetId}`;
    const usable = known ? known[2] : true;
    w.kind = 'button';
    w.text = plainText(w.text ?? '');
    w.state = this.#state(p, id, !usable);
    if (usable) add(id === 'tuning' ? 0 : 7, w, (r) => this.control(p, { id, rect: r, label: w.text ?? '', press: known ? known[3] : () => this.#kit.missing(text) }));
  }

  #modeOption(fan: BoardFan | null, mode: 'PWM' | 'DC'): QuestionValue | undefined {
    const options = fan?.control.question?.options ?? [];
    const texts = fan?.control.options ?? [];
    return texts.find((o) => options.some((q) => q.value === o.value) && new RegExp(`^${mode}`, 'i').test(o.text.trim()))?.value;
  }

  /** PWM or DC. With "Auto" the board found out by itself; a 4-pin fan is assumed. */
  #switch(p: Painter, w: Widget, fan: BoardFan | null, add: Add): void {
    const pwm = this.#modeOption(fan, 'PWM');
    const dc = this.#modeOption(fan, 'DC');
    const usable = fan !== null && pwm !== undefined && dc !== undefined && this.#profile(fan) !== null;
    const id = 'mode';
    const state = this.#state(p, id, !usable);
    const left = !fan || fan.control.value !== dc;
    w.paint = (q, r) => this.#kit.rows.switch(q, r, w.style, left, state, ['PWM', 'DC']);
    if (usable) add(2, w, (r) => this.control(p, { id, rect: r, label: left ? 'PWM' : 'DC', role: 'value', rowKey: fan.control.key, press: () => this.actions.set(fan.control, left ? dc : pwm), step: () => this.actions.set(fan.control, left ? dc : pwm) }));
  }

  #mode(p: Painter, w: Widget, fan: BoardFan | null, add: Add): void {
    const id = 'mode';
    const state = this.#state(p, id, !fan);
    w.paint = (q, r) => this.#kit.rows.field(q, r, w.style, { text: plainText(fan?.control.valueText ?? ''), state, caret: false });
    if (fan) add(2, w, (r) => this.control(p, { id, rect: r, label: plainText(fan.control.valueText), role: 'value', rowKey: fan.control.key, ...this.edit(id, r, fan.control) }));
  }

  #check(p: Painter, w: Widget, fan: BoardFan | null, add: Add): void {
    const row = fan?.stop.row ?? null;
    const id = 'fan-stop';
    const on = row !== null && row.value === row.options?.at(-1)?.value;
    const focused = this.focus === id;
    w.kind = 'picture';
    // The four pictures: empty, empty with focus, ticked, ticked with focus.
    w.state = on ? (focused ? 'focusHover' : 'hover') : focused ? 'focus' : 'normal';
    const off = row ? null : w.style.num(on ? Q.checkedOff : Q.uncheckedOff);
    if (off !== null) { w.kind = 'control'; w.state = 'disabled'; w.paint = (q, r) => { const pic = this.#tools.assets.picture(off); if (pic) q.picture(pic, r.x, r.y, { width: r.width, height: r.height }); }; }
    const turn = (): void => { const to = row?.options?.at(on ? 0 : -1); if (row && to) this.actions.set(row, to.value); };
    if (row) add(5, w, (r) => this.control(p, { id, rect: r, label: plainText(row.prompt).trim(), role: 'value', rowKey: row.key, press: turn, step: turn }));
  }

  #cell(p: Painter, w: Widget, what: 't' | 'duty', i: number, fan: BoardFan | null, profile: FanProfile | null, add: Add): void {
    const id = `cell:${what}:${i}`;
    const usable = fan !== null && profile === 'manual' && i < fan.points.length;
    const list = !fan || !profile ? [] : profile === 'manual' ? this.#stored(fan) : profileCurve(profile, this.#base(fan), fan.curves);
    const state = this.#state(p, id, !usable);
    const text = this.#typing?.id === id ? this.#typing.text : list[i] === undefined ? '' : String(list[i]![what]);
    const s = w.style;
    w.kind = 'control';
    w.paint = (q, r) => {
      const n = MEASURED.cellInset;
      const colour = s.state(P.colour, state) ?? MEASURED.white;
      box(q, { x: r.x + n, y: r.y + n, width: r.width - 2 * n, height: r.height - 2 * n }, s.state(P.fieldBorder, state) ?? colour, s.state(P.fieldFill, state));
      const font = this.#tools.assets.font(s);
      const size = this.#tools.layout.fontSize(s);
      const top = s.num(P.alignVertical) === 1 ? Math.round((r.height - this.#tools.layout.fontHeight(size)) / 2) : s.px(P.contentY);
      if (font) q.text(font, text, r.x + Math.floor(r.width / 2), r.y + top + this.#tools.rules.ascent(size), colour, { align: 'centre' });
    };
    if (!usable) return;
    const step = (d: 1 | -1): void => { const old = this.#stored(fan)[i]!; this.#move(fan, i, { ...old, [what]: old[what] + d }); };
    add(6, w, (r) => this.control(p, { id, rect: r, label: text, role: 'value', rowKey: fan.points[i]![what][0]!.key, press: () => {}, arrow: (dx, dy) => { if (dy) step(dy > 0 ? 1 : -1); else this.focus = `cell:${what}:${Math.max(0, Math.min(fan.points.length - 1, i + dx))}`; } }));
  }

  #options(p: Painter, list: Widget, fan: BoardFan, add: Add): void {
    const { line, labels, combos } = this.#parts;
    if (!line || !labels[0] || !combos[0]) return;
    list.kind = 'column';
    list.children = fan.settings.slice(0, Math.floor(list.style.px(P.height) / Math.max(1, combos[0].px(P.height)))).map((row, i) => {
      const id = `option-row:${row.key}`;
      const state = this.#state(p, id, row.grayed);
      const label = labels[Math.min(i, labels.length - 1)]!;
      const combo = combos[Math.min(i, combos.length - 1)]!;
      const top = combo.has(P.contentY) ? combo.px(P.contentY) : undefined;
      const control = make('control', combo, { paint: (q, r) => this.#kit.rows.field(q, r, combo, { text: plainText(row.valueText), state, caret: false }, top) });
      if (!row.grayed) add(8, control, (r) => this.control(p, { id, rect: r, label: plainText(row.valueText), role: 'value', rowKey: row.key, ...this.edit(id, r, row) }));
      return make('flow', line, { state, children: [make('label', label, { text: plainText(row.prompt).trim(), state: row.grayed ? 'disabled' : 'normal' }), control], region: { id: `option-line:${row.key}`, role: 'row', label: plainText(row.prompt).trim(), rowKey: row.key, origin: row.origin } });
    });
  }

  /** The sensors are those a fan can follow; their names are the choices of "Q-Fan Source". */
  #sensors(flow: Widget, frame: Widget | null): void {
    const { cell, icon, sensor } = this.#parts;
    if (!cell || !icon || !sensor) return;
    const names = new Map<string, string>();
    for (const f of this.#fans) {
      const row = f.settings.find((r) => (r.options?.length ?? 0) > 2 && r.options!.some((o) => degreesOf(this.#kit.hardware(), o.text) !== null));
      for (const o of row?.options ?? []) if (!/^multiple/i.test(o.text)) names.set(o.text, o.text.trim());
    }
    flow.children = [...names.values()].slice(0, 32).map((name) => {
      const value = degreesOf(this.#kit.hardware(), name);
      const text = value === null ? 'N/A' : `${value}°C`;
      return make('flow', cell, {
        region: { id: `sensor:${name}`, role: 'value', label: `${name}: ${text}`, origin: SIMULATED },
        children: [make('picture', icon), make('control', sensor, { set: { height: this.#tools.layout.lineStep(sensor.px(P.fontSize)) * 2 }, paint: (q, r) => this.#twoLines(q, r, sensor, name, text, value !== null) })],
      });
    });
    if (frame) this.#cutSensors(flow, frame, cell);
  }

  /** What does not fit is reached with the wheel; the bar is as on tpu-14. */
  #cutSensors(flow: Widget, frame: Widget, cell: Style): void {
    const view = frame.style.px(P.height);
    const columns = Math.max(1, Math.floor(frame.style.px(P.width) / Math.max(1, cell.px(P.width))));
    const total = Math.ceil(flow.children.length / columns) * (cell.px(P.height) + flow.style.px(P.gapY));
    const most = Math.max(0, total - view);
    this.#sensorScroll = Math.max(0, Math.min(this.#sensorScroll, most));
    frame.scroll = this.#sensorScroll;
    if (most === 0) return;
    frame.region = { id: 'sensors', role: 'region', label: 'Temperatures' };
    frame.handlers = { wheel: (d) => { this.#sensorScroll += Math.sign(d) * cell.px(P.height); this.actions.redraw(); } };
    frame.paint = (p, r) => p.rect({ x: r.x + r.width - 10, y: r.y + Math.round((this.#sensorScroll / total) * view), width: 3, height: Math.round((view / total) * view) }, MEASURED.white);
  }

  #twoLines(p: Painter, r: Rect, s: Style, first: string, second: string, known: boolean): void {
    const font = this.#tools.assets.font(s);
    if (!font) return;
    const size = s.px(P.fontSize);
    const x = r.x + s.px(P.contentX);
    const base = r.y + this.#tools.rules.ascent(size);
    p.text(font, first, x, base, s.num(P.colour) ?? MEASURED.white);
    p.text(font, second, x, base + this.#tools.layout.lineStep(size), known ? MEASURED.white : MEASURED.grey);
  }

  #reading(w: Widget, what: 'temperature' | 'speed', fan: BoardFan | null): void {
    const hw = this.#kit.hardware();
    const header = fan && headerOf(hw, fan);
    const source = fan?.settings.find((r) => /source$/i.test(r.prompt.trim()))?.valueText ?? 'CPU';
    const value = what === 'temperature' ? degreesOf(hw, source) : header?.connected ? header.rpm : null;
    const text = value === null ? 'N/A' : what === 'temperature' ? `${value}°C` : `${value} RPM`;
    const english = what === 'temperature' ? 'Temperature' : 'Fan Speed';
    const title = this.#kit.sheets.texts.find(english) ?? english;
    w.region = { id: `reading:${what}`, role: 'value', label: `${title}: ${text}`, origin: SIMULATED };
    if (w.style.num(P.colour) === MEASURED.white) { w.text = text; return; }
    w.text = '';
    w.paint = (q, r) => this.#twoLines(q, r, w.style, title, text, value !== null);
  }

  #fanPicture(w: Widget, fan: BoardFan | null): void {
    const header = fan && headerOf(this.#kit.hardware(), fan);
    const index = header?.connected ? w.style.num(Q.fanTurning) ?? MEASURED.fanTurning : w.style.num(Q.fanStill) ?? MEASURED.fanStill;
    w.paint = (q, r) => {
      const pic = this.#tools.assets.picture(index);
      if (pic) q.picture(pic, r.x, r.y, { width: r.width, height: r.height });
    };
  }

  #plot(r: Rect, s: Style): Rect {
    const x = s.num(Q.padX) ?? s.num(Q.pad) ?? 0;
    const y = s.num(Q.padY) ?? s.num(Q.pad) ?? 0;
    return { x: r.x + x, y: r.y + y, width: r.width - 2 * x, height: r.height - 2 * y };
  }

  #curve(p: Painter, r: Rect, points: CurvePoint[], origin: Origin): void {
    const first = points[0];
    const last = points.at(-1);
    if (!first || !last) return;
    const at = (t: number, duty: number): { x: number; y: number } => ({ x: r.x + (t / 100) * r.width, y: r.y + r.height - (duty / 100) * r.height });
    const colour = this.#kit.size.height > 768 || points.length > 4 ? MEASURED.curve.new : MEASURED.curve.old;
    p.polyline([at(0, 0), at(0, first.duty), ...points.map((c) => at(c.t, c.duty)), at(100, last.duty)], colour, 2);
    p.region({ id: 'curve', role: 'picture', rect: r, label: points.map((c) => `${c.t} °C ${c.duty} %`).join(', '), origin });
  }

  #points(p: Painter, fan: BoardFan, r: Rect): void {
    this.#stored(fan).forEach((c, i) => {
      const style = this.#handles[Math.min(i, this.#handles.length - 1)];
      if (!style) return;
      const id = `point:${i}`;
      const { width, height } = { width: style.px(P.width), height: style.px(P.height) };
      const rect = { x: Math.round(r.x + (c.t / 100) * r.width - width / 2), y: Math.round(r.y + r.height - (c.duty / 100) * r.height - height / 2), width, height };
      const pic = this.#tools.assets.of(style, this.#state(p, id));
      if (pic) p.picture(pic, rect.x + Math.round((width - pic.width) / 2), rect.y + Math.round((height - pic.height) / 2));
      const label = `${c.t} °C, ${c.duty} %`;
      this.control(p, { id, rect, label, press: () => {}, rowKey: fan.points[i]!.t[0]!.key, arrow: (dx, dy) => this.#move(fan, i, { t: c.t + dx, duty: c.duty + dy }) });
      p.region({ id: `${id}:handle`, role: 'button', rect, label }, {
        click: (b) => { if (b === 2) this.back(); else this.focus = id; this.actions.redraw(); },
        drag: (x, y) => { this.focus = id; this.#move(fan, i, { t: ((x - r.x) * 100) / r.width, duty: ((r.y + r.height - y) * 100) / r.height }); this.actions.redraw(); },
        cursor: 'pointer',
      });
    });
  }

  protected paintDrop(p: Painter, d: DropDown): void {
    const s = this.#parts.combos[0] ?? [...walk(this.#kit.sheets.tree(this.#page))].find((w) => w.widgetClass === CLASS.combo || w.style.has(P.entryBackground))?.style;
    if (!s) return;
    const font = this.#tools.assets.font(s);
    const size = this.#tools.layout.fontSize(s);
    // 22 pixels with 14 pixel text (hwj-16), 26 with 18 (tpu-15).
    const line = size + 8;
    const seen = d.popup.list.visible();
    const inset = 3;
    const height = seen.length * line + 2;
    const width = d.rect.width - 2 * inset;
    const x = d.rect.x + inset;
    const under = d.rect.y + d.rect.height - inset + MEASURED.popupGap;
    const y = under + height <= this.#kit.size.height ? under : Math.max(0, d.rect.y + inset - MEASURED.popupGap - height);
    p.rect({ x, y, width, height }, 0xff000000);
    box(p, { x, y, width, height }, s.state(P.fieldBorder, 'normal') ?? MEASURED.white, s.state(P.fieldFill, 'normal'));
    for (const v of seen) {
      const option = d.popup.options[v.index]!;
      const r = { x, y: y + 1 + v.top * line, width, height: line };
      const state: WidgetState = v.index === d.popup.list.index ? 'focus' : p.hovered(`option:${v.index}`) ? 'hover' : 'normal';
      const back = s.state(P.entryBackground, state);
      if (back) p.rect(r, back);
      if (font) p.text(font, cutText(option.text.trim(), font, width - 12, ''), x + s.px(P.contentX), r.y + this.#tools.rules.ascent(size) + 1, s.state(P.entryColour, state) ?? MEASURED.white);
      this.entry(p, d, v.index, r);
    }
  }
}

type Add = (order: number, widget: Widget, run: (r: Rect) => void) => void;

const defaultOf = (q: Question): number => Number(q.defaults.standard ?? 0);
