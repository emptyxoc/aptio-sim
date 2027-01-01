import type { FirmwareModel, HardwareState } from '@aptio/contracts';
import type { DetectedByte } from './asus-amd.ts';
import { am4Kind } from './gigabyte-amd.ts';
import { cleanText, englishTable } from './rows.ts';

/**
 * ASRock AM5 boards hide rows of "OC Tweaker" by bytes at the start of the variable "AOD_SETUP" (on AM4 the same name
 * belongs to AMD's own page). Each byte is found by the rows it hides. The values are inferred; the picture of an
 * X870E Taichi with a Ryzen 9000 shows "TDP to 105W", both CCD frequencies and "GFX Overclocking".
 */
const STORE = 'AOD_SETUP';

const family = (s: HardwareState): string => s.cpu.cpuid.slice(0, 4).toUpperCase();
const small = (s: HardwareState): boolean => /^A70F8/i.test(s.cpu.cpuid);

/** 3 has "ZEN5 Gaming Optimizations". 1 and 2 have the memory rows of Phoenix, 2 without a ratio. That leaves 0 for Raphael. */
function kind(s: HardwareState): number | null {
  if (family(s) === 'A60F') return 0;
  if (family(s) === 'B40F') return 3;
  return family(s) === 'A70F' ? (small(s) ? 2 : 1) : null;
}
const oneDie = (s: HardwareState): number => (s.cpu.cores <= 8 ? 1 : 0);
const graphics = (s: HardwareState): number => (/\d{4}F\b/.test(s.cpu.model) ? 0 : 1);
const locked = (s: HardwareState): number => (family(s) === 'A60F' && /X3D/i.test(s.cpu.model) ? 1 : 0);

const BY_ROW: readonly { prompt: RegExp; list: boolean; hides?: number; value: DetectedByte['value'] }[] = [
  { prompt: /^TDP to 105W$/, list: true, value: kind },
  { prompt: /^CCD1 \[CCX0 Frequency\]$/, list: false, hides: 1, value: oneDie },
  { prompt: /^GFX Overclocking$/, list: false, hides: 0, value: graphics },
  { prompt: /^CPU Overclocking$/, list: false, hides: 1, value: locked },
];

/**
 * AM4: a byte of the variable "DRAM" holds the type of the processor, and "DRAM Frequency" and the timings are hidden while it is 0.
 * Inferred to be the numbers of MSI and Gigabyte: only 4 and later have "SoC/Uncore OC Mode", only 4 and 6 (Zen 2 and 3)
 * "Load DRAM Profile", only 2 (Raven Ridge) the "UMA Frame buffer Size" of this page.
 */
export function findAsrockAm4Bytes(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores'>): DetectedByte[] {
  const stores = new Set(model.varStores.filter((v) => v.name === 'DRAM').map((v) => v.id));
  const out = new Map<string, DetectedByte>();
  if (stores.size > 0) for (const formSet of model.formSets) {
    const items = formSet.forms.flatMap((f) => f.items);
    const places = new Map<number, { varStoreId: string; offset: number }>();
    for (const i of items) if (i.kind !== 'subtitle' && i.kind !== 'text' && i.storage?.width === 1 && stores.has(i.storage.varStoreId)) places.set(i.questionId, i.storage);
    if (places.size === 0) continue;
    const text = englishTable(model, formSet);
    for (const i of items) {
      if (cleanText(text[i.promptId] ?? '') !== 'SoC/Uncore OC Mode') continue;
      for (const op of i.visibility.suppressIf.flat()) {
        const place = op.op === 'eqIdValList' && op.values.join() === '0,1,2,3' ? places.get(op.questionId) : undefined;
        if (place) out.set(`${place.varStoreId}+${place.offset}`, { varStoreId: place.varStoreId, offset: place.offset, value: am4Kind });
      }
    }
  }
  return [...out.values()];
}

export function findAsrockBytes(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores'>): DetectedByte[] {
  const stores = new Set(model.varStores.filter((v) => v.name === STORE).map((v) => v.id));
  if (stores.size === 0) return [];
  const out = new Map<string, DetectedByte>();
  for (const formSet of model.formSets) {
    const items = formSet.forms.flatMap((f) => f.items);
    const places = new Map<number, { varStoreId: string; offset: number }>();
    for (const i of items) if (i.kind !== 'subtitle' && i.kind !== 'text' && i.storage?.width === 1 && stores.has(i.storage.varStoreId)) places.set(i.questionId, i.storage);
    if (places.size === 0) continue;
    const text = englishTable(model, formSet);
    if (!items.some((i) => cleanText(text[i.promptId] ?? '') === 'TDP to 105W')) continue;
    for (const i of items) {
      const prompt = cleanText(text[i.promptId] ?? '');
      for (const row of BY_ROW) if (row.prompt.test(prompt)) for (const op of i.visibility.suppressIf.flat()) {
        const fits = row.list ? op.op === 'eqIdValList' && op.values.includes(0) && !op.values.includes(3) : op.op === 'eqIdVal' && op.value === row.hides;
        const place = fits && (op.op === 'eqIdVal' || op.op === 'eqIdValList') ? places.get(op.questionId) : undefined;
        if (place) out.set(`${place.varStoreId}+${place.offset}`, { varStoreId: place.varStoreId, offset: place.offset, value: row.value });
      }
    }
  }
  return [...out.values()];
}
