import type { FirmwareModel, FormSet, GeometryRecord, NumberEntry, Origin, Question } from '@aptio/contracts';
import { asciiDigits, typeClock, typeFlags, typePlain, typeVolts } from './msi-typing.ts';

/** Records of interface-assets (msi/number-text.ts). Widget: offset in "Setup". */
const PAGE = 'msi/number-text';
/** Texts for bits 16 to 22 of the flags, in the order of AMITSE's list. */
const UNITS = [' V', ' A', ' MHz', ' W', ' T', ' ns', ' mA'];
/** Numbers that AMITSE uses for other stores in its list of "Auto" fields. */
const STORES: Record<number, string> = { 0: 'Setup', 64: 'CpuSetup', 77: 'IntelSetup' };
const NONE = 0xffff;
/** A number below the form's minimum is overwritten by the base of the number system: an oddity of the code, kept as it is. */
const BASE = 10;

interface Field { standard: number; min: number; max: number; step: number; origin: Origin }
interface Limit { min: number; max: number; below: number; threshold: number; above: number; under: number; cap: boolean }

type Tables = Map<string, Map<string, GeometryRecord>>;

/** What the setup asks the running machine for. */
export interface MsiMachine {
  ddr4: boolean;
  /** MHz; volts. */
  baseMHz: number;
  lowestMHz: number;
  vcore: number | null;
}
type Ask = () => MsiMachine;
const NO_MACHINE: MsiMachine = { ddr4: false, baseMHz: 0, lowestMHz: 0, vcore: null };

/** `key` of a question to the way MSI's setup writes, types and steps its number. */
export function createMsiEntries(model: FirmwareModel, ask: Ask = () => NO_MACHINE): (key: string) => NumberEntry | null {
  const setups = new Map<string, Tables>();
  for (const g of model.resources.geometry) {
    const page = String(g.page);
    if (page !== PAGE && !page.startsWith(`${PAGE}#`)) continue;
    const tables: Tables = setups.get(page) ?? new Map();
    setups.set(page, tables);
    const widget = String(g.widget);
    const property = String(g.property);
    const name = property === 'auto' ? `auto:${STORES[Number(g.value)] ?? ''}` : property;
    const table = tables.get(name) ?? new Map<string, GeometryRecord>();
    table.set(widget, g);
    tables.set(name, table);
  }
  const made = new Map<string, NumberEntry>();
  if (setups.size === 0) return () => null;
  // A small store of another driver can carry the same name.
  const main = model.varStores.reduce<{ guid: string; size: number } | null>((best, v) => (v.name === 'Setup' && v.size > (best?.size ?? 0) ? v : best), null)?.guid;
  const names = new Map(model.varStores.filter((v) => v.name !== 'Setup' || v.guid === main).map((v) => [v.id, v.name]));
  for (const set of model.formSets) addSet(set, names, tablesOf(set, names, [...setups.values()]), made, ask);
  return (key) => made.get(key) ?? null;
}

const numbers = (set: FormSet): Question[] => set.forms.flatMap((f) => f.items.filter((q): q is Question => q.kind === 'numeric'));

/** An image with two setups has two sets of tables. Those of a form set are the ones whose offsets are its own. */
function tablesOf(set: FormSet, names: Map<string, string>, all: Tables[]): Tables {
  if (all.length === 1) return all[0]!;
  const own = new Set(numbers(set).filter((q) => q.storage && names.get(q.storage.varStoreId) === 'Setup').map((q) => String(q.storage!.offset)));
  const score = (t: Tables): number => [...(t.get('flags') ?? t.get('volts') ?? new Map<string, GeometryRecord>()).keys()].filter((k) => own.has(k)).length;
  return all.reduce((best, t) => (score(t) > score(best) ? t : best));
}

