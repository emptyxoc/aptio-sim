import type { Expr, FirmwareModel, HardwareState } from '@aptio/contracts';
import { englishTable } from './rows.ts';
import { amdFamily } from './alternatives.ts';

/**
 * ASUS boards for AMD processors keep what a driver found out in the variable "AutoDetectData". Which rows the
 * setup shows depends on it. The place of a byte moves from version to version, so its meaning is read from the
 * conditions that use it. Only the processor kind always stands at offset 1.
 */
const STORE = 'AutoDetectData';
const KIND_OFFSET = 1;

/**
 * The processor kind, by CPUID without the low digit of the model and the stepping. Read from the driver's CPUID
 * comparisons: bits on B550-F 1004, B550-Plus 3645, Crosshair VII 6102 and WRX80E 1901; plain numbers on B450M-A 4645.
 */
const BITS: Record<number, number> = { 0x660f: 1, 0x800f: 2, 0x810f: 0x10, 0x820f: 0x20, 0x830f: 0x80, 0x870f: 0x80, 0x860f: 0x100, 0xa00f: 0x100, 0xa20f: 0x200, 0xa50f: 0x400 };
/** Refreshed models have an 8 as the low digit of the model: Pinnacle Ridge and Picasso. */
const BITS_REFRESH: Record<number, number> = { 0x800f: 4, 0x810f: 0x40 };
const NUMBERS: Record<number, number> = { 0x660f: 1, 0x800f: 2, 0x810f: 3, 0x820f: 4, 0x870f: 5, 0x860f: 6, 0xa20f: 7, 0xa50f: 8 };
/**
 * AM5. Not read from code: inferred from the rows. 2 and 16 have the full PCIe lanes, 16 has the Granite Ridge rows,
 * 4 and 8 share the voltages of Phoenix, 32 and 64 the separate read and write timings of the small Zen 5 parts.
 */
const AM5_BITS: Record<number, number> = { 0xa60f: 2, 0xa70f: 4, 0xb40f: 0x10, 0xb20f: 0x20, 0xb60f: 0x40 };

/** X399 has its kind at offset 0. Inferred: 2 and 5 share all Zen rows, 5 adds the "Performance Enhancer" of Zen+. */
const X399_KINDS: Record<number, number> = { 0x800f: 2 };

const SETTINGS = 'VARSTORE_OCMR_SETTINGS_NAME';

const WITH_GRAPHICS = new Set([0x660f, 0x810f, 0x820f, 0x860f, 0xa50f]);

type Value = (state: HardwareState) => number | null;
export interface DetectedByte { varStoreId: string; offset: number; value: Value }

const group = (state: HardwareState): number => (Number.parseInt(state.cpu.cpuid, 16) || 0) >>> 8;
const refreshed = (state: HardwareState): boolean => (((Number.parseInt(state.cpu.cpuid, 16) || 0) >>> 4) & 15) === 8;

function kindOf(state: HardwareState, numbered: boolean): number {
  const id = group(state);
  if (numbered) return NUMBERS[id] ?? 0;
  return AM5_BITS[id] ?? (refreshed(state) ? BITS_REFRESH[id] : undefined) ?? BITS[id] ?? 0;
}

/**
 * The driver writes "CPU Core Ratio" over "> CPU Core Ratio" for the kinds from Picasso on, as those have no
 * "Custom CPU Core Ratio" above it (mask 3C0h on B550-F 1004).
 */
export const hasPlainRatio = (state: HardwareState): boolean => state.cpu.manufacturer === 'AMD' && kindOf(state, false) >= 0x40;

const dies = (state: HardwareState): number => Math.ceil(state.cpu.cores / 8);
/** Zen 2 has two core complexes on a die, Zen 3 and later one. */
const complexes = (state: HardwareState): number => (amdFamily(state) === 0x17 ? 2 : 1);

interface Term { offset: number; values: number[]; negated: boolean }

/** "x is one of these" or "x is none of these" about a single byte, or null for every other condition. */
function single(expr: Expr, places: ReadonlyMap<number, number>): Term | null {
  const [first, second] = expr;
  if (!first || expr.length > 2 || (second && second.op !== 'not')) return null;
  if (first.op !== 'eqIdVal' && first.op !== 'eqIdValList') return null;
  const offset = places.get(first.questionId);
  if (offset === undefined) return null;
  return { offset, values: first.op === 'eqIdVal' ? [first.value] : [...first.values], negated: second !== undefined };
}

