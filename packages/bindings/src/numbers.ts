import type { FirmwareModel, GeometryRecord, NumberEntry, Origin, Question } from '@aptio/contracts';
import { platformOf } from '@aptio/hardware-sim';

/** Page name of the records interface-assets makes from Gigabyte's overclocking service (setup-data.ts there). */
const NUMBER_TEXT = 'gigabyte/number-text';
const GRAPHICS_CLOCK = 'graphics-clock';
/** Limits the memory module sets (timing-limits.ts of interface-assets). */
const TIMING_LIMITS = 'gigabyte/timing-limits';
/** Values are kept in 1/100000 of the unit. */
const UNIT = 100_000;
/** Signed items count from here. */
const ZERO = 0x7fff_ffff;
const FLAG = { unit: 8, divided: 4, signed: 0x40, noNormal: 0x2000 } as const;

export interface ScaleFacts {
  /** "first,step,count;..." */
  steps: string;
  flags: number;
  unit: string;
  /** "0=Standard|1=Low" */
  names: string;
}

/**
 * A number of the overclocking service. The store holds a position: 0 = "Auto", 1 = "Normal" (when the item has it),
 * then the steps in order. Read from GenericComponentDxeEntry of the X870 AORUS TACHYON ICE F10: 746c writes, 76cc
 * takes a typed number (the first step that is not smaller; past the last one "Auto"), 72c4 turns a position that
 * does not exist into "Auto". Digits: 54e0.
 */
export function steppedEntry(f: ScaleFacts, origin: Origin): NumberEntry | null {
  const runs = f.steps.split(';').map((s) => s.split(',').map(Number)) as [number, number, number][];
  if (runs.length === 0 || runs.some((r) => r.length !== 3 || r.some((n) => !Number.isFinite(n)))) return null;
  const values: number[] = [];
  for (const [first, step, count] of runs) for (let i = 0; i < count && values.length < 0x10000; i++) values.push(first + i * step);
  const signed = (f.flags & FLAG.signed) !== 0;
  const divided = (f.flags & FLAG.divided) !== 0;
  const normal = (f.flags & FLAG.noNormal) === 0;
  const start = normal ? 2 : 1;
  const last = start + values.length - 1;

  let smallest = 1_000_000;
  for (const [, step] of runs) if (step > 0) smallest = Math.min(smallest, step);
  let power = 1;
  while (smallest >= 10 && smallest % 10 === 0) { smallest /= 10; power *= 10; }
  const shown = (v: number): number => (signed ? v - ZERO : v);
  let parts = divided && power < UNIT ? Math.trunc(UNIT / power) : 10;
  if (parts < 1000 && Math.abs(shown(values[0]!)) < 1_000_000) parts = 1000;
  const digits = divided ? Math.floor(Math.log10(parts) + 1e-9) : 0;

  const names = new Map(f.names === '' ? [] : f.names.split('|').map((n) => {
    const at = n.indexOf('=');
    return [Number(n.slice(0, at)), n.slice(at + 1)] as const;
  }));
  const plain = (value: number): string => {
    const v = shown(values[value - start]!);
    const size = Math.abs(v);
    const sign = v < 0 ? '-' : '';
    if (!divided) return `${sign}${size}`;
    const rest = Math.trunc((size % UNIT) / (UNIT / 10 ** digits));
    return `${sign}${Math.trunc(size / UNIT)}${digits > 0 ? `.${String(rest).padStart(digits, '0')}` : ''}`;
  };
  const valid = (value: number): boolean => Number.isInteger(value) && value >= 0 && value <= last;
  const named = (value: number): string | null => {
    if (value === 0 || !valid(value)) return 'Auto';
    if (normal && value === 1) return 'Normal';
    return names.get(value - start) ?? null;
  };
  const options = names.size > 0 && names.size >= values.length
    ? Array.from({ length: last + 1 }, (_, value) => ({ value, text: named(value) ?? plain(value) })) : undefined;
  return {
    format: (value) => named(value) ?? `${signed && shown(values[value - start]!) >= 0 ? '+' : ''}${plain(value)}${(f.flags & FLAG.unit) !== 0 ? f.unit : ''}`,
    edit: (value) => named(value) ?? plain(value),
    parse(text) {
      const t = text.trim();
      if (/^a/i.test(t)) return 0;
      if (/^n/i.test(t)) return normal ? 1 : null;
      if (/^[a-z]/i.test(t)) {
        for (const [position, name] of names) if (name.toLowerCase().startsWith(t.toLowerCase())) return position + start;
        return null;
      }
      if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(t)) return null;
      const n = Math.round(Number(t) * (divided ? UNIT : 1)) + (signed ? ZERO : 0);
      const at = values.findIndex((v) => v >= n);
      return at < 0 ? 0 : at + start;
    },
    next: (value, direction) => (!valid(value) ? (direction > 0 ? Math.min(1, last) : 0) : (value + direction + last + 1) % (last + 1)),
    valid, decimals: divided, signed, ...(options ? { options } : {}), origin,
  };
}

