import type { FirmwareModel, FormItem, HardwareState } from '@aptio/contracts';
import { cpuInfo } from '@aptio/hardware-sim';
import { amdFamily } from './alternatives.ts';
import { isUnknown } from './computed.ts';
import { cleanText, englishTable } from './rows.ts';
import { timingOf } from './timings.ts';

/**
 * Two ASUS pages are lists of empty lines that the setup driver fills with whole sentences. The sentences below are
 * those of the driver in Sabertooth 990FX 1604; which line gets which one follows from the order of the string numbers:
 * its table (file offset 12ED8 of the PE32) lists the memory lines in that order.
 */
export type Line = (state: HardwareState, slot: number) => string | null;
type Place = { varStoreId: string; offset: number };

const pad = (v: number, n: number): string => String(v).padStart(n);

/** Ways of the caches: L1 code, L1 data, L2, L3. From AMD's processor manuals by family. */
const WAYS: Record<number, readonly [number, number, number, number]> = {
  0x10: [2, 2, 16, 48], 0x12: [2, 2, 16, 0], 0x14: [2, 8, 16, 0], 0x15: [2, 4, 16, 64], 0x16: [2, 8, 16, 0], 0x17: [8, 8, 8, 16], 0x19: [8, 8, 8, 16], 0x1a: [8, 12, 16, 16],
};

const cpuLine = (make: (state: HardwareState) => string | null): Line => (state) => (isUnknown(state, 'cpu') ? '' : make(state) ?? '');
const cache = (name: string, n: 0 | 1 | 2 | 3): Line => cpuLine((state) => {
  const { cpu } = state;
  const info = cpuInfo(cpu.model);
  const family = amdFamily(state) ?? 0;
  // Two cores of family 15h share the code cache and the L2.
  const units = family === 0x15 ? Math.max(1, cpu.cores >> 1) : cpu.cores;
  const kb = n === 0 ? (info ? info.l1CodeKB * cpu.cores / units : 0) : n === 1 ? info?.l1DataKB ?? 0 : n === 2 ? cpu.cacheL2KB / units : cpu.cacheL3KB;
  const ways = WAYS[family]?.[n];
  if (!kb || !ways) return `${name}: N/A`;
  return `${name}: ${n === 3 ? `${kb / 1024} MB` : `${Math.round(kb)} KB`}/${ways}-way`;
});
const CPU: readonly Line[] = [
  cpuLine(({ cpu }) => cpu.model),
  cpuLine(({ cpu, voltages }) => `${cpu.cores} Cores Running @ ${Math.round(cpu.currentRatio * cpu.bclkMHz)} MHz  ${Math.round((voltages['vcore'] ?? 0) * 1000)} mV`),
  cpuLine(({ cpu }) => { const mhz = Math.round(cpu.baseRatio * cpu.bclkMHz); return `Max Speed:${mhz} MHZ      Intended Speed:${mhz} MHZ`; }),
];
const MICROCODE = cpuLine(({ cpu }) => `Microcode Patch Level: ${cpu.microcode.toLowerCase()}`);
const CACHES: readonly Line[] = [cache('L1 Instruction Cache', 0), cache('       L1 Data Cache', 1), cache('            L2 Cache', 2), cache(' Total L3 Cache per Socket', 3)];

