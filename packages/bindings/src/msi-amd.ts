import type { Expr, FirmwareModel, HardwareState } from '@aptio/contracts';
import type { DetectedByte } from './asus-amd.ts';
import type { Line } from './asus-lines.ts';
import { englishTable } from './rows.ts';

/**
 * MSI boards for AMD processors keep what the driver MsiOcDxe finds out in the variable "MsiOcInfoFlag". The overclocking
 * pages hold each row once per processor kind and hide it by this variable. The places were read from the code that fills
 * them (MS-7C91 1.L2 both setups, MS-7C02 J.B, MS-7E51 A.94) and are the same in the conditions of all AM4 and AM5 images seen.
 */
const STORE = 'MsiOcInfoFlag';

type Value = (state: HardwareState) => number | null;

const cpuid = (state: HardwareState): number => Number.parseInt(state.cpu.cpuid, 16) || 0;
const group = (state: HardwareState): number => cpuid(state) >>> 8;
const low = (state: HardwareState): number => (cpuid(state) >>> 4) & 15;
const stacked = (state: HardwareState): boolean => /X3D/i.test(state.cpu.model);
const dies = (state: HardwareState): number => Math.max(1, Math.ceil(state.cpu.cores / 8));
const flag = (yes: boolean): number => (yes ? 1 : 0);

/** Zen has Pinnacle Ridge under its own number, Raven Ridge and Picasso share one. */
const AM4_KINDS: Record<number, number> = { 0x660f: 0, 0x800f: 1, 0x810f: 2, 0x820f: 2, 0x870f: 4, 0x860f: 5, 0xa20f: 6, 0xa50f: 7 };
const am4Kind = (s: HardwareState): number => (group(s) === 0x800f && low(s) === 8 ? 3 : AM4_KINDS[group(s)] ?? 15);

const AM5_KINDS: Record<number, number> = { 0xa40f: 1, 0xa60f: 2, 0xa70f: 3, 0xb40f: 5, 0xb60f: 6 };
const am5Kind = (s: HardwareState): number => (group(s) === 0xa70f && low(s) === 8 ? 4 : AM5_KINDS[group(s)] ?? 0);

/** PCI device numbers of the chipset. The conditions name those of A320, A520 and A620; the others only have to differ. */
const CHIPSETS: Record<string, number> = { X370: 0x43b0, B350: 0x43b2, A320: 0x43b3, B450: 0x43c6, X470: 0x43c6, B550: 0x43e9, A520: 0x43ec, A620: 0x43fa };
const chipset = (s: HardwareState): number | null => CHIPSETS[/[ABX]\d{3}/.exec(s.board.chipset.toUpperCase())?.[0] ?? ''] ?? null;

const AM4_GRAPHICS = new Set([2, 5, 7]);
const am4Graphics = (s: HardwareState): boolean => AM4_GRAPHICS.has(am4Kind(s));
/** Processors with AMD's overclocking interface: a mask of package types in the driver, from Picasso on. */
const tunable = (s: HardwareState): boolean => am4Kind(s) >= 4 ? am4Kind(s) <= 7 : group(s) === 0x810f && low(s) === 8;

interface Field { offset: number; width?: 1 | 2; value: Value }

const AM4: readonly Field[] = [
  { offset: 1, value: am4Kind },
  // Highest graphics clock. Only "not 0" matters to the rows.
  { offset: 8, width: 2, value: (s) => (am4Graphics(s) ? 2000 : 0) },
  { offset: 10, width: 2, value: chipset },
  { offset: 12, value: (s) => flag(stacked(s)) },
  { offset: 17, width: 2, value: (s) => flag(am4Graphics(s)) },
  { offset: 38, value: (s) => flag(tunable(s)) },
  // Three answers of the processor's firmware. That they are "yes" is inferred.
  { offset: 39, value: (s) => flag(tunable(s)) },
  { offset: 40, value: (s) => flag(tunable(s)) },
  { offset: 41, value: (s) => flag(tunable(s)) },
  { offset: 88, value: (s) => s.cpu.cores },
  { offset: 89, value: (s) => (s.cpu.threads > s.cpu.cores ? 2 : 1) },
  { offset: 90, value: (s) => (am4Kind(s) >= 4 ? dies(s) : 0) },
  { offset: 92, value: (s) => flag(am4Kind(s) >= 4) },
  // The second core complex on a die ended with Zen 2.
  { offset: 93, value: (s) => flag(am4Kind(s) === 4) },
  { offset: 95, value: (s) => (am4Kind(s) >= 6 ? dies(s) : 0) },
];