/** The bytes of "AutoDetectData" whose meaning the conditions of this firmware show. */
export function findDetectedBytes(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores'>): DetectedByte[] {
  const stores = new Set(model.varStores.filter((v) => v.name === STORE).map((v) => v.id));
  if (stores.size === 0) return [];
  const out = new Map<string, DetectedByte>();
  for (const formSet of model.formSets) {
    const items = formSet.forms.flatMap((f) => f.items);
    const places = new Map<number, number>();
    let varStoreId = '';
    for (const i of items) {
      if (i.kind === 'subtitle' || i.kind === 'text' || !i.storage || !stores.has(i.storage.varStoreId)) continue;
      places.set(i.questionId, i.storage.offset);
      varStoreId = i.storage.varStoreId;
    }
    if (places.size === 0) continue;
    const text = englishTable(model, formSet);
    const add = (offset: number, value: Value): void => {
      const key = `${varStoreId}+${offset}`;
      if (offset !== KIND_OFFSET && offset !== KIND_OFFSET + 1 && !out.has(key)) out.set(key, { varStoreId, offset, value });
    };
    const kinds = new Set<number>();
    for (const item of items) {
      const prompt = (text[item.promptId] ?? '').trim();
      const terms = item.visibility.suppressIf.flatMap((e) => { const t = single(e, places); return t ? [t] : []; });
      for (const e of item.visibility.suppressIf) for (const op of e) {
        if ((op.op === 'eqIdVal' || op.op === 'eqIdValList') && places.get(op.questionId) === KIND_OFFSET) for (const v of op.op === 'eqIdVal' ? [op.value] : op.values) kinds.add(v);
        // D.O.C.P. rows for the first profile, both and the second: each is hidden for the other two values and for 0.
        if (op.op !== 'eqIdValList' || !/^D\.?O\.?C\.?P\.?$/i.test(prompt) || item.kind !== 'oneOf') continue;
        const offset = places.get(op.questionId);
        const left = [1, 2, 3].filter((v) => !op.values.includes(v));
        if (offset === undefined || !op.values.includes(0) || left.length !== 1) continue;
        // One bit for each profile.
        add(offset, (s) => (1 << Math.min(s.memory.profiles.filter((p) => p.kind === 'XMP' || p.kind === 'DOCP').length, 2)) - 1);
      }
      for (const t of terms) {
        if (t.values.length === 2 && t.values.includes(0x17) && t.values.includes(0x19)) add(t.offset, amdFamily);
        else if (t.negated && t.values.length === 1 && t.values[0] === 1 && prompt === 'GPU Boost') add(t.offset, (s) => (WITH_GRAPHICS.has(group(s)) ? 1 : 0));
        else if (t.negated && prompt === 'CCD Control' && t.values.includes(16) && t.values.includes(12)) add(t.offset, (s) => s.cpu.cores);
      }
      const absent = terms.filter((t) => !t.negated && t.values.length === 1 && t.values[0] === 0);
      const die = /^CCD ?(\d)$/.exec(prompt);
      if (die && absent.length === 1) add(absent[0]!.offset, (s) => (Number(die[1]) < dies(s) ? 1 : 0));
    }
    // A complex is known by its row, which also names the byte of its die.
    const dieBytes = new Map<number, number>();
    for (const item of items) {
      const die = /^CCD ?(\d)$/.exec((text[item.promptId] ?? '').trim());
      if (!die) continue;
      for (const e of item.visibility.suppressIf) { const t = single(e, places); if (t && !t.negated && t.values[0] === 0) dieBytes.set(t.offset, Number(die[1])); }
    }
    for (const item of items) {
      const complex = /^CCX ?(\d) Ratio$/.exec((text[item.promptId] ?? '').trim());
      if (!complex) continue;
      const offsets = item.visibility.suppressIf.flatMap((e) => { const t = single(e, places); return t && !t.negated && t.values.length === 1 && t.values[0] === 0 ? [t.offset] : []; });
      const die = offsets.map((o) => dieBytes.get(o)).find((d) => d !== undefined);
      const own = offsets.filter((o) => !dieBytes.has(o));
      if (die !== undefined && own.length === 1) add(own[0]!, (s) => (die < dies(s) && Number(complex[1]) < complexes(s) ? 1 : 0));
    }
    if (kinds.size === 0) {
      const first = new Set(items.flatMap((i) => i.visibility.suppressIf.flatMap((e) => e.flatMap((op) => (op.op === 'eqIdVal' || op.op === 'eqIdValList') && places.get(op.questionId) === 0 ? (op.op === 'eqIdVal' ? [op.value] : op.values) : []))));
      if (first.has(2) && first.has(5) && [...first].every((v) => v === 1 || v === 2 || v === 5)) out.set(`${varStoreId}+0`, { varStoreId, offset: 0, value: (s) => (group(s) === 0x800f && refreshed(s) ? 5 : X399_KINDS[group(s)] ?? 0) });
      continue;
    }
    const numbered = [3, 5, 6, 7].some((n) => kinds.has(n));
    out.set(`${varStoreId}+${KIND_OFFSET}`, { varStoreId, offset: KIND_OFFSET, value: (s) => kindOf(s, numbered) & 0xff });
    if (!numbered && [...kinds].some((k) => k > 0xff)) out.set(`${varStoreId}+${KIND_OFFSET + 1}`, { varStoreId, offset: KIND_OFFSET + 1, value: (s) => kindOf(s, numbered) >>> 8 });
  }
  return [...out.values()];
}

