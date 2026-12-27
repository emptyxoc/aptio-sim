import type { Expr, FirmwareModel, HardwareState } from '@aptio/contracts';
import { englishTable } from './rows.ts';

/**
 * A form can hold one setting several times: same name, same place in the variable, other options. Conditions on a byte that a
 * driver writes at start leave one of them. MSI Z75A-G43 has "Adjust CPU Ratio" for each highest ratio from 16 to 63; the Z490
 * boards have "DRAM Frequency" for processors with and without gears. With 0 in that byte all of them show, which no board does.
 */
export interface Alternative {
  varStoreId: string;
  offset: number;
  /** Values that leave exactly one of the settings, ascending. */
  values: number[];
  /** The byte is the processor's highest ratio. */
  ratio: boolean;
}

const MAX_GROUPS = 400;

/** The value of a condition, or null when it has a part that is not known here. */
function evaluate(expr: Expr, valueOf: (questionId: number) => number | null): boolean | null {
  const stack: number[] = [];
  const two = (f: (a: number, b: number) => boolean): boolean => {
    const b = stack.pop(); const a = stack.pop();
    if (a === undefined || b === undefined) return false;
    stack.push(f(a, b) ? 1 : 0);
    return true;
  };
  for (const op of expr) {
    let ok = true;
    if (op.op === 'eqIdVal' || op.op === 'eqIdValList' || op.op === 'questionRef1') {
      const v = valueOf(op.questionId);
      if (v === null) return null;
      stack.push(op.op === 'questionRef1' ? v : op.op === 'eqIdVal' ? Number(v === op.value) : Number(op.values.includes(v)));
    } else if (op.op === 'uint') stack.push(Number(op.value));
    else if (op.op === 'true' || op.op === 'false') stack.push(op.op === 'true' ? 1 : 0);
    else if (op.op === 'not') { const a = stack.pop(); if (a === undefined) return null; stack.push(a ? 0 : 1); }
    else if (op.op === 'and') ok = two((a, b) => !!a && !!b);
    else if (op.op === 'or') ok = two((a, b) => !!a || !!b);
    else if (op.op === 'equal') ok = two((a, b) => a === b);
    else if (op.op === 'notEqual') ok = two((a, b) => a !== b);
    else if (op.op === 'lessThan') ok = two((a, b) => a < b);
    else if (op.op === 'lessEqual') ok = two((a, b) => a <= b);
    else if (op.op === 'greaterThan') ok = two((a, b) => a > b);
    else if (op.op === 'greaterEqual') ok = two((a, b) => a >= b);
    else return null;
    if (!ok) return null;
  }
  return stack.length === 1 ? stack[0] !== 0 : null;
}