const slot = (name: string): Value => (s) => flag(s.memory.slots.some((x) => x.populated && x.label.toUpperCase().endsWith(name)));
const one: Value = () => 1;

const AM5: readonly Field[] = [
  { offset: 1, value: am5Kind },
  { offset: 7, width: 2, value: () => 2200 },
  // Processor line; 40h marks stacked cache.
  { offset: 14, value: (s) => ({ 0xa60f: 2, 0xa70f: low(s) === 8 ? 7 : 4, 0xb40f: 10, 0xb60f: low(s) === 8 ? 4 : 7 }[group(s)] ?? 0xfe) | (stacked(s) ? 0x40 : 0) },
  { offset: 15, width: 2, value: chipset },
  { offset: 19, value: one },
  // Answers of the processor's firmware. Inferred: all "yes", but the ratio of the first stacked generation is locked.
  { offset: 20, value: (s) => flag(!(stacked(s) && group(s) === 0xa60f)) },
  ...[21, 22, 23, 24, 25, 26, 27, 28].map((offset): Field => ({ offset, value: one })),
  // Two bytes for each slot: a module is there, and its voltage chip can be set. The second one is inferred.
  ...['A1', 'A2', 'B1', 'B2'].flatMap((name, i): Field[] => [{ offset: 76 + 2 * i, value: slot(name) }, { offset: 77 + 2 * i, value: slot(name) }]),
  { offset: 148, width: 2, value: dies },
  { offset: 150, width: 2, value: one },
  { offset: 152, width: 2, value: (s) => flag(dies(s) > 1) },
  { offset: 154, width: 2, value: (s) => Math.ceil(s.cpu.cores / dies(s)) },
  { offset: 156, width: 2, value: (s) => s.cpu.cores },
];

/**
 * Older AM5 firmware has most fields one byte earlier, and the numbers of dies and cores as five single bytes whose
 * place differs. Read from the driver that fills them: MS-7E28 A.61 (107), MS-7E27 1.61 (121), MS-7D70 1.J3 (125).
 * MS-7D69 1.B1 (118) has them another three bytes earlier.
 */
function earlyAm5(widths: ReadonlyMap<number, number>): Field[] | null {
  const byte = (offset: number): boolean => widths.get(offset) === 1;
  let first = 100;
  while (first < 200 && ![0, 1, 2, 3, 4].every((n) => byte(first + n))) first++;
  const back = [0, 3].find((n) => byte(1) && [13, 18, 19, 57, 64].every((o) => byte(o - n)) && (n === 0 || widths.get(11) === 2));
  if (first === 200 || back === undefined) return null;
  const place = (offset: number): number => offset >= 148 ? first + (offset - 148) / 2 : offset >= 76 ? offset - 19 - back : offset >= 14 ? offset - 1 - back : offset;
  return AM5.filter((f) => f.offset !== 7).map(({ width, ...f }) => ({ ...f, offset: place(f.offset), ...(width && f.offset < 148 && { width }) }));
}

type Model = Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores'>;

function storesOf(model: Model): Map<string, { id: string; widths: Map<number, number>; digital: number[] }> {
  const out = new Map(model.varStores.filter((v) => v.name === STORE).map((v) => [v.id, { id: v.id, widths: new Map<number, number>(), digital: [] as number[] }]));
  if (out.size === 0) return out;
  for (const formSet of model.formSets) {
    const items = formSet.forms.flatMap((f) => f.items);
    const text = englishTable(model, formSet);
    const places = new Map<number, { store: string; offset: number }>();
    for (const i of items) {
      if (i.kind === 'subtitle' || i.kind === 'text' || !i.storage) continue;
      const store = out.get(i.storage.varStoreId);
      if (!store) continue;
      store.widths.set(i.storage.offset, i.storage.width);
      places.set(i.questionId, { store: store.id, offset: i.storage.offset });
    }
    for (const i of items) {
      if ((text[i.promptId] ?? '').trim() !== 'DigitALL Power') continue;
      for (const e of i.visibility.suppressIf) {
        const op = e[0];
        const place = e.length === 1 && op?.op === 'eqIdVal' && op.value === 0 ? places.get(op.questionId) : undefined;
        if (place) out.get(place.store)!.digital.push(place.offset);
      }
    }
  }
  return out;
}