/**
 * AM5: bytes without a visible setting inside the settings variable itself. "May overclock" bytes hide the memory
 * speed, the ratio and Precision Boost Overdrive while they are not 1, "has profiles" bytes hide DOCP and EXPO at 0.
 * An A620 chipset has no processor overclocking, so its bytes stay as they are.
 */
export function findPermissionBytes(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores'>): DetectedByte[] {
  const stores = new Set(model.varStores.filter((v) => v.name === SETTINGS).map((v) => v.id));
  if (stores.size === 0 || !model.varStores.some((v) => v.name === STORE)) return [];
  const out = new Map<string, DetectedByte>();
  for (const formSet of model.formSets) {
    const items = formSet.forms.flatMap((f) => f.items);
    const text = englishTable(model, formSet);
    const visible = new Set<string>();
    const places = new Map<number, { varStoreId: string; offset: number }>();
    for (const i of items) {
      if (i.kind === 'subtitle' || i.kind === 'text' || !i.storage || !stores.has(i.storage.varStoreId)) continue;
      if ((text[i.promptId] ?? '').trim() !== '') visible.add(`${i.storage.varStoreId}+${i.storage.offset}`);
      else if (i.storage.width === 1) places.set(i.questionId, i.storage);
    }
    for (const item of items) {
      const prompt = (text[item.promptId] ?? '').trim();
      const memory = prompt === 'Memory Frequency';
      const profile = /^(DOCP|EXPO)$/.exec(prompt)?.[1];
      if (!memory && !profile && prompt !== 'CPU Core Ratio' && prompt !== 'Precision Boost Overdrive') continue;
      for (const e of item.visibility.suppressIf) for (const [n, op] of e.entries()) {
        const place = op.op === 'eqIdVal' ? places.get(op.questionId) : undefined;
        if (op.op !== 'eqIdVal' || !place) continue;
        const key = `${place.varStoreId}+${place.offset}`;
        if (visible.has(key) || out.has(key)) continue;
        const add = (value: Value): void => { out.set(key, { varStoreId: place.varStoreId, offset: place.offset, value }); };
        if (op.value === 1 && e.length === 2 && e[1]?.op === 'not') add(memory || profile ? () => 1 : (s) => (/A620/i.test(`${s.board.chipset} ${s.board.model}`) ? null : 1));
        else if (profile && op.value === 0 && n > 0 && e[n + 1]?.op === 'or') {
          add((s) => (1 << Math.min(s.memory.profiles.filter((p) => (profile === 'EXPO' ? p.kind === 'EXPO' : p.kind === 'XMP' || p.kind === 'DOCP')).length, 3)) - 1);
        }
      }
    }
  }
  return [...out.values()];
}