export function findAlternatives(model: Pick<FirmwareModel, 'formSets' | 'stringTables'>): Alternative[] {
  const out = new Map<string, Alternative>();
  let groups = 0;
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const hidden = new Map<number, { varStoreId: string; offset: number }>();
    const standard = new Map<number, number>();
    for (const form of formSet.forms) for (const item of form.items) {
      if (item.kind === 'subtitle' || item.kind === 'text') continue;
      const value = item.defaults?.standard;
      standard.set(item.questionId, typeof value === 'number' || typeof value === 'boolean' ? Number(value) : 0);
      if (item.storage?.width === 1 && (text[item.promptId] ?? '').trim() === '') hidden.set(item.questionId, item.storage);
    }
    for (const form of formSet.forms) {
      const same = new Map<string, Expr[][]>();
      for (const item of form.items) {
        if ((item.kind !== 'oneOf' && item.kind !== 'numeric') || !item.storage) continue;
        const prompt = (text[item.promptId] ?? '').trim();
        if (prompt === '') continue;
        const key = `${prompt}\n${item.storage.varStoreId}+${item.storage.offset}`;
        same.set(key, [...(same.get(key) ?? []), item.visibility.suppressIf]);
      }
      for (const [key, all] of same) {
        if (all.length < 2 || groups++ > MAX_GROUPS) continue;
        /** How many show, or null when a condition is not understood. */
        const shown = (questionId: number, value: number): number | null => {
          let n = 0;
          for (const conditions of all) {
            const results = conditions.map((e) => evaluate(e, (q) => (q === questionId ? value : standard.get(q) ?? null)));
            if (results.includes(true)) continue;
            if (results.includes(null)) return null;
            n++;
          }
          return n;
        };
        if ((shown(-1, 0) ?? 0) < 2) continue;
        // A byte that is alone in its condition says more than one that acts together with a setting.
        const alone = new Set(all.flat().filter((e) => e.length === 1 || e.length === 3 && e[1]!.op === 'uint').flatMap((e) => ('questionId' in e[0]! ? [e[0].questionId] : [])));
        const bytes = [...new Set(all.flat(2).flatMap((op) => ('questionId' in op && hidden.has(op.questionId) ? [op.questionId] : [])))].sort((a, b) => Number(alone.has(b)) - Number(alone.has(a)));
        for (const q of bytes) {
          const values = Array.from({ length: 255 }, (_x, i) => i + 1).filter((v) => shown(q, v) === 1);
          if (values.length === 0) continue;
          const place = hidden.get(q)!;
          const at = `${place.varStoreId}+${place.offset}`;
          if (!out.has(at)) out.set(at, { varStoreId: place.varStoreId, offset: place.offset, values, ratio: /ratio/i.test(key.split('\n')[0]!) && all.length > 3 });
          break;
        }
      }
    }
  }
  return [...out.values()];
}

export function alternativeValue(a: Alternative, { cpu }: HardwareState): number {
  if (!a.ratio) return a.values[0]!;
  const unlocked = cpu.manufacturer === 'AMD' || /\d(?:K[FS]?|XE?)\b/.test(cpu.model);
  // Intel's own mark for a processor without a limit is a ratio of 63.
  return (unlocked ? a.values.find((v) => v >= 60) : undefined) ?? a.values.find((v) => v >= cpu.currentRatio) ?? a.values.at(-1)!;
}

/** AMD families 10h, 12h, 14h, 15h and 16h: the boards before Ryzen that take processors of more than one. */
const AMD_FAMILIES = new Set([16, 18, 20, 21, 22]);

/** Nameless bytes that conditions compare with AMD family numbers only (MSI 970A SLI Krait: 16 and 21, in two variables). */
export function findFamilyBytes(model: Pick<FirmwareModel, 'formSets' | 'stringTables'>): { varStoreId: string; offset: number }[] {
  const out = new Map<string, { varStoreId: string; offset: number }>();
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const compared = new Map<number, Set<number>>();
    const items = formSet.forms.flatMap((f) => f.items);
    for (const item of items) for (const op of [...item.visibility.suppressIf, ...item.visibility.grayOutIf].flat()) {
      if (!('questionId' in op)) continue;
      const values = compared.get(op.questionId) ?? new Set<number>();
      compared.set(op.questionId, values);
      if (op.op === 'eqIdVal') values.add(op.value); else if (op.op === 'eqIdValList') for (const v of op.values) values.add(v); else values.add(-1);
    }
    for (const item of items) {
      if (item.kind === 'subtitle' || item.kind === 'text' || item.storage?.width !== 1 || (text[item.promptId] ?? '').trim() !== '') continue;
      const values = compared.get(item.questionId);
      if (values && values.has(16) && values.has(21) && [...values].every((v) => AMD_FAMILIES.has(v))) out.set(`${item.storage.varStoreId}+${item.storage.offset}`, item.storage);
    }
  }
  return [...out.values()].map(({ varStoreId, offset }) => ({ varStoreId, offset }));
}

/** Base plus extended family of the CPUID signature, or null for other makers. */
export function amdFamily({ cpu }: HardwareState): number | null {
  const id = Number.parseInt(cpu.cpuid, 16);
  return cpu.manufacturer === 'AMD' && Number.isFinite(id) ? ((id >> 8) & 15) + ((id >> 20) & 255) : null;
}
