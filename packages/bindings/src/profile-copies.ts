import type { Expr, FirmwareModel, HardwareState, Question } from '@aptio/contracts';
import { cleanText, englishTable } from './rows.ts';

type Place = { varStoreId: string; offset: number };
/** The byte has this value while the modules hold 0, 1 or at least 2 profiles. */
export interface CopyByte extends Place { values: [number, number, number] }

const PROMPT = /^(?:Extreme Memory Profile ?\(X\.?M\.?P\.?\)|Load XMP Setting)$/i;

/** How many profiles a copy of the setting offers, or null for another list, such as one with AMD's own profile. */
function offered(options: string[]): 1 | 2 | null {
  if (options.some((t) => /AMP/.test(t))) return null;
  const numbers = options.flatMap((t) => { const m = /Profile ?(\d)\b/i.exec(t); return m ? [Number(m[1])] : []; });
  if (numbers.length > 0) return Math.max(...numbers) === 1 ? 1 : Math.max(...numbers) === 2 ? 2 : null;
  return options.length === 2 && options.includes('Enabled') ? 1 : null;
}

/**
 * ASRock up to the 200 series and AM4, and MSI's 7 series, hold the XMP setting twice, with one profile and with two, and
 * show the copy that fits the modules. Three forms of conditions were seen:
 *   one byte, "b in {0, 2}" and "b in {0, 1}"; one byte, "b = 1, not" and "b = 3, not"; two bytes, "a = 0 or b = 1" and "b = 0".
 */
export function findProfileCopies(model: Pick<FirmwareModel, 'formSets' | 'stringTables'>): CopyByte[] {
  const out = new Map<string, CopyByte>();
  const put = (p: Place | undefined, values: CopyByte['values']): void => { if (p) out.set(`${p.varStoreId}+${p.offset}`, { varStoreId: p.varStoreId, offset: p.offset, values }); };
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const places = new Map<number, Place>();
    const copies: { count: 1 | 2; conditions: Expr[] }[] = [];
    for (const form of formSet.forms) for (const item of form.items) {
      if (item.kind === 'subtitle' || item.kind === 'text') continue;
      if (item.storage?.width === 1 && (text[item.promptId] ?? '').trim() === '') places.set(item.questionId, item.storage);
      if (item.kind !== 'oneOf' || !PROMPT.test(cleanText(text[item.promptId] ?? ''))) continue;
      const count = offered(((item as Question).options ?? []).map((o) => cleanText(text[o.textId] ?? '')));
      if (count !== null) copies.push({ count, conditions: item.visibility.suppressIf });
    }
    /** The value a one-byte condition asks for. */
    const wanted = new Map<number, [number | null, number | null]>();
    const firstOf = new Map<number, number>();
    const second = new Set<number>();
    for (const { count, conditions } of copies) for (const e of conditions) {
      const [a, b] = e;
      let value: number | null = null;
      if (a?.op === 'eqIdValList' && e.length === 1 && a.values.length === 2 && a.values.includes(0)) value = a.values.includes(1) ? 2 : a.values.includes(2) ? 1 : null;
      else if (a?.op === 'eqIdVal' && a.value > 0 && e.length === 2 && b?.op === 'not') value = a.value;
      if (value !== null && a && 'questionId' in a) {
        const w = wanted.get(a.questionId) ?? [null, null];
        w[count - 1] = value;
        wanted.set(a.questionId, w);
      } else if (count === 1 && a?.op === 'eqIdVal' && a.value === 0 && b?.op === 'eqIdVal' && b.value === 1 && e[2]?.op === 'or') firstOf.set(a.questionId, b.questionId);
      else if (count === 2 && a?.op === 'eqIdVal' && a.value === 0) second.add(a.questionId);
    }
    for (const [id, [one, two]] of wanted) if (one !== null && two !== null && one !== two) put(places.get(id), [0, one, two]);
    for (const [a, b] of firstOf) if (second.has(b)) { put(places.get(a), [0, 1, 1]); put(places.get(b), [0, 0, 1]); }
  }
  return [...out.values()];
}

const XMP_VERSION = { DDR3: '1.3', DDR4: '2.0', DDR5: '3.0' } as const;

/**
 * ASRock's lists hold templates: "XMP %d.%d Profile 2: DDR4-%d %d-%d-%d-%d %d.%dV", on AM5 "XMP1-%d ..." and "EXPO-%d ...", with room
 * for more profiles than a module has. Null for an entry without a profile; that the driver leaves it out is inferred.
 */
export function asrockProfileTexts(options: readonly { value: unknown; text: string }[], state: HardwareState): Map<unknown, string | null> | null {
  const out = new Map<unknown, string | null>();
  const { profiles, generation } = state.memory;
  let expo = 0;
  for (const o of options) {
    const text = cleanText(o.text);
    const m = /^(?:(XMP) %d\.%d Profile (\d)(?:: DDR\d-%d %d-%d-%d-%d %d\.%dV)?|(?:(XMP)(\d)|(EXPO)|DDR\d)-%d %d-%d-%d-%d %d\.%dV)$/.exec(text);
    if (!m) continue;
    const kind = m[1] ?? m[3] ?? m[5] ?? 'JEDEC';
    const nth = kind === 'EXPO' ? expo++ : Number(m[2] ?? m[4] ?? 1) - 1;
    const p = profiles.filter((x) => x.kind === kind)[nth];
    if (!p) { out.set(o.value, null); continue; }
    const values = [...(m[1] ? [XMP_VERSION[generation]] : []), p.speedMTs, p.timings.cl, p.timings.rcd, p.timings.rp, p.timings.ras, p.voltage.toFixed(2)];
    out.set(o.value, text.replace(/%d(?:\.%d)?/g, () => String(values.shift())));
  }
  return out.size > 0 ? out : null;
}