function addSet(set: FormSet, names: Map<string, string>, tables: Tables, made: Map<string, NumberEntry>, ask: Ask): void {
  const head = (tables.get('flags') ?? tables.get('volts') ?? tables.get('low'))?.values().next().value;
  if (!head) return;
  const amd = tables.has('flags');
  for (const q of numbers(set)) {
    if (!q.storage || q.radix !== 'dec' || made.has(q.key)) continue;
    const at = String(q.storage.offset);
    const store = names.get(q.storage.varStoreId) ?? '';
    const of = (name: string): GeometryRecord | undefined => (store === 'Setup' || name.startsWith('auto:') ? tables.get(name)?.get(at) : undefined);
    const field = (g: GeometryRecord | undefined): Field => ({ ...range(q), standard: typeof q.defaults?.standard === 'number' ? q.defaults.standard : 0, origin: g?.origin ?? { ...head.origin, rule: 'msi-plain-number' } });
    const flags = of('flags');
    const volts = of('volts');
    const clock = of('clock');
    const auto = of(`auto:${store}`);
    const asked = (name: string): GeometryRecord | undefined => (store === 'Setup' ? tables.get(name)?.get(String(q.questionId)) : undefined);
    const low = of('low');
    const tenths = asked('volts-q');
    const own = asked('auto-q');
    const limit = volts || clock || auto ? readLimit(tables.get('limits')?.get(at)) : null;
    made.set(q.key, amd && flags ? flagEntry(field(flags), flags, of('list'), of('range'), of('start'), of('floor'), ask)
      : tenths ? stepVoltEntry(field(tenths), tenths) : own ? ownEntry(field(own)) : low ? timingEntry(field(low), low.value)
      : volts ? voltEntry(field(volts), limit)
        : clock ? clockEntry(field(clock), clock.value, limit)
          : auto ? autoEntry(field(auto), limit, fixedValues(of('fixed'), of('fixed-ddr4'), () => ask().ddr4)) : plainEntry(field(undefined)));
  }
}

function range(q: Question): { min: number; max: number; step: number } {
  const full = Math.min(2 ** (8 * (q.storage?.width ?? 2)) - 1, Number.MAX_SAFE_INTEGER);
  const r = q.range;
  return r && r.max > r.min ? { min: r.min, max: r.max, step: Math.max(1, r.step ?? 1) } : { min: 0, max: full, step: 1 };
}

function readLimit(g: GeometryRecord | undefined): Limit | null {
  const n = (g?.text ?? '').split(',').map(Number);
  if (!g || n.length !== 6 || n.some((v) => !Number.isFinite(v))) return null;
  return { min: n[0]!, max: n[1]!, below: n[2]!, threshold: n[3]!, above: n[4]!, under: n[5]!, cap: g.value === 1 };
}

const fixed = (v: number, decimals: number): string => (decimals === 0 ? String(v) : `${Math.floor(v / 10 ** decimals)}.${String(v % 10 ** decimals).padStart(decimals, '0')}`);
const isAuto = (text: string): boolean => /^a/i.test(text);
const within = (f: Field, v: number): number | null => (v >= f.min && v <= f.max ? v : null);

/** Every step ends the way Enter does, so its result goes through `settle`. What `settle` refuses stays as it was. */
function entry(f: Field, o: {
  format: (v: number) => string; parse: (text: string) => number | null; step: (v: number, direction: 1 | -1) => number;
  settle: (v: number) => number | null; type: (text: string, key: string) => string | null; auto: boolean; decimals: boolean;
}): NumberEntry {
  const format = (v: number): string => (o.auto && v === f.standard ? 'Auto' : o.format(v));
  return {
    format, edit: format, type: o.type,
    parse: (text) => (o.auto && isAuto(text) ? f.standard : o.parse(text)),
    next(v, direction) {
      const n = Math.max(0, o.step(v, direction));
      return n === v || (o.auto && n === f.standard) ? n : o.settle(n) ?? v;
    },
    valid: (v) => Number.isInteger(v) && (v === f.standard || (v >= f.min && v <= f.max)),
    decimals: o.decimals, signed: false, origin: f.origin,
  };
}

/** Numbers without a record. Outside the form's range the old value stays; the steps stop at the ends. */
function plainEntry(f: Field): NumberEntry {
  const settle = (v: number): number | null => within(f, v);
  return {
    ...entry(f, {
      format: String, settle, auto: false, decimals: false, type: typePlain(String(f.max).length, false),
      parse: (t) => settle(asciiDigits(t).value),
      step: (v, d) => within(f, v + d * f.step) ?? v,
    }), plain: true,
  };
}

// ---- AMD

