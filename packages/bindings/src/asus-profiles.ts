import type { FirmwareModel, FormItem, HardwareState, MemoryProfile, Question } from '@aptio/contracts';
import { englishTable } from './rows.ts';

type Model = Pick<FirmwareModel, 'formSets' | 'stringTables'>;
const LINE = /^\s*(?:(?:XMP|X\.M\.P\.|D\.O\.C\.P) )?DDR\d-%4d %d-%d-%d-%d$/;
const SELECTOR = /^(?:X\.?M\.?P\.?|D\.?O\.?C\.?P\.?|EXPO)$/;

const isQuestion = (i: FormItem): i is Question => i.kind !== 'subtitle' && i.kind !== 'text';

export function profilesOf(state: HardwareState, kind: 'XMP' | 'EXPO'): MemoryProfile[] {
  return state.memory.profiles.filter((p) => (kind === 'EXPO' ? p.kind === 'EXPO' : p.kind === 'XMP' || p.kind === 'DOCP'));
}

/**
 * ASUS boards for Intel processors offer "XMP" under "Ai Overclock Tuner" only while a byte of the drivers is not 0. "Profile #1"
 * and "#2" below it are hidden for 2 and for 1, so the byte has one bit for each profile; the setup of the Z890 Apex tests it
 * the same way. Up to the 7 series the whole row exists twice instead, with and without "X.M.P.".
 */
export function findXmpBytes(model: Model): { varStoreId: string; offset: number }[] {
  const out = new Map<string, { varStoreId: string; offset: number }>();
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const name = (id: number): string => (text[id] ?? '').trim();
    const items = formSet.forms.flatMap((f) => f.items).filter(isQuestion);
    const tuners = items.filter((i) => i.kind === 'oneOf' && /^Ai Overclock Tuner$/i.test(name(i.promptId)));
    if (tuners.length === 0) continue;
    const places = new Map(items.flatMap((i) => (i.storage?.width === 1 && name(i.promptId) === '' ? [[i.questionId, i.storage] as const] : [])));
    const at = (p: { varStoreId: string; offset: number }): string => `${p.varStoreId}+${p.offset}`;
    /** Bytes that hide a copy of the row unless they are 0: the copy without XMP. */
    const without = new Set(tuners.flatMap((t) => t.visibility.suppressIf.flatMap(([a, b, c]) => {
      const place = a?.op === 'eqIdVal' && a.value === 0 && b?.op === 'not' ? places.get(a.questionId) : undefined;
      return place && (c === undefined || c.op === 'true') ? [at(place)] : [];
    })));
    for (const tuner of tuners) for (const option of tuner.options ?? []) {
      if (!/^X\.?M\.?P\.?(?: II?)?$/i.test(name(option.textId))) continue;
      const own = option.suppressIf.length > 0;
      for (const e of own ? option.suppressIf : tuner.visibility.suppressIf) {
        const op = e[0];
        const place = e.length === 1 && op?.op === 'eqIdVal' && op.value === 0 ? places.get(op.questionId) : undefined;
        // Other bytes hide the row too, such as the one for "ROG Certified" modules.
        if (place && (own || without.has(at(place)))) out.set(at(place), { varStoreId: place.varStoreId, offset: place.offset });
      }
    }
  }
  return [...out.values()];
}

/**
 * The driver writes the profiles over the options "Profile #1" and so on: "XMP DDR4-%4d %d-%d-%d-%d", then "-%dN" and "-%d.%02dV"
 * for each value the module gives. A DDR5 module gives two voltages. DDR4 modules give no command rate; for DDR5 it is left out
 * as well, because not every module has it.
 */
export function asusProfileTexts(model: Pick<FirmwareModel, 'driverLines'>, question: Question | undefined, prompt: string, options: readonly { value: unknown; text: string }[], state: HardwareState): Map<unknown, string> | null {
  const line = model.driverLines?.find((l) => LINE.test(l))?.trim();
  if (!line || !question || !SELECTOR.test(prompt.trim())) return null;
  const numbers = options.map((o) => /^Profile #(\d)$/.exec(o.text.trim())?.[1]);
  // Some lists start with "Profile #0", so the value names the profile, not the text.
  const known = profilesOf(state, /^EXPO$/.test(prompt.trim()) ? 'EXPO' : 'XMP');
  const out = new Map<unknown, string>();
  options.forEach((o, i) => {
    const p = numbers[i] !== undefined && typeof o.value === 'number' ? known[o.value] : undefined;
    if (!p) return;
    const values = [p.speedMTs, p.timings.cl, p.timings.rcd, p.timings.rp, p.timings.ras];
    const volts = `-${p.voltage.toFixed(2)}V`;
    const { generation } = state.memory;
    out.set(o.value, line.replace(/%4?d/g, () => String(values.shift())) + (generation === 'DDR3' ? `-${state.memory.timings.cr}N` : '') + volts + (generation === 'DDR5' ? volts : ''));
  });
  return out.size > 0 ? out : null;
}
