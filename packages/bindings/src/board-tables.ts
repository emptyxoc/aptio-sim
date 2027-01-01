import type { FirmwareModel } from '@aptio/contracts';
import { cleanText, englishTable } from './rows.ts';

const SECTIONS: [RegExp, string][] = [[/^system information$/i, 'system'], [/^(?:desktop|base)? ?board information$/i, 'board'], [/^chassis information$/i, 'chassis']];
const FIELDS: Record<string, string> = {
  manufacturer: 'manufacturer', 'product name': 'product', version: 'version', 'serial number': 'serial', 'sku number': 'sku', family: 'family', 'asset tag': 'asset',
};
const OPEN = /^n\/a$/i;

/**
 * MSI's page "DMI Information": the setup copies the texts of the board's SMBIOS tables over each "N/A". On newer boards a
 * long text has the line below its name. The UUID is made from the network address, so it stays open.
 */
export function boardTableLines(model: FirmwareModel): Map<string, { prompt: string } | { valueText: string }> {
  const out = new Map<string, { prompt: string } | { valueText: string }>();
  const tables = model.identity.boardTables?.value;
  if (!tables || model.interface.vendor !== 'msi') return out;
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const say = (id: number): string => cleanText(text[id] ?? '');
    for (const form of formSet.forms) {
      if (!/^DMI Information$/i.test(say(form.titleId))) continue;
      let section: string | undefined;
      form.items.forEach((item, i) => {
        const prompt = say(item.promptId);
        if (item.kind === 'subtitle' && prompt !== '') section = SECTIONS.find(([re]) => re.test(prompt))?.[1];
        const field = FIELDS[prompt.replace(/ ?:$/, '').toLowerCase()];
        const value = section && field ? tables[`${section}.${field}`] : undefined;
        if (item.kind !== 'text' || value === undefined) return;
        if (OPEN.test(say(item.textId))) { out.set(item.key, { valueText: value }); return; }
        const next = form.items[i + 1];
        if (next?.kind === 'text' && OPEN.test(say(next.promptId))) out.set(next.key, { prompt: value });
      });
    }
  }
  return out;
}
