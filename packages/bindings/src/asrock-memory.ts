import type { FirmwareModel, FormItem, HardwareState } from '@aptio/contracts';
import { isUnknown } from './computed.ts';
import { englishTable } from './rows.ts';
import { spdTiming } from './timings.ts';

/**
 * ASRock's pages "Memory Information", "DRAM Information" and "DRAM Profile Configuration" are rows that say "%s". The
 * setup driver (899407D7) replaces each one by a template of its own string table, always at the same distance. Read
 * from the calls in A320M-HDV, Z590 OC Formula, Z890 Taichi and X870E Taichi.
 */
export interface FilledLine { text: string; /** False when a value of the module is missing. */ known: boolean }
type Line = (state: HardwareState, slot: number) => FilledLine | null;
type Place = { varStoreId: string; offset: number };
type Profile = HardwareState['memory']['profiles'][number];
type Kind = 'JEDEC' | 'XMP' | 'EXPO';
type Value = string | number | null;

export interface AsrockMemory {
  lines: Map<string, Line>;
  /** Bytes that are 1 while the module has the nth profile of a kind; 0 hides its rows. */
  present: (Place & { kind: 'XMP' | 'EXPO'; nth: number })[];
  /** Forms with "Memory Slot Selection". */
  forms: Set<string>;
}

const SPEC = /%(?:0?\d*)[dxXsa]/g;
const MISSING = '-';

/** A template with its values. One that is missing keeps its width, so that the columns stay in place. */
function print(template: string, values: readonly Value[]): FilledLine {
  let at = 0;
  let known = true;
  const text = template.replace(SPEC, (spec) => {
    const value = values[at++] ?? null;
    const width = Number(/^%0?(\d+)/.exec(spec)?.[1] ?? 0);
    if (value === null) { known = false; return MISSING.padStart(width); }
    const shown = typeof value === 'number' && /x$/i.test(spec) ? value.toString(16) : String(value);
    return shown.padStart(width, spec[1] === '0' ? '0' : ' ');
  });
  return { text, known };
}

const profileOf = ({ memory }: HardwareState, kind: Kind, nth: number): Profile | undefined => memory.profiles.filter((p) => p.kind === kind)[nth - 1];
/** The driver writes 2133 and 2667 as 2132 and 2666: a speed that ends in 7 is lowered by one (Z590, 164AB). */
const speedOf = (p: Profile, lowered: boolean): number => (lowered && p.speedMTs % 10 === 7 ? p.speedMTs - 1 : p.speedMTs);
const volts = (v: number): [number, number] => { const all = Math.round(v * 100); return [Math.floor(all / 100), all % 100]; };

/** Values by the name of their column in the page's own heading. Null: not in the simulated module. */
function timingsFor(state: HardwareState, p: Profile): (name: string) => number | null {
  const clocks = (ns: number, least: number): number => Math.max(least, Math.ceil(ns * p.speedMTs / 2000 - 0.01));
  const five = state.memory.generation === 'DDR5';
  return (name) => {
    if (name === 'tCCD_L') return five ? clocks(5, 8) : Math.max(4, clocks(5, 5));
    if (name === 'tCCD_L_WR') return five ? clocks(20, 32) : null;
    if (name === 'tCCD_L_WR2') return five ? clocks(10, 16) : null;
    return spdTiming(name, state.memory, p)?.clocks ?? null;
  };
}