/** Whole numbers with "Auto" for 0. The service sets a value outside the limits back to "Auto". */
export function limitedEntry(min: number, max: number, origin: Origin, divisor = 1, unit = '', grid = 0): NumberEntry {
  const digits = Math.round(Math.log10(divisor));
  const valid = (v: number): boolean => v === 0 || (Number.isInteger(v) && v >= min && v <= max);
  const text = (v: number): string => (v === 0 || !valid(v) ? 'Auto' : (v / divisor).toFixed(grid ? digits : Math.min(2, digits)));
  // Clocks move in hundredths.
  const step = grid || (divisor > 100 ? divisor / 100 : 1);
  return {
    format: (v) => { const t = text(v); return t === 'Auto' ? t : t + unit; },
    edit: text,
    parse(t) {
      if (/^a/i.test(t.trim())) return 0;
      if (!/^\d+\.?\d*$/.test(t.trim())) return null;
      const v = Math.round(Number(t) * divisor);
      // Items with a step of their own take the next one that is not smaller (X870 AORUS TACHYON ICE F10, 1704e).
      const n = grid ? min + Math.ceil((v - min) / grid) * grid : Math.round(v / step) * step;
      if (grid && (v < min || v > max)) return 0;
      return n >= min && n <= max ? n : 0;
    },
    next(v, direction) {
      // X870 AORUS TACHYON ICE F10, 17189: one step up from "Auto" is the lowest value, any other value outside the limits is "Auto".
      if (v === 0 || !valid(v)) return direction > 0 ? min : 0;
      const n = v + direction * step;
      return n < min || n > max ? 0 : n;
    },
    valid, decimals: divisor > 1, signed: false, origin,
  };
}

const plainName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** The same timing under another name in the forms of the memory controller's manufacturer. */
const ALIAS: Record<string, string> = { caslatency: 'tcl', commandrate: 'ncmd', trefi: 'trefi', tref: 'trefi' };

/**
 * Limits that the driver sets by code (8835D63E), read by hand in the images named here and taken for all boards with the same chipsets.
 * AM4 and AM5: B550 AORUS PRO AX F16a eacf, X670E AORUS MASTER F9 ecc9, X870 AORUS TACHYON ICE F10 fda2. Not followed: the older
 * processors that count whole numbers, and one newer family that starts at 12.00.
 * Intel: Z170X-Gaming 7 F21 1d751, Z390 AORUS XTREME F10 1722b, Z490 AORUS ELITE F25a 13903, Z590I VISION D F9 11230, Z790 AORUS ELITE FP
 * 11d95 and 1190b, Z890 AORUS TACHYON ICE F2 14f00 on. The lowest ratio comes from the processor; 127 is for processors with a free ratio.
 */