function flagEntry(f: Field, record: GeometryRecord, listed: GeometryRecord | undefined, ranged: GeometryRecord | undefined, started: GeometryRecord | undefined, floor: GeometryRecord | undefined, ask: Ask): NumberEntry {
  const flags = record.value;
  const decimals = flags & 0xf;
  const digits = (flags >>> 4) & 0xf;
  const auto = (flags & 0x100) !== 0;
  const [lowest = '', highest = '', up = '', down = ''] = (record.text ?? '').split(',');
  const least = Number(lowest);
  const lowestOf = (): number => (floor ? Math.max(least, ask().lowestMHz) : least);
  const max = highest === '' || Number(highest) === 0xffff_ffff ? NONE : Number(highest);
  const above = Number(up) || 1;
  const under = Number(down) || 1;
  const list = listed?.text?.split(',').map(Number) ?? null;
  const zones = ranged?.text?.split(',').map(Number) ?? null;
  const [high = 0, highStep = 0, low = 0, lowStep = 0] = zones ?? [];
  const unit = (flags >>> 16) & 0x7f;
  const bit = (n: number): boolean => (flags & (1 << n)) !== 0;
  const roundUp = bit(12) && !bit(13);
  const roundDown = bit(13) && !bit(12);

  /** Brings a typed number to the grid of its steps, if the record asks for it. */
  const round = (v: number): number => {
    const min = lowestOf();
    if ((!roundUp && !roundDown) || v === f.standard) return v;
    let from = 0;
    let grid = under;
    if (v > f.standard) {
      from = min; grid = above;
      if (zones) {
        if (v === high && highStep > 0) return v;
        if (v > high && highStep > 0) { from = high; grid = highStep; } else if (v < low) { from = 0; grid = lowStep || 1; } else from = f.standard;
      }
    }
    const rest = (((v - from) % grid) + grid) % grid;
    return rest === 0 ? v : roundUp ? v + grid - rest : v - rest;
  };
  const settle = (typed: number): number | null => {
    const min = lowestOf();
    let v = round(typed);
    if (v !== f.standard) {
      if (min !== 0 && v < min) v = min;
      else if (max !== NONE && v > max) v = max;
    }
    if (v < f.min) v = BASE;
    if (list) v = list.find((x) => x !== NONE && x >= v) ?? v;
    return within(f, v);
  };
  /** The neighbour in the list, found the way the code walks it: a gap is stepped over. */
  const neighbour = (v: number, d: 1 | -1): number | null => {
    if (!list) return null;
    let now = v;
    for (const [i, x] of list.entries()) {
      if (x === NONE || x < now) continue;
      now = x;
      if (d < 0) { if (i > 0) return list[i - 1]!; continue; }
      const next = list[i + 1];
      if (next !== undefined && next !== NONE) return next;
    }
    return now;
  };
  /** Where + and - begin while the field shows "Auto" (X399). The code works in 1/10000 V with 6.25 mV for each step of the VID. */
  const start = (): number => {
    if (!started || !auto) return f.standard;
    const { baseMHz, vcore } = ask();
    const v = started.text === 'ratio' ? baseMHz : started.text === 'vid' ? (vcore === null ? 0 : Math.floor(Math.round(vcore / 0.00625) * 62.5)) : started.value;
    return v || f.standard;
  };
  const step = (value: number, d: 1 | -1): number => {
    const min = lowestOf();
    let v = value === f.standard ? start() : value;
    const was = v === f.standard;
    if (min !== 0 && v < min) v = min;
    else if (max !== NONE && v > max) v = max;
    if (d > 0) {
      if (v < f.standard) return zones ? v + (v < low ? lowStep : v >= high ? highStep : under) * f.step : neighbour(v, 1) ?? v + under * f.step;
      if (v === f.max || (max !== NONE && v === max) || (min !== 0 && v === min && was)) return v;
      if (!zones) return Math.min(f.max, neighbour(v, 1) ?? v + above * f.step);
      const size = v < low ? lowStep : v >= high ? highStep : above;
      const n = v + size * f.step;
      return Math.min(f.max, high > 0 && n > high && n - high < highStep ? high : n);
    }
    if (v > f.standard) {
      if (zones && v <= low) return v - lowStep * f.step;
      if (zones && v > high) return v - highStep * f.step;
      if (!zones && list) return neighbour(v, -1) ?? v;
      return min !== 0 && v === min ? f.standard : v - above * f.step;
    }
    if (v === f.min || (min !== 0 && v === min)) return v;
    if (zones) return v - (v <= low ? lowStep : under) * f.step;
    return neighbour(v, -1) ?? v - under * f.step;
  };
  const text = (v: number): string => fixed(v, decimals) + (unit === 0 ? '' : UNITS[31 - Math.clz32(unit)] ?? '');
  return entry(f, {
    format: text, step, settle, auto, decimals: decimals > 0, type: typeFlags(decimals, digits, auto),
    parse(t) {
      if (t === '') return f.min;
      const typed = asciiDigits(t);
      let v = typed.value;
      let missing = Math.max(0, decimals - typed.decimals);
      // "5" means fifty where two whole digits belong.
      if (bit(15) && typed.count < digits - decimals) { v *= 10 ** (digits - decimals - typed.count); missing = decimals; }
      return settle(v * 10 ** missing);
    },
  });
}