const COLUMNS: readonly (readonly [template: RegExp, names: readonly string[]])[] = [
  // "JEDEC Freq Volt tCL tRCD tRP tRAS tRC tRFC1/2/4 tRRD_L/S tFAW tCCD_L"
  [/^ #\d +%4d %01d\.%02d %3d %4d %3d %4d %3d +%3d\/%3d\/%3d +%4d%4d %4d %6d$/, ['Freq', 'Volt', 'tCL', 'tRCD', 'tRP', 'tRAS', 'tRC', 'tRFC1', 'tRFC2', 'tRFC4', 'tRRD_L', 'tRRD_S', 'tFAW', 'tCCD_L']],
  // "JEDEC Freq VDD VDDQ VPP tCL tRCD tRP tRAS tRC tWR tRFC1/2/SB VMC DPC"; the last two are not in every row.
  [/^ #\d +%4d %01d\.%02d %01d\.%02d %01d\.%02d(?: %\dd){6} %\dd[ /]%4d[ /]%4d(?: %01d\.%02d)?(?: %3d)?$/, ['Freq', 'Volt', 'Volt', 'VPP', 'tCL', 'tRCD', 'tRP', 'tRAS', 'tRC', 'tWR', 'tRFC1', 'tRFC2', 'tRFCSB']],
  // "XMP tRRD_L tCCD_L/L_WR/L_WR2 tWTR_L tWTR_S tFAW tRTP"
  [/^ #\d +%\dd %\dd[ /]%\dd[ /]%\dd %\dd %\dd %\dd %\dd$/, ['tRRD_L', 'tCCD_L', 'tCCD_L_WR', 'tCCD_L_WR2', 'tWTR_L', 'tWTR_S', 'tFAW', 'tRTP']],
  // "Freq tCL tRCD tRP tRAS tRC tWR tRFC1 tRFC2 tRFCSb"
  [/^(?:JEDEC|XMP|EXPO)(?: \d)? +%4d +%3d %4d %3d %4d %3d %3d +%\dd +%\dd +%\dd$/, ['Freq', 'tCL', 'tRCD', 'tRP', 'tRAS', 'tRC', 'tWR', 'tRFC1', 'tRFC2', 'tRFCSB']],
];
/** Nominal VPP of DDR5 modules (JESD79-5). */
const VPP = 1.8;

/** The row of one profile, or null when the template has another layout. */
function profileLine(template: string, kind: Kind, nth: number, short: string, lowered: boolean): Line | null {
  const names = COLUMNS.find(([layout]) => layout.test(template))?.[1];
  if (!names) return null;
  return (state, slot) => {
    if (isUnknown(state, 'memory.') || !state.memory.slots[slot]?.populated) return null;
    const p = profileOf(state, kind, nth);
    // The setup estimates JEDEC #2 and #3 for overclocking, by rules of its own.
    if (!p) return kind === 'JEDEC' ? print(template, []) : { text: short, known: true };
    const timing = timingsFor(state, p);
    return print(template, names.flatMap((name): Value[] => (name === 'Freq' ? [speedOf(p, lowered)] : name === 'Volt' ? volts(p.voltage) : name === 'VPP' ? volts(VPP) : [timing(name)])));
  };
}

const xmp = (s: HardwareState): boolean => s.memory.profiles.some((p) => p.kind === 'XMP');
const size = (mb: number): string => (mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`);
/** "PC4-25600 (1600 MHz)", from the driver's table. */
function bandwidth({ memory }: HardwareState): string | null {
  const p = memory.profiles.find((x) => x.kind === 'JEDEC');
  if (!p) return null;
  // 2133, 2667 and 2933 stand for thirds of 400.
  const exact = Math.round(p.speedMTs * 3 / 400) * 400 / 3;
  const speed = Math.abs(exact - p.speedMTs) < 1 ? exact : p.speedMTs;
  return `PC${memory.generation.slice(3)}-${Math.floor(speed * 8 + 0.01)} (${Math.floor(speed / 2 + 0.01)} MHz)`;
}

/**
 * Details of the module, by the words in front of the template. An id that the driver's tables do not list prints
 * nothing behind the words, and so does a name that the profile lacks (Z890, 17549 and 17959).
 */
const DETAILS: readonly (readonly [RegExp, (s: HardwareState, slot: number, template: string) => Value[]])[] = [
  [/^Manufacture /, (s, n) => [s.memory.slots[n]!.manufacturer]],
  [/^Module Type /, (s, _n, t) => [/%s/.test(t) ? s.memory.generation : null]],
  [/^Module Size /, (s, n, t) => [/%dGB$/.test(t) ? s.memory.slots[n]!.capacityMB / 1024 : size(s.memory.slots[n]!.capacityMB)]],
  [/^Bandwidth /, (s) => [bandwidth(s)]],
  [/^Part +Number /, (s, n) => [s.memory.slots[n]!.part]],
  [/^Rank /, (s, n) => [s.memory.slots[n]!.ranks]],
  [/^XMP 3\.0 Revision /, (s) => (xmp(s) ? [3, 0] : [])],
  [/^XMP Profile Name \d - %a$/, () => ['']],
];

function detailLine(template: string, sdram: boolean): Line {
  // No simulated module has a clock driver: then the three rows say so (Z890, 17DA8).
  if (/^CKD /.test(template)) return (state, slot) => (state.memory.slots[slot]?.populated ? { text: 'Empty', known: true } : null);
  const make = DETAILS.find(([words]) => words.test(template))?.[1];
  return (state, slot) => {
    if (isUnknown(state, 'memory.') || !state.memory.slots[slot]?.populated) return null;
    const values = make?.(state, slot, template) ?? [];
    return print(template, sdram && template.startsWith('Module Type') ? [`${String(values[0])} SDRAM`] : values);
  };
}

const known = new WeakMap<object, AsrockMemory>();

export function asrockMemory(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'interface'>): AsrockMemory {
  const have = known.get(model.formSets);
  if (have) return have;
  const out: AsrockMemory = { lines: new Map(), present: [], forms: new Set() };
  known.set(model.formSets, out);
  if (model.interface.vendor !== 'asrock') return out;
  for (const formSet of model.formSets) {
    const words = englishTable(model, formSet);
    const at = (id: number): string => words[id] ?? '';
    for (const form of formSet.forms) {
      const rows = form.items.filter((i) => (i.kind === 'text' || i.kind === 'subtitle') && at(i.promptId).trim() === '%s');
      if (rows.length < 5 || !form.items.some((i) => i.kind === 'oneOf' && at(i.promptId).trim() === 'Memory Slot Selection')) continue;
      out.forms.add(`${formSet.id}/${form.formId}`);
      // The headings of the optional timings go with them (X870E Taichi, FC1D and FCBF).
      for (const i of form.items) if ((i.kind === 'text' || i.kind === 'subtitle') && /^ +Freq /.test(at(i.promptId)) && /^Option +%4d/.test(at(i.promptId + 1))) out.lines.set(i.key, () => ({ text: '', known: true }));
      for (const row of rows) {
        const found = newerLine(row, at) ?? olderLine(row, at) ?? am5Line(row, at);
        if (!found) continue;
        out.lines.set(row.key, found.line);
        const { kind, nth = 1 } = found;
        if (!kind || kind === 'JEDEC') continue;
        // The further timings of EXPO are optional as well, and no simulated module has them.
        if (kind === 'EXPO' && /^ #\d +%[56]d/.test(at(row.promptId + 1))) continue;
        const bytes = hiddenBy(row, kind, nth);
        const q = bytes === null ? undefined : formSet.forms.flatMap((f) => f.items).find((i) => 'questionId' in i && i.questionId === bytes && 'storage' in i && i.storage?.width === 1);
        if (q && 'storage' in q && q.storage && !out.present.some((p) => p.varStoreId === q.storage!.varStoreId && p.offset === q.storage!.offset)) {
          out.present.push({ varStoreId: q.storage.varStoreId, offset: q.storage.offset, kind, nth });
        }
      }
    }
  }
  return out;
}

type Found = { line: Line; kind?: Kind; nth?: number };
type Words = (id: number) => string;

/** The question whose 0 hides the row of a profile. EXPO 1 is hidden when all EXPO questions are 0, its own first. */
function hiddenBy(row: FormItem, kind: Kind, nth: number): number | null {
  const own = row.visibility.suppressIf.find((e) => e.length === 1 || (kind === 'EXPO' && nth === 1));
  const first = own?.[0];
  return row.visibility.suppressIf.length === 1 && first?.op === 'eqIdVal' && first.value === 0 ? first.questionId : null;
}

/** Since the 600 series: a row, its template (for DDR4 and for DDR5 on boards with both), its short form. */
function newerLine(row: FormItem, at: Words): Found | null {
  const id = row.promptId;
  const next = at(id + 1);
  const heading = /^(?:JEDEC|SPD) +FREQ /i;
  if (heading.test(next)) {
    const both = heading.test(at(id + 2));
    return { line: (s) => (isUnknown(s, 'memory.') ? null : { text: both && s.memory.generation === 'DDR5' ? at(id + 2) : next, known: true }) };
  }
  const nth = Number(/^ #(\d) +%/.exec(next)?.[1] ?? 0);
  if (nth > 0) {
    // The heading over the group tells the kind.
    let kind: Kind | null = null;
    for (let i = id - 1; i > id - 24 && kind === null; i--) kind = (/^(JEDEC|XMP|EXPO)(?: |$)/.exec(at(i).replace(/^SPD /, 'JEDEC '))?.[1] as Kind | undefined) ?? null;
    if (!kind) return null;
    const second = new RegExp(`^ #${nth} +%`).test(at(id + 2));
    const short = at(id + (second ? 3 : 2));
    const shown = /^ #\d$/.test(short) ? short : '';
    const four = profileLine(next, kind, nth, shown, true);
    const five = second ? profileLine(at(id + 2), kind, nth, shown, true) : four;
    if (!four || !five) return null;
    return { line: (s, slot) => (s.memory.generation === 'DDR5' ? five : four)(s, slot), kind, nth };
  }
  // The details: as many rows as templates, 35 apart on Z890.
  const from = runStart(id, at);
  let to = id;
  while (at(to + 1).trim() === '%s' && to - from < 64) to++;
  const distance = to + 1 - from;
  return distance >= 20 && at(to + 1).startsWith('Manufacture ') ? { line: detailLine(at(id + distance), true) } : null;
}

/** First of the "%s" in a row that end at this string. */
function runStart(id: number, at: Words): number {
  let from = id;
  while (at(from - 1).trim() === '%s' && id - from < 64) from--;
  return from;
}

/** Up to the 500 series: eleven templates, then eleven rows; and five templates with two short forms, then five rows. */
function olderLine(row: FormItem, at: Words): Found | null {
  const id = row.promptId;
  const from = runStart(id, at);
  const n = id - from;
  if (at(from - 11).startsWith('Manufacture ') && at(from - 1).startsWith('SPD Ext') && n < 11) return { line: detailLine(at(id - 11), false) };
  if (!/^ #2$/.test(at(from - 1)) || !/^ #1$/.test(at(from - 2)) || at(from - 5) !== 'XMP' || n > 4) return null;
  const isXmp = n > 2;
  const line = profileLine(at(isXmp ? from - 7 + n : from - 8 + n), isXmp ? 'XMP' : 'JEDEC', isXmp ? n - 2 : n + 1, isXmp ? at(from - 5 + n) : '', true);
  return line && { line, kind: isXmp ? 'XMP' : 'JEDEC', nth: isXmp ? n - 2 : n + 1 };
}

/** AM5: rows for JEDEC 1 to 3, XMP 1 to 5, EXPO 0 and 1, then seven short forms, a heading and ten templates. */
function am5Line(row: FormItem, at: Words): Found | null {
  const id = row.promptId;
  for (let n = 0; n < 10; n++) {
    const first = id - n;
    if (at(first + 10) !== 'XMP 1' || !/^JEDEC +%4d/.test(at(first + 18))) continue;
    const [kind, nth]: [Kind, number] = n < 3 ? ['JEDEC', n + 1] : n < 8 ? ['XMP', n - 2] : ['EXPO', n - 7];
    const line = profileLine(at(id + 18), kind, nth, n < 3 ? '' : at(id + 7), false);
    return line && { line, kind, nth };
  }
  // The heading of the table.
  if (/^ +Freq +tCL /.test(at(id + 18)) && at(id + 11) === 'XMP 1') return { line: () => ({ text: at(id + 18), known: true }) };
  const module = [at(id - 2), at(id - 3)];
  if (/^%s: %s %s, %s/.test(module[1]!) && /^%s %s, %s/.test(module[0]!)) {
    return { line: (s, slot) => { const m = s.memory.slots[slot]; return isUnknown(s, 'memory.') || !m?.populated ? null : print(module[0]!, [m.manufacturer, m.part]); } };
  }
  // "Module manufacturer recommends ..." and the optional timings of EXPO: no simulated module has them, and the row stays empty.
  if (/^Module manufacturer recommends/.test(at(id - 2)) && at(id - 1).trim() === '%s' || /^Option +%4d/.test(at(id - 1))) return { line: (s, slot) => (isUnknown(s, 'memory.') || !s.memory.slots[slot]?.populated ? null : { text: '', known: true }) };
  if (/^Option +%4d/.test(at(id - 2))) return { line: (s, slot) => (isUnknown(s, 'memory.') || !s.memory.slots[slot]?.populated ? null : { text: profileOf(s, 'EXPO', 1) ? 'EXPO Rev: 1.0' : '', known: true }) };
  return null;
}