/** The bytes of "MsiOcInfoFlag" for this firmware, or nothing when its layout is not a known one. */
export function findMsiBytes(model: Model): DetectedByte[] {
  const out: DetectedByte[] = [];
  for (const { id, widths, digital } of storesOf(model).values()) {
    const am5 = widths.get(148) === 2 && widths.has(19);
    const am4 = !am5 && widths.has(1) && widths.has(38) && widths.has(72) && widths.has(89);
    const fields = am5 ? AM5 : am4 ? AM4 : earlyAm5(widths);
    if (!fields) continue;
    for (const f of fields) {
      // A place the forms use with another width belongs to a layout that is not known.
      const width = widths.get(f.offset);
      if (width === undefined || width !== (f.width ?? 1)) continue;
      for (let n = 0; n < width; n++) out.push({ varStoreId: id, offset: f.offset + n, value: (s) => { const v = f.value(s); return v === null ? null : (v >>> (8 * n)) & 0xff; } });
    }
    // The voltage controller answered on the bus. Inferred: a board whose setup has its pages carries the chip.
    for (const offset of new Set(digital)) out.push({ varStoreId: id, offset, value: one });
  }
  return out;
}

/** Bit numbers whose absence hides a row: the list holds exactly the values without that bit. */
function missingBit(values: readonly number[]): number {
  for (let bit = 0; bit < 5; bit++) if (values.length >= 4 && values.every((v) => (v & (1 << bit)) === 0)) return bit;
  return -1;
}

/**
 * Below "A-XMP" and "EXPO" stand empty lines for the profiles of the modules: "Profile1: DDR4 3600MHz 16-16-16-36",
 * "Profile2: None". The template is the driver's own (`model.driverLines`).
 */
export function msiProfileLines(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores' | 'driverLines'>): Map<string, Line> {
  const out = new Map<string, Line>();
  const template = (model.driverLines ?? []).find((l) => /^Profile%d: DDR\d.*\d?d?V?$/.test(l) && !/ULL/.test(l));
  const stores = storesOf(model);
  if (!template || stores.size === 0) return out;
  const parts = template.split('%').length - 1;
  if (parts !== 6 && parts !== 8) return out;
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const items = formSet.forms.flatMap((f) => f.items);
    const places = new Map<number, string>();
    for (const i of items) if (i.kind !== 'subtitle' && i.kind !== 'text' && i.storage && stores.has(i.storage.varStoreId)) places.set(i.questionId, `${i.storage.varStoreId}+${i.storage.offset}`);
    // Which byte belongs to which kind is said by the setting above the lines.
    const kinds = new Map<string, 'XMP' | 'EXPO'>();
    for (const i of items) {
      const kind = i.kind === 'oneOf' ? /^(A-XMP|EXPO)$/.exec((text[i.promptId] ?? '').trim())?.[1] : undefined;
      if (!kind) continue;
      for (const e of i.visibility.suppressIf) {
        const op = e[0];
        const place = e.length === 1 && op?.op === 'eqIdVal' && op.value === 0 ? places.get(op.questionId) : undefined;
        if (place) kinds.set(place, kind === 'EXPO' ? 'EXPO' : 'XMP');
      }
    }
    for (const form of formSet.forms) {
      const seen = new Map<string, number>();
      for (const i of form.items) {
        if (i.kind !== 'text' || (text[i.promptId] ?? '').trim() !== '') continue;
        let place: string | undefined;
        let nth = -1;
        const others: Expr[] = [];
        for (const e of i.visibility.suppressIf) {
          // DDR5: "another profile is chosen, or this one does not exist".
          const listed = e.find((op) => op.op === 'eqIdValList' && missingBit(op.values) >= 0 && kinds.has(places.get(op.questionId) ?? ''));
          const op = e[0];
          if (listed?.op === 'eqIdValList') { place = places.get(listed.questionId); nth = missingBit(listed.values); }
          else if (e.length === 1 && op?.op === 'eqIdVal' && op.value === 0 && kinds.has(places.get(op.questionId) ?? '')) place ??= places.get(op.questionId);
          else others.push(e);
        }
        if (!place) continue;
        if (nth < 0) {
          const key = place + JSON.stringify(others);
          nth = seen.get(key) ?? 0;
          seen.set(key, nth + 1);
        }
        const kind = kinds.get(place)!;
        const at = nth;
        out.set(i.key, (s) => {
          const p = s.memory.profiles.filter((x) => (kind === 'EXPO' ? x.kind === 'EXPO' : x.kind === 'XMP' || x.kind === 'DOCP'))[at];
          if (!p) return `Profile${at + 1}: None`;
          const { cl, rcd, rp, ras } = p.timings;
          const cents = Math.round(p.voltage * 100);
          const values = [at + 1, p.speedMTs, cl, rcd, rp, ras, Math.floor(cents / 100), String(cents % 100).padStart(2, '0')];
          let n = 0;
          return template.replace(/%0?\d*d/g, () => String(values[n++]));
        });
      }
    }
  }
  return out;
}
