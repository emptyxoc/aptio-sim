import type { FirmwareModel, HardwareState } from '@aptio/contracts';
import type { DetectedByte } from './asus-amd.ts';
import { englishTable } from './rows.ts';

/**
 * Gigabyte boards for AMD processors: beside the abilities (see `machine.ts`) the variable "ProcMitAttrib" holds the
 * processor kind, the dies and a lock. The setup copies them from another driver, and their places differ between
 * versions, so each is read from the rows it hides. All values are inferred from those rows.
 */
const STORE = /^ProcMitAttrib$/;

const group = (s: HardwareState): number => (Number.parseInt(s.cpu.cpuid, 16) || 0) >>> 8;
const low = (s: HardwareState): number => ((Number.parseInt(s.cpu.cpuid, 16) || 0) >>> 4) & 15;
const dies = (s: HardwareState): number => Math.max(1, Math.ceil(s.cpu.cores / 8));

/** As in MSI's driver: only 4 has "XMP High Frequency Support" (Zen 2), only 4 and 6 have a ratio for each die. */
const AM4_KINDS: Record<number, number> = { 0x660f: 0, 0x800f: 1, 0x810f: 2, 0x820f: 2, 0x870f: 4, 0x860f: 5, 0xa20f: 6, 0xa50f: 7 };
export const am4Kind = (s: HardwareState): number | null => (group(s) === 0x800f && low(s) === 8 ? 3 : AM4_KINDS[group(s)] ?? null);

/**
 * 4 has the memory rows of AMD's own Granite Ridge page (a drive strength for each power state), 2 and 3 those of
 * Phoenix (one for each signal), which leaves 1 for Raphael. 3 has no ratio, as the small Phoenix.
 */
const am5Kind = (s: HardwareState): number | null => {
  switch (group(s)) {
    case 0xa60f: return 1;
    case 0xa70f: return low(s) === 5 ? 2 : 3;
    case 0xb40f: return 4;
    default: return null;
  }
};

/** The first generations with stacked cache have a locked ratio. */
const locked = (s: HardwareState): number => (/X3D/i.test(s.cpu.model) && (group(s) === 0xa20f || group(s) === 0xa60f) ? 1 : 0);
/** Two core complexes on a die ended with Zen 2. */
const oneComplex = (s: HardwareState): number => (group(s) === 0x800f || group(s) === 0x870f ? 0 : 1);

interface Use { prompt: string; values: readonly number[]; negated: boolean }

const every = (uses: readonly Use[], prompt: RegExp, ok: (u: Use) => boolean): boolean => uses.length > 0 && uses.every((u) => prompt.test(u.prompt) && ok(u));
const only = (u: Use, value: number): boolean => u.values.length === 1 && u.values[0] === value;

function meaning(uses: readonly Use[]): DetectedByte['value'] | null {
  const die = /^CCD(\d+) (?:CCX\d+ +)?Ratio$/.exec(uses[0]?.prompt ?? '')?.[1];
  if (die !== undefined && every(uses, new RegExp(`^CCD${die} `), (u) => u.negated && only(u, 1))) return (s) => (Number(die) < dies(s) ? 1 : 0);
  if (every(uses, /^CCD\d+ CCX1 +Ratio$/, (u) => !u.negated && only(u, 1))) return oneComplex;
  const has = (prompt: RegExp, ok: (u: Use) => boolean): boolean => uses.some((u) => prompt.test(u.prompt) && ok(u));
  if (has(/^XMP High Frequency Support$/, (u) => !u.negated && [0, 1, 2, 3].every((v) => u.values.includes(v)) && !u.values.includes(4))) return am4Kind;
  if (has(/^Core Tuning Config/, (u) => u.negated && only(u, 4)) && has(/^Processor CK ODT impedance$/, (u) => !u.negated && u.values.includes(1) && u.values.includes(4))) return am5Kind;
  const ratio = (u: Use): boolean => (u.negated ? only(u, 0) : u.values.includes(1) && !u.values.includes(3) && !u.values.includes(0));
  if (has(/^CPU Ratio Mode$/, ratio) && has(/^CPU Clock Ratio$/, ratio) && has(/^CPU Vcore$/, ratio)) return locked;
  return null;
}

export function findGigabyteBytes(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores'>): DetectedByte[] {
  const stores = new Set(model.varStores.filter((v) => STORE.test(v.name ?? '')).map((v) => v.id));
  if (stores.size === 0) return [];
  const found = new Map<string, { varStoreId: string; offset: number; uses: Use[] }>();
  for (const formSet of model.formSets) {
    const items = formSet.forms.flatMap((f) => f.items);
    const places = new Map<number, { varStoreId: string; offset: number }>();
    for (const i of items) if (i.kind !== 'subtitle' && i.kind !== 'text' && i.storage?.width === 1 && stores.has(i.storage.varStoreId)) places.set(i.questionId, i.storage);
    if (places.size === 0) continue;
    const text = englishTable(model, formSet);
    for (const i of items) {
      const prompt = (text[i.promptId] ?? '').trim();
      for (const e of i.visibility.suppressIf) e.forEach((op, n) => {
        if (op.op !== 'eqIdVal' && op.op !== 'eqIdValList') return;
        const place = places.get(op.questionId);
        if (!place) return;
        const key = `${place.varStoreId}+${place.offset}`;
        const entry = found.get(key) ?? { varStoreId: place.varStoreId, offset: place.offset, uses: [] };
        found.set(key, entry);
        entry.uses.push({ prompt, values: op.op === 'eqIdVal' ? [op.value] : op.values, negated: e[n + 1]?.op === 'not' });
      });
    }
  }
  return [...found.values()].flatMap(({ varStoreId, offset, uses }) => { const value = meaning(uses); return value ? [{ varStoreId, offset, value }] : []; });
}