// ---- Z77

/** What Enter does: whole steps from the lowest value on, upwards. A value over the form's maximum is refused. */
const stepsUp = (v: number, from: number, f: Field): number | null => { const n = from + Math.ceil((v - from) / f.step) * f.step; return v > f.max ? null : n; };

/** Memory timings: 0 and 2999 read "Auto", and so does everything up to the lowest value once it is typed. */
function timingEntry(f: Field, low: number): NumberEntry {
  const auto = (v: number): boolean => v === 0 || v === 2999;
  const settle = (v: number): number | null => (v <= low ? f.standard : stepsUp(v, low, f));
  const plain = entry(f, { format: (v) => (auto(v) ? 'Auto' : String(v)), settle, auto: false, decimals: false, type: typePlain(String(f.max).length, true), parse: (t) => (isAuto(t) ? f.standard : settle(asciiDigits(t).value)), step: (v) => v });
  return {
    ...plain,
    next(v, direction) {
      if (auto(v) && direction < 0) return f.standard;
      const from = auto(v) ? low : v;
      const n = from + direction * f.step;
      return direction > 0 ? settle(n > f.max ? from : n) ?? v : n < low ? v : settle(n) ?? v;
    },
  };
}

/** A whole number whose default reads "Auto". */
function ownEntry(f: Field): NumberEntry {
  const settle = (v: number): number | null => (v <= f.min ? f.min : stepsUp(v, f.min, f));
  return entry(f, { format: String, settle, auto: true, decimals: false, type: typePlain(String(f.max).length, true), parse: (t) => settle(asciiDigits(t).value), step: (v, d) => within(f, v + d * f.step) ?? v });
}

/** Voltages in 1/10000 V, rounded down to steps of different size below and above the default. */
function stepVoltEntry(f: Field, record: GeometryRecord): NumberEntry {
  const [above = 1, below = 1] = (record.text ?? '').split(',').map(Number);
  const settle = (v: number): number | null => {
    if (v < f.min) return null;
    let n = f.min;
    // The size of the step depends on the typed number, not on the one reached.
    const size = (v < f.standard ? below : above) * f.step;
    n += Math.floor((v - n) / size) * size;
    return within(f, n);
  };
  return entry(f, {
    format: (v) => fixed(v, 4), settle, auto: true, decimals: true, type: typeVolts(true),
    parse(t) { const typed = asciiDigits(t); return settle(typed.value * 10 ** Math.max(0, 5 - typed.count)); },
    step: (v, d) => (d > 0 ? (v < f.standard ? v + below * f.step : v === f.max ? v : v + above * f.step) : v - (v > f.standard ? above : below) * f.step),
  });
}

// ---- Intel

/** The values of a question that takes no others. Which list counts can depend on the memory in the board. */
function fixedValues(g: GeometryRecord | undefined, four: GeometryRecord | undefined, ddr4: () => boolean): (() => number[]) | null {
  if (!g) return null;
  const list = (r: GeometryRecord): number[] => (r.text ?? '').split(',').map(Number);
  const usual = list(g);
  const other = four ? list(four) : usual;
  return () => (ddr4() ? other : usual);
}

/** What the limits do to a typed number. Null: the old value stays. */
function enter(v: number, f: Field, l: Limit | null): number | null {
  if (!l) return v;
  if (v < f.min) return null;
  let at = f.min;
  if (v > at) {
    const size = (v < l.threshold ? l.under : l.above) * f.step;
    at += Math.floor((v - at) / size) * size;
  }
  if (at < l.min) at = l.below;
  return at > l.max ? (l.cap ? l.max : null) : at;
}