const AMD = /^[ABX][3-8][0-9]0E?$/;
const SKYLAKE = /^[ZHBQ][1-3][0-9]0$/;
const COMET = /^[ZHBQW][45][0-9]0$/;
const ALDER = /^[ZHBQW][67][0-9]0$/;
const ARROW = /^[ZHBQW]8[0-9]0$/;
const WATTS = /^(?:(?:Package|Platform|DRAM) )?Power Limit ?[1-4]\b.*\(Watts\)$/i;
const TIME = /^(?:(?:Package|Platform|DRAM) )?Power Limit ?[1-3] Time$/i;
const CURRENT = /^Core Current Limit/i;
const FROM_CODE: { chipset: RegExp; prompt: RegExp; min: number; max: number; grid?: number; divisor?: number; unit?: string }[] = [
  { chipset: AMD, prompt: /^(?:CPU Clock Ratio|CCD\d CCX\d +Ratio|Core Performance Boost Ratio)$/i, min: 800, max: 6375, grid: 25, divisor: 100 },
  { chipset: /^[ABX][68][0-9]0E?$/, prompt: /^VDDP Voltage$/i, min: 800, max: 1300, grid: 5, divisor: 1000, unit: 'V' },
  { chipset: SKYLAKE, prompt: /^CPU Clock Ratio$/i, min: 8, max: 127 },
  { chipset: SKYLAKE, prompt: CURRENT, min: 10, max: 255 },
  { chipset: SKYLAKE, prompt: WATTS, min: 1, max: 4090 },
  { chipset: SKYLAKE, prompt: TIME, min: 1, max: 127 },
  { chipset: COMET, prompt: /^CPU Clock Ratio$/i, min: 8, max: 127 },
  { chipset: COMET, prompt: CURRENT, min: 10, max: 256 },
  { chipset: COMET, prompt: WATTS, min: 1, max: 4095 },
  { chipset: /^[ZHBQW]4[0-9]0$/, prompt: TIME, min: 1, max: 127 },
  { chipset: /^[ZHBQW]5[0-9]0$/, prompt: TIME, min: 1, max: 448 },
  { chipset: ALDER, prompt: /^Efficiency CPU Clock Ratio$/i, min: 8, max: 127 },
  { chipset: ARROW, prompt: /^Power Limit ?4 \(Watts\)$/i, min: 1, max: 1024 },
  { chipset: ARROW, prompt: /^IA [AD]C Loadline$/i, min: 76, max: 6249 },
  ...[ALDER, ARROW].flatMap((chipset) => [
    { chipset, prompt: CURRENT, min: 10, max: 512 }, { chipset, prompt: WATTS, min: 1, max: 4095 }, { chipset, prompt: TIME, min: 1, max: 448 },
  ]),
];

/** Stand-in limits for numbers whose real ones the board only works out while it starts. */
const PLAUSIBLE: { prompt: RegExp; min: number; max: number; always?: true }[] = [
  { prompt: /^round trip latency/i, min: 1, max: 255, always: true },
  { prompt: /^command rate/i, min: 1, max: 4, always: true },
  { prompt: /cpu cores? enabled/i, min: 1, max: 28, always: true },
  { prompt: /^retry loop count/i, min: 1, max: 99, always: true },
  { prompt: /[AD]C loadline/i, min: 1, max: 6249, always: true },
  { prompt: /high voltage limit/i, min: 1, max: 2000, always: true },
  { prompt: /memory multiplier|ai boost/i, min: 20, max: 140 },
  { prompt: /ring ratio|(?:cpu|ccx\d|core|turbo).*ratio/i, min: 8, max: 120 },
  { prompt: /(?:igp|graphics|gfx|gt|npu|ngu|d2d).*ratio/i, min: 1, max: 85 },
  { prompt: /(?:gfx|graphics) clock/i, min: 300, max: 4000 },
  { prompt: /^\s*tREF/i, min: 1, max: 65534 },
  { prompt: /power limit|package power/i, min: 1, max: 4095 },
  { prompt: /current limit|iccmax/i, min: 1, max: 1023 },
  { prompt: /^\s*(?:t[A-Z]|CAS |tCWL|dr_|dd_|sg_|dg_)/i, min: 1, max: 511 },
];
/** Clocks of the boards before the list had them. Their text ("100.00MHz", "2.50x", "0.50%") is on pictures of a Z97X-SOC. */
const OLD_CLOCKS: { prompt: RegExp; min: number; max: number; divisor: number; unit: string }[] = [
  { prompt: /^(?:CPU(?:\/PCIe)? Base Clock|Host\/PCIe Clock Frequency)$/i, min: 40 * UNIT, max: 650 * UNIT, divisor: UNIT, unit: 'MHz' },
  { prompt: /^Processor Base Clock ?\(Gear Ratio\)$/i, min: 100, max: 250, divisor: 100, unit: 'x' },
  { prompt: /^Spread Spectrum Control$/i, min: 1, max: 100, divisor: 100, unit: '%' },
];
const CLOCK = { min: 40 * UNIT, max: 650 * UNIT };

