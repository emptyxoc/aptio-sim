import type { FirmwareModel } from '@aptio/contracts';
import { englishTable } from './rows.ts';

/**
 * ASRock's "Fan Step Up" and "Step Down" offer ten options that say "%s". The setup driver copies twenty strings over
 * twenty others in the same order ("0 Sec", "2.1 Sec", ... on B460M Pro4, 19154; "Level 0" ... on Z590 OC Formula,
 * 17C00, and Z890 Taichi, 1A864). The first ten belong to the CPU fan, as each option names its own string.
 */
const COUNT = 20;
const TIME = /^(?:\d+(?:\.\d+)? Sec|Level \d)$/;
const NEAR = 200;

/** Texts of the options by value, for each question that has such options. */
export function asrockSteps(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'interface'>): Map<string, Map<unknown, string>> {
  const out = new Map<string, Map<unknown, string>>();
  if (model.interface.vendor !== 'asrock') return out;
  for (const formSet of model.formSets) {
    const words = englishTable(model, formSet);
    const at = (id: number): string => (words[id] ?? '').trim();
    /** First string of a run of exactly twenty around this one, or null. */
    const runAround = (id: number, fits: (text: string) => boolean): number | null => {
      let [from, to] = [id, id];
      while (id - from < COUNT && fits(at(from - 1))) from--;
      while (to - id < COUNT && fits(at(to + 1))) to++;
      return to - from + 1 === COUNT ? from : null;
    };
    for (const item of formSet.forms.flatMap((f) => f.items)) {
      if (item.kind !== 'oneOf' || !/ Step (?:Up|Down)$/.test(at(item.promptId)) || !item.options?.length || !item.options.every((o) => at(o.textId) === '%s')) continue;
      const first = runAround(item.options[0]!.textId, (t) => t === '%s');
      if (first === null) continue;
      let source: number | null = null;
      for (let id = first - 1; id > first - NEAR && source === null; id--) if (TIME.test(at(id))) source = runAround(id, (t) => TIME.test(t)) ?? 0;
      if (!source || item.options.some((o) => o.textId < first || o.textId >= first + COUNT)) continue;
      out.set(item.key, new Map(item.options.map((o) => [o.value, at(source + o.textId - first)])));
    }
  }
  return out;
}