/** The limits after + and -: the step grows to its real size, and the ends hold. */
function limited(v: number, d: 1 | -1, f: Field, l: Limit | null): number {
  if (!l) return v;
  let n = v;
  if (l.threshold !== 0) {
    const started = n;
    if (n < l.threshold) n += d * (l.under - 1) * f.step;
    if (started !== l.threshold && n > l.threshold) n += d * (l.above - 1) * f.step;
  }
  if (d > 0) return Math.min(l.max, Math.max(l.min, n));
  return n < l.min ? l.below : n;
}

function voltEntry(f: Field, l: Limit | null): NumberEntry {
  const fine = f.max >= 10_000;
  const settle = (v: number): number | null => {
    const n = enter(v, f, l);
    return n === null ? null : within(f, n < f.min ? BASE : n);
  };
  return entry(f, {
    format: (v) => fixed(v, fine ? 4 : 3), settle, auto: true, decimals: true, type: typeVolts(fine),
    parse(t) {
      const typed = asciiDigits(t);
      const v = typed.value * 10 ** Math.max(0, (fine ? 5 : 4) - typed.count);
      return settle(fine && v >= 70_000 ? Math.floor(v / 10) : v);
    },
    step(v, d) {
      if (d > 0) return v < f.standard ? v + 5 * f.step : v === f.max ? v : limited(v + f.step, 1, f, l);
      if (v > f.standard) return v - f.step;
      return v < 5 * f.step ? 0 : limited(v - 5 * f.step, -1, f, l);
    },
  });
}

/** Whole numbers whose default reads "Auto". */
function autoEntry(f: Field, l: Limit | null, fixed: (() => number[]) | null): NumberEntry {
  const settle = (v: number): number | null => {
    const n = enter(v, f, l);
    if (n === null) return null;
    return Math.max(f.min, Math.min(f.max, fixed?.().find((x) => x >= n) ?? n));
  };
  const step = (v: number, d: 1 | -1): number => {
    const n = v + d * f.step;
    if (within(f, n) === null) return v;
    const at = limited(n, d, f, l);
    const list = fixed?.();
    if (!list) return at;
    const i = list.findIndex((x, k) => k > 0 && (d > 0 ? x >= at : x > at));
    return i > 0 ? list[d > 0 ? i : i - 1]! : d > 0 ? list[list.length - 1]! : at;
  };
  return entry(f, {
    format: String, settle, auto: true, decimals: false, type: typePlain(String(f.max).length, true),
    parse: (t) => settle(asciiDigits(t).value),
    step,
  });
}

/** Hundredths. F0h: one whole digit, such as a fan voltage. F1h: the default reads "Auto". */
function clockEntry(f: Field, kind: number, l: Limit | null): NumberEntry {
  const auto = kind === 0xf1;
  const short = kind === 0xf0;
  const settle = (v: number): number | null => { const n = auto ? enter(v, f, l) : v; return n === null ? null : Math.max(f.min, Math.min(f.max, n)); };
  return entry(f, {
    format: (v) => fixed(v, 2), settle, auto, decimals: true, type: typeClock(short, auto),
    parse(t) {
      const { value, count } = asciiDigits(t);
      const point = t.indexOf('.');
      if (short) return settle(value * 10 ** Math.max(0, (count === 1 ? 3 : point === 1 ? 3 : point === 2 ? 4 : 0) - count));
      if (point === 3 && /^[1-6]/.test(t)) return settle(value * 10 ** Math.max(0, 5 - count));
      if (point === 2 && (f.max < 10_000 || /^[1-9]/.test(t))) return settle(value * 10 ** Math.max(0, 4 - count));
      const v = value * 10 ** Math.max(0, 5 - count);
      return settle(v >= 70_000 ? Math.floor(v / 10) : v);
    },
    step(v, d) {
      if (d > 0) return v < f.standard ? v + f.step : v === f.max ? v : auto ? limited(v + f.step, 1, f, l) : v + f.step;
      if (v > f.standard) return Math.max(f.min, v - f.step);
      return v === f.min ? v : auto ? limited(v - f.step, -1, f, l) : v - f.step;
    },
  });
}
