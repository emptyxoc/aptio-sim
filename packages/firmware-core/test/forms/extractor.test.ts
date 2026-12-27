import { createIfrTextExtractor } from '@aptio/parser-wasm';
import { FIXTURE_IDS, hasFixture, loadFixture } from '@aptio/test-corpus';
import { describe, expect, it } from 'vitest';
import { parseFormSets } from '../../src/forms/index.ts';
import { compareImage } from './extractor-compare.ts';

/**
 * Every opcode of our model against IFRExtractor-RS, an independent parser. Three images by default;
 * set APTIO_ALL_IMAGES=1 for all local ones.
 */
const COUNTS: Record<string, Record<string, number>> = {
  M7I_3503: { formSets: 12, forms: 126, items: 3605, options: 5356, defaults: 737, conditions: 2428, checks: 0, varStores: 96 },
  'GB-Z890-TACHYON-F2': { formSets: 19, forms: 436, items: 12352, options: 14407, defaults: 5731, conditions: 16593, checks: 27, varStores: 104 },
  'gb-x870-tachyon-f10': { formSets: 24, forms: 923, items: 11645, options: 18546, defaults: 2856, conditions: 6034, checks: 0, varStores: 83 },
};
const ids = process.env.APTIO_ALL_IMAGES ? [...FIXTURE_IDS] : Object.keys(COUNTS);

describe.each(ids)('%s', (id) => {
  it.skipIf(!hasFixture(id))('has the same forms as IFRExtractor-RS', async () => {
    const modules = loadFixture(id);
    const parsed = parseFormSets({ modules });
    const { mismatches, notCompared, theirForms, ...counts } = compareImage(modules, parsed, await createIfrTextExtractor());
    if (process.env.APTIO_ALL_IMAGES) console.log(JSON.stringify({ id, ...counts, mismatches: mismatches.length }));
    expect(mismatches.slice(0, 5)).toEqual([]);
    expect(notCompared).toEqual([]);
    expect([counts.formSets, theirForms]).toEqual([parsed.formSets.length, parsed.formSets.length]);
    if (COUNTS[id]) expect(counts).toEqual(COUNTS[id]);
  }, 60_000);
});

describe.skipIf(!hasFixture('M7I_3503'))('the comparison itself', () => {
  it('notices a change of every kind', async () => {
    const modules = loadFixture('M7I_3503').filter((m) => m.guid === '899407D7-99FE-43D8-9A21-79EC328CAC21');
    const ifr = await createIfrTextExtractor();
    const found = (change: (r: ReturnType<typeof parseFormSets>) => void): string[] => {
      const r = parseFormSets({ modules });
      change(r);
      return [...new Set(compareImage(modules, r, ifr).mismatches.map((m) => m.what.replace(/ of \/.*/, '')))];
    };
    const items = (r: ReturnType<typeof parseFormSets>) => r.formSets.flatMap((f) => f.forms.flatMap((g) => g.items));
    const pick = <T>(list: T[], test: (x: T) => unknown): T => { const x = list.find(test); if (!x) throw new Error('no such item'); return x; };
    expect(found(() => {})).toEqual([]);
    expect(found((r) => { r.formSets[0]!.forms[0]!.titleId++; })).toEqual(['form']);
    expect(found((r) => { r.formSets[0]!.forms[0]!.items.pop(); })).toHaveLength(1);
    expect(found((r) => { pick(items(r), (i) => i.promptId).promptId++; })).toHaveLength(1);
    expect(found((r) => { pick(items(r), (i) => 'range' in i && i.range && (i.range.max += 1)); })).toEqual(['numeric fields']);
    expect(found((r) => { pick(items(r), (i) => 'options' in i && i.options?.length && (i.options[0]!.textId += 1)); })).toEqual(['option']);
    expect(found((r) => { pick(items(r), (i) => 'defaults' in i && i.defaults.source === 'ifr-default' && i.defaults.candidates.shift()); })).toEqual(['defaults']);
    expect(found((r) => { pick(items(r), (i) => i.visibility.grayOutIf.length).visibility.grayOutIf = []; })).toEqual(['grayOutIf']);
    expect(found((r) => { r.varStores[0]!.size++; })).toEqual(['variable store']);
    expect(found((r) => { pick(items(r), (i) => 'defaults' in i && i.defaults.source === 'ifr-checkbox-flag' && i.defaults.candidates.shift()); })).toEqual(['checkbox fields']);
  }, 60_000);
});