/** One memory line: a name of 23 places and a column for JEDEC and for each XMP profile. */
const memoryLine = (name: string, value: (x: HardwareState) => string | null): Line => (state, slot) => {
  const m = state.memory.slots[slot];
  if (!m?.populated) return '';
  const { profiles } = state.memory;
  const jedec = profiles.find((p) => p.kind === 'JEDEC');
  const columns = [jedec ?? profiles[0], ...profiles.filter((p) => p.kind === 'XMP').slice(0, 2)];
  const texts = columns.map((p) => (p ? value({ ...state, memory: { ...state.memory, speedMTs: p.speedMTs, timings: { ...state.memory.timings, ...p.timings }, activeProfile: p.id }, voltages: { ...state.voltages, dram: p.voltage } }) : null));
  if (texts[0] === null) return '';
  return name.padEnd(23) + texts.map((t, i) => (t ?? '').padStart(i === 0 ? 4 : 15)).join('');
};
const timing = (name: string, key: string = name): Line => memoryLine(name, (s) => { const n = timingOf(key, s); return n === null ? null : pad(n, 4); });
/** In the order of the string numbers. */
const MEMORY: readonly Line[] = [
  (state, slot) => (state.memory.slots[slot]?.populated ? `JEDEC ID              JEDEC${state.memory.profiles.filter((p) => p.kind === 'XMP').slice(0, 2).map((_p, i) => `         XMP #${i + 1}`).join('')}` : ''),
  memoryLine('Frequency(Mhz)', (s) => pad(Math.round(s.memory.speedMTs / 2), 4)), timing('CAS# Lantency(tCL)', 'CL'), timing('RAS# to CAS#(tRCD)'), timing('RAS# Precharge(tRP)'), timing('tRAS'),
  timing('Command Rate', 'CR'), timing('tCWL'), memoryLine('Voltage(V)', (s) => (s.voltages['dram'] ?? 0).toFixed(3)),
  timing('tRC'), timing('tRFC'), timing('tWTR'), timing('tRTP'), timing('tWR'), timing('tRRD'), timing('tFAW'),
];
/** String numbers of the sixteen lines as they stand on the page, counted from the first. */
const MEMORY_ORDER = [0, 1, 8, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14, 15, 7];

/**
 * Pages since 2013. The driver writes each sentence to a fixed string number, counted here from the heading: read from
 * the calls in Setup of ROG STRIX B850-I 1804 and PRIME B760M-F 1860, the older numbering from the order on the page.
 * Columns: "Frequency(MHz)   %4d        %4d        %4d", on DDR5 "Frequency(MHz)   %4d     %4d     %4d     %4d".
 */
type Columns = (s: HardwareState) => { heading: string; profiles: (HardwareState['memory']['profiles'][number] | undefined)[]; gap: number };
const SPD: Columns = ({ memory }) => {
  const jedec = memory.profiles.find((p) => p.kind === 'JEDEC') ?? memory.profiles[0];
  const xmp = memory.profiles.filter((p) => p.kind === 'XMP');
  const five = memory.generation === 'DDR5';
  if (xmp.length === 0) return { heading: 'JEDEC ID        JEDEC', profiles: [jedec], gap: 0 };
  return five ? { heading: 'JEDEC ID        JEDEC    XMP#1    XMP#2    XMP#3', profiles: [jedec, xmp[0], xmp[1], xmp[2]], gap: 5 }
    : { heading: 'JEDEC ID        JEDEC      XMP #1      XMP #2', profiles: [jedec, xmp[0], xmp[1]], gap: 8 };
};
const EXPO: Columns = ({ memory }) => {
  const expo = memory.profiles.filter((p) => p.kind === 'EXPO');
  return { heading: expo.length > 0 ? 'EXPO ID         Profile#0     Profile#1' : '', profiles: expo.length > 0 ? [expo[0], expo[1]] : [], gap: 11 };
};
const newHeading = (columns: Columns): Line => (s, slot) => (s.memory.slots[slot]?.populated ? columns(s).heading : '');
const newLine = (columns: Columns, name: string, value: (s: HardwareState) => number | null): Line => (s, slot) => {
  if (!s.memory.slots[slot]?.populated) return '';
  const { profiles, gap } = columns(s);
  const numbers = profiles.map((p) => (p ? value({ ...s, memory: { ...s.memory, speedMTs: p.speedMTs, timings: { ...s.memory.timings, ...p.timings } }, voltages: { ...s.voltages, dram: p.voltage } }) ?? 0 : 0));
  if (numbers.length === 0) return '';
  const volts = name.endsWith('(V)');
  return name.padEnd(volts ? 16 : 17) + numbers.map((n) => (volts ? n.toFixed(3) : pad(n, 4))).join(' '.repeat(volts ? gap - 1 : gap));
};
const newTiming = (columns: Columns, name: string, key = name): Line => newLine(columns, name, (s) => timingOf(key, s));
const clock = (columns: Columns): Line => newLine(columns, 'Frequency(MHz)', (s) => Math.round(s.memory.speedMTs / 2));
const volts = newLine(SPD, 'Voltage(V)', (s) => s.voltages['dram'] ?? 0);
const kitTimings = (columns: Columns): Line[] => [newTiming(columns, 'tCL', 'CL'), ...['tRCD', 'tRP', 'tRAS', 'tRC'].map((n) => newTiming(columns, n))];
const rate = newTiming(SPD, 'Command Rate', 'CR');
/** Offsets 0 to 21 of the older numbering. */
const OLDER: readonly Line[] = [newHeading(SPD), clock(SPD), ...kitTimings(SPD), rate, volts, ...['tWR', 'tRRD', 'tRFC', 'tWTR', 'tRTP', 'tFAW', 'tCWL', 'tRRD_S', 'tRRD_L', 'tRFC1', 'tRFC2', 'tRFC4', 'tCCD_L'].map((n) => newTiming(SPD, n))];
const byGeneration = (five: Line | null, four: Line | null): Line => (s, slot) => (s.memory.generation === 'DDR5' ? five : four)?.(s, slot) ?? '';
/** Offsets of the numbering on boards since LGA1700 and AM5. The lines behind 24 were not told apart, they stay empty. */
const NEWER: Record<number, Line> = Object.fromEntries([
  [0, newHeading(SPD)],
  ...[clock(SPD), ...kitTimings(SPD), newTiming(SPD, 'tWR')].map((five, n): [number, Line] => [n + 2, byGeneration(five, [clock(SPD), volts, ...kitTimings(SPD)][n]!)]),
  [16, byGeneration(null, rate)], [17, newHeading(EXPO)],
  ...[clock(EXPO), ...kitTimings(EXPO), newTiming(EXPO, 'tWR')].map((line, n): [number, Line] => [n + 18, line]),
]);

const NEW_MODULE: Record<string, (s: HardwareState, slot: number, gigabytes: boolean) => string | null> = {
  Vendor: (s, n) => s.memory.slots[n]!.manufacturer, Manufacturer: (s, n) => s.memory.slots[n]!.manufacturer, 'Part Number': (s, n) => s.memory.slots[n]!.part,
  'Module Size': (s, n, gigabytes) => (gigabytes ? `${s.memory.slots[n]!.capacityMB / 1024}GB` : `${s.memory.slots[n]!.capacityMB}MB`),
  'Maximum Bandwidth': (s) => `${Math.round((s.memory.profiles.find((p) => p.kind === 'JEDEC')?.speedMTs ?? s.memory.speedMTs) / 2)}MHz`,
  Type: (s) => (s.memory.generation === 'DDR5' ? 'DDR5 UDIMM' : s.memory.generation),
  'SPD Ext.': (s) => (s.memory.profiles.some((p) => p.kind === 'XMP') ? 'XMP' : null),
  'XMP Rev.': (s) => (s.memory.profiles.some((p) => p.kind === 'XMP') ? { DDR3: '1.3', DDR4: '2.0', DDR5: '3.0' }[s.memory.generation] : null),
  'EXPO Rev.': (s) => (s.memory.profiles.some((p) => p.kind === 'EXPO') ? '1.0' : null),
};

const MODULE: Record<string, (s: HardwareState, slot: number) => string | null> = {
  Manufacturer: (s, n) => s.memory.slots[n]!.manufacturer, 'Module Size': (s, n) => `${pad(s.memory.slots[n]!.capacityMB, 5)} MBytes`,
  'Maximum Bandwidth': (s) => `${pad(Math.round(Math.max(...s.memory.profiles.filter((p) => p.kind === 'JEDEC').map((p) => p.speedMTs), 0) / 2) || Math.round(s.memory.speedMTs / 2), 4)} Mhz`,
  'Part Number': (s, n) => s.memory.slots[n]!.part, 'SPD Ext.': (s) => (s.memory.profiles.some((p) => p.kind === 'XMP') ? 'XMP' : null),
  'XMP Rev.': (s) => (s.memory.profiles.some((p) => p.kind === 'XMP') ? { DDR3: '1.3', DDR4: '2.0', DDR5: '3.0' }[s.memory.generation] : null),
};

export interface AsusLines { lines: Map<string, Line>; /** Bytes that hide the rows while the chosen slot is empty. */ module: (Place & { value: (s: HardwareState) => number })[]; /** Forms with a list of slots. */ forms: Set<string> }

const known = new WeakMap<object, AsusLines>();

export function asusLines(model: Pick<FirmwareModel, 'formSets' | 'stringTables'>): AsusLines {
  const have = known.get(model.formSets);
  if (have) return have;
  const out: AsusLines = { lines: new Map(), module: [], forms: new Set() };
  known.set(model.formSets, out);
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    for (const form of formSet.forms) {
      const title = cleanText(text[form.titleId] ?? '');
      const of = (i: FormItem): string => cleanText(text[i.promptId] ?? '');
      if (title === 'CPU Configuration') cpuPage(form.items, of, out);
      else if (title === 'ASUS SPD Information') memoryPage(form.items, of, out, `${formSet.id}/${form.formId}`);
    }
  }
  return out;
}