/** `key` of a question to the way its number is written. Empty for boards without the overclocking service. */
export function createNumberEntries(model: FirmwareModel, processor: () => string = () => ''): (key: string) => NumberEntry | null {
  const records = model.resources.geometry.filter((g) => g.page === NUMBER_TEXT);
  if (records.length === 0) return () => null;
  const facts = new Map<string, { [property: string]: { value: number; text: string; origin: Origin } }>();
  const listed = new Set<string>();
  for (const g of records) {
    const widget = String(g.widget);
    if (g.property === 'listed') listed.add(widget.replace(/:\d+$/, ''));
    const all = facts.get(widget) ?? {};
    all[String(g.property)] = { value: g.value, text: g.text ?? '', origin: g.origin };
    facts.set(widget, all);
  }
  const timings = new Map<string, GeometryRecord>();
  for (const g of model.resources.geometry) if (g.page === TIMING_LIMITS) timings.set(`${g.widget}:${String(g.property)}`, g);
  const family10 = [...timings.keys()].some((k) => k.endsWith(':limits-family10'));
  const at = (q: Question): string => `${q.storage?.offset}:${q.storage?.width}`;

  // The records speak about one store: the one in which most of them find their prompt.
  const votes = new Map<string, number>();
  for (const set of model.formSets) for (const form of set.forms) for (const i of form.items) {
    if (i.kind === 'numeric' && i.storage && i.promptId !== 0 && facts.has(`${at(i)}:${i.promptId}`)) votes.set(i.storage.varStoreId, (votes.get(i.storage.varStoreId) ?? 0) + 1);
  }
  const store = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (store === undefined) return () => null;

  const ranges = new Map<string, { min: number; max: number; origin: Origin }>();
  const own = new Map<string, { q: Question; prompt: string }>();
  for (const set of model.formSets) {
    const table = model.stringTables.find((t) => t.id === set.stringTableId);
    const english = table?.languages[Object.keys(table.languages).find((l) => /^en/i.test(l)) ?? ''] ?? {};
    for (const form of set.forms) {
      const lowPower = /LPDDR/i.test(english[form.titleId] ?? '');
      for (const i of form.items) {
        if (i.kind !== 'numeric' || !i.storage) continue;
        const prompt = english[i.promptId] ?? '';
        if (i.storage.varStoreId === store) { own.set(i.key, { q: i, prompt }); continue; }
        // "tRFC1" of the vendor's page and "Trfc1" of the chip manufacturer's page are the same register.
        if (lowPower || !i.range || !/^\s*t[a-z]/i.test(prompt) || i.range.max <= i.range.min || i.range.max >= 0xffff) continue;
        const name = plainName(prompt);
        const have = ranges.get(name);
        ranges.set(name, { min: Math.min(have?.min ?? i.range.min, i.range.min), max: Math.max(have?.max ?? 0, i.range.max), origin: { ...i.origin, tag: 'inferred', rule: 'limits-of-the-chip-manufacturers-page' } });
      }
    }
  }

  const chipset = platformOf(model.identity).chipset ?? '';
  const made = new Map<string, NumberEntry | null>();
  const make = ({ q, prompt }: { q: Question; prompt: string }, set: string): NumberEntry | null => {
    const f = facts.get(`${at(q)}:${q.promptId}`) ?? [...facts].find(([w, x]) => x['steps'] && w.startsWith(`${at(q)}:`))?.[1];
    if (f?.['steps']) return steppedEntry({ steps: f['steps'].text, flags: f['flags']?.value ?? 0, unit: f['unit']?.text ?? '', names: f['names']?.text ?? '' }, f['steps'].origin);
    // Numbers that are always grayed out are displays, and limits from the form itself are the real ones.
    const full = Math.min(2 ** (8 * (q.storage?.width ?? 2)) - 1, 0xffff);
    if (!q.range || q.range.max < full || q.range.min === q.range.max || q.radix === 'hex') return null;
    const timing = timings.get(`${at(q)}:${set}`) ?? (set === 'limits-family10' && family10 ? undefined : timings.get(`${at(q)}:limits`));
    const [low, high, step, divisor] = (timing?.text ?? '').split(',').map(Number);
    if (timing && high! > low! && step! > 0) return limitedEntry(low!, high!, timing.origin, divisor, '', step);
    const guess = (rule: string): Origin => ({ tag: 'inferred', rule });
    const known = q.storage?.width === 2 ? FROM_CODE.find((x) => x.chipset.test(chipset) && x.prompt.test(prompt.trim())) : undefined;
    if (known) return limitedEntry(known.min, known.max, guess('limits-of-the-same-chipset'), known.divisor, known.unit, known.grid ?? 1);
    const graphics = q.storage?.width === 4 && /^GFX Clock/i.test(prompt.trim()) ? facts.get(GRAPHICS_CLOCK)?.['limits'] : undefined;
    const ends = graphics?.text.split(',').map(Number);
    if (ends?.length === 2 && ends[1]! > ends[0]!) return limitedEntry(ends[0]!, ends[1]!, graphics!.origin, 1, '', 1);
    if (f?.['zeroIsAuto'] && q.storage?.width === 4) return limitedEntry(CLOCK.min, CLOCK.max, guess('plausible-clock-limits'), UNIT, 'MHz');
    // A few voltages are handled outside the table, so their steps are not known.
    if (/voltage$/i.test(prompt.trim()) && !/profile/i.test(prompt) && q.storage?.width === 2) return steppedEntry({ steps: '50000,500,301', flags: 0x40e, unit: 'V', names: '' }, guess('plausible-voltage'));
    const always = PLAUSIBLE.find((x) => x.always && x.prompt.test(prompt.trim()));
    if (always) return limitedEntry(always.min, always.max, guess('plausible-limits'));
    const clock = q.storage?.width === 4 ? OLD_CLOCKS.find((x) => x.prompt.test(prompt.trim())) : undefined;
    if (clock) return limitedEntry(clock.min, clock.max, guess('plausible-clock-limits'), clock.divisor, clock.unit);
    if (!listed.has(at(q))) return null;
    const name = plainName(prompt);
    const r = ranges.get(name) ?? ranges.get(ALIAS[name] ?? '');
    if (r) return limitedEntry(Math.max(1, r.min), r.max, r.origin);
    const p = PLAUSIBLE.find((x) => x.prompt.test(prompt));
    return p ? limitedEntry(p.min, p.max, guess('plausible-limits')) : null;
  };
  return (key) => {
    const cpu = processor();
    const set = cpu === 'Rocket Lake' ? 'limits-11' : ['Deneb', 'Propus', 'Thuban'].includes(cpu) ? 'limits-family10' : 'limits-10';
    const have = made.get(`${set}:${key}`);
    if (have !== undefined) return have;
    const q = own.get(key);
    const entry = q ? make(q, set) : null;
    made.set(`${set}:${key}`, entry);
    return entry;
  };
}