function cpuPage(items: readonly FormItem[], of: (i: FormItem) => string, out: AsusLines): void {
  const lines = items.filter((i) => i.kind === 'subtitle');
  const heading = lines.findIndex((i) => /^-+ Cache per Core -+$/.test(of(i)));
  if (heading < 0) return;
  const uses = new Map<number, number>();
  for (const i of lines) uses.set(i.promptId, (uses.get(i.promptId) ?? 0) + 1);
  // Lines for distance share one string, those a driver fills have their own.
  const own = (i: FormItem): boolean => i.promptId !== 0 && uses.get(i.promptId) === 1 && /^(?:0|N\/A)?$/.test(of(i));
  const before = lines.slice(0, heading);
  const microcode = before.findIndex((i) => /not loaded$/i.test(of(i)));
  const first = before.slice(0, microcode).filter(own);
  const caches = lines.slice(heading + 1).filter(own);
  if (microcode < 0 || first.length !== CPU.length || caches.length !== CACHES.length) return;
  first.forEach((i, n) => out.lines.set(i.key, CPU[n]!));
  out.lines.set(before[microcode]!.key, MICROCODE);
  // The strings of the data cache come first, its line second.
  caches.forEach((i, n) => out.lines.set(i.key, CACHES[n]!));
}

function memoryPage(items: readonly FormItem[], of: (i: FormItem) => string, out: AsusLines, id: string): void {
  const lines = items.filter((i) => i.kind === 'subtitle' && of(i) === '');
  const base = lines[0]?.promptId ?? 0;
  const old = lines.length === MEMORY_ORDER.length && lines.every((i, n) => i.promptId - base === MEMORY_ORDER[n]);
  if (old) lines.forEach((i, n) => out.lines.set(i.key, MEMORY[MEMORY_ORDER[n]!]!));
  else if (!newLines(lines, out)) return;
  /** Z170 holds a set for DDR3 and one for DDR4 modules, told apart by this byte. */
  const twoKinds = items.some((i) => i.kind === 'subtitle' && i.visibility.suppressIf.some((e) => e.length === 1 && e[0]!.op === 'eqIdVal' && e[0]!.value === 2));
  const gigabytes = !old && !items.some((i) => of(i) === 'Type') && items.some((i) => of(i) === 'ASUS Checksum');
  out.forms.add(id);
  for (const i of items) {
    if (i.kind !== 'text') continue;
    const given = 'textId' in i && of({ ...i, promptId: i.textId } as FormItem) !== '';
    const name = of(i);
    const make = given ? undefined : old ? MODULE[name] : NEW_MODULE[name] && ((s: HardwareState, slot: number): string | null => NEW_MODULE[name]!(s, slot, gigabytes));
    if (make) out.lines.set(i.key, (s, slot) => (s.memory.slots[slot]?.populated ? make(s, slot) ?? '' : ''));
    const op = i.visibility.suppressIf.length === 1 && i.visibility.suppressIf[0]!.length === 1 ? i.visibility.suppressIf[0]![0]! : null;
    if (op?.op !== 'eqIdVal' || op.value !== 0) continue;
    const by = items.find((q) => q.kind !== 'subtitle' && q.kind !== 'text' && q.questionId === op.questionId);
    if (by && by.kind !== 'subtitle' && by.kind !== 'text' && by.storage?.width === 1 && of(by) === '' && !out.module.some((p) => p.offset === by.storage!.offset && p.varStoreId === by.storage!.varStoreId)) {
      out.module.push({ varStoreId: by.storage.varStoreId, offset: by.storage.offset, value: (s) => (twoKinds && s.memory.generation !== 'DDR3' ? 2 : 1) });
    }
  }
}

/** False when the page has another numbering, so that nothing is written to a wrong line. */
function newLines(lines: readonly FormItem[], out: AsusLines): boolean {
  const own = lines.filter((i) => i.promptId !== 0);
  const [first, second, third] = [own[0]?.promptId ?? 0, own[1]?.promptId ?? 0, own[2]?.promptId ?? 0];
  // The second line is the frequency; after it comes the voltage, which has a late number in the older numbering.
  const base = third - second === 7 ? second - 1 : third - second === 1 && second - first === 2 ? first : null;
  if (base === null) return false;
  const table: Readonly<Record<number, Line>> = third - second === 7 ? OLDER : NEWER;
  own.forEach((i, n) => { const line = n === 0 || i.promptId === first ? table[0] : table[i.promptId - base]; if (line) out.lines.set(i.key, line); });
  return true;
}
