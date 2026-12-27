import { describe, expect, it } from 'vitest';
import type { FormItem, FormSet } from '@aptio/contracts';
import { applyAmiData, findVariants } from '../../src/ami/index.ts';
import { findDriverFlags } from '../../src/ami/driver-flags.ts';
import { LINK_FORM, findDriverLinks, placeDriverLinks } from '../../src/ami/driver-pages.ts';
import { ascii, dw, guid } from '../forms/builder.ts';
import type { Bytes } from '../forms/builder.ts';
import { AMITSE, NVRAM, OTHER_FS, SETUP_FS, SETUP_MODULE, SETUP_VAR, defaultsImage, formSet, module, question, varStore } from './builder.ts';

const FS_ID = `${SETUP_MODULE}#0/${SETUP_FS}`;
const AOD = 'A2702A3C-62FD-402D-B8C3-1D18F6C6FDE5';
const CLASS = '93039971-8545-4B04-B45E-32EB8326040E';
const cpu = (...ids: number[]): Bytes => ids.flatMap((v) => [0x81, 0xf9, ...dw(v)]);

describe('pages of other drivers', () => {
  const place: FormItem = question(FS_ID, 1, { questionId: 2, kind: 'ref', promptId: 0, visibility: { suppressIf: [[{ op: 'eqIdValList', questionId: 1, values: [0xffff] }]], grayOutIf: [], disableIf: [] } });
  const setup = formSet(SETUP_FS, [{ formId: 0x2711, items: [
    question(FS_ID, 0, { questionId: 1, kind: 'numeric', storage: { varStoreId: `${FS_ID}/1`, offset: 0, width: 2 } }), place, question(FS_ID, 2, { questionId: 3, kind: 'numeric' }),
  ] }]);
  const driver = (o: Partial<FormSet> = {}): FormSet => formSet(OTHER_FS, [{ formId: 0x100 }], { moduleId: `${AOD}#0`, classGuids: [CLASS], titleId: 77, ...o });
  const run = (page: FormSet, store = 'AOD_SETUP', menu: Bytes = [1, 2, 3], volumeIndex = 0) =>
    findDriverLinks([module(SETUP_MODULE, [0]), module(AMITSE, menu), module(AOD, [0], 'pe32', { volumeIndex })], [setup, page], [varStore(setup.id, 1, 'DynamicPageCount', 2), varStore(page.id, 1, store, 8)]);

  it('stand where the setup keeps a nameless link for them', () => {
    const page = driver();
    const found = run(page);
    expect(found.links).toEqual([{ setupId: setup.id, formId: 0x2711, before: 1, formSetId: page.id }]);
    const [own, other] = placeDriverLinks([setup, page], found);
    expect(own!.forms[0]!.items.map((i) => i.key)).toEqual([setup.forms[0]!.items[0]!.key, setup.forms[0]!.items[2]!.key]);
    expect(own!.forms[0]!.borrowed).toMatchObject([{ before: 1, formSetId: page.id, origin: { tag: 'inferred' } }]);
    expect(other!.forms.at(-1)).toMatchObject({ formId: LINK_FORM, items: [{ kind: 'ref', promptId: 77, target: { formId: 0x100, formSetGuid: OTHER_FS } }] });
  });

  it('stay away without the class, from another volume, from other drivers and when AMITSE names them', () => {
    expect(run(driver({ classGuids: [] })).links).toEqual([]);
    expect(run(driver(), 'AOD_SETUP', [1], 3).links).toEqual([]);
    expect(run(driver(), 'NetworkStack').links).toEqual([]);
    expect(run(driver(), 'AOD_SETUP', [9, ...guid(OTHER_FS), 9]).links).toEqual([]);
    // The nameless link itself is never shown
    expect(placeDriverLinks([setup], run(driver({ classGuids: [] })))[0]!.forms[0]!.items).toHaveLength(2);
  });
});

describe('row bytes of the AM4 overclocking driver', () => {
  const record = (name: string, used: number, offset: number, mask: number): Bytes => [...ascii(name), ...new Array<number>(64 - name.length).fill(0), used, 0, 0, 0, 0, 0, 0, 0, ...dw(offset), ...dw(0), ...dw(mask), ...dw(0)];
  const page = formSet(OTHER_FS, [{ formId: 0x100 }], { moduleId: `${AOD}#0` });
  const run = (data: Bytes) => findDriverFlags([module(AOD, data)], [page], [varStore(page.id, 1, 'AOD_SETUP', 0x20)]);

  it('come from its table, with two more for ECO Mode', () => {
    const table = [...new Array<number>(16).fill(0), ...record('PcdVfrForm_AOD_PBO', 1, 4, 0x480000), ...record('PcdVfrOneof_Other', 0, 5, 0xffffffff), ...record('PcdVfrOneof_AodEcoMode', 1, 6, 0x80000)];
    expect(run([...table, ...new Array<number>(88).fill(0)]).map((f) => [f.offset, f.mask, f.only])).toEqual([[4, 0x480000, undefined], [5, 0, undefined], [6, 0x80000, undefined], [7, 0x80000, 'up-to-65w'], [8, 0x80000, 'over-65w']]);
  });

  it('end at a record that cannot be one, and at the end of the file', () => {
    const good = [...record('PcdVfrA', 1, 1, 1), ...record('PcdVfrB', 1, 2, 1)];
    expect(run([...good, ...record('PcdVfrC', 1, 0x20, 1), ...record('PcdVfrD', 1, 3, 1)])).toHaveLength(2);
    expect(run([...good, ...record('PcdVfrC', 2, 3, 1)])).toHaveLength(2);
    for (let n = 0; n < good.length; n += 7) expect(() => run(good.slice(0, n))).not.toThrow();
  });
});

describe('AM4 images', () => {
  const set = (g: string, ids: number[], items: number): { module: ReturnType<typeof module>; formSet: FormSet } => ({
    module: module(g, [...cpu(...ids), 0x90]),
    formSet: formSet(OTHER_FS, [{ formId: 1, items: Array.from({ length: items }, (_, n) => question(`${g}#0/${OTHER_FS}`, n, { questionId: n + 1, kind: 'numeric' })) }], { moduleId: `${g}#0` }),
  });
  const zen = set('A5E369C8-ABF9-4B43-B212-FF1BFD35666D', [0x800f00], 1);
  const zen3 = set('8E38A88A-C267-4131-A8CD-C0BC80A24CB5', [0xa20f00], 2);

  it('give the overclocking pages to the processors of their driver', () => {
    const aod = set(AOD, [], 3);
    const all = [zen, zen3, aod];
    const r = findVariants(all.map((x) => x.module), all.map((x) => x.formSet), [varStore(zen.formSet.id, 1, 'AmdSetup', 4), varStore(zen3.formSet.id, 1, 'AmdSetup', 4), varStore(aod.formSet.id, 1, 'AOD_SETUP', 4)]);
    expect(r.variants.map((v) => v.formSetIds)).toEqual([[zen.formSet.id], [zen3.formSet.id, aod.formSet.id]]);
  });

  it('keep the setup of the board for all processors, even when it reads the variable of AMD', () => {
    const own = formSet(SETUP_FS, [{ formId: 1 }]);
    const r = findVariants([module(SETUP_MODULE, cpu(0x800f00)), zen.module, zen3.module], [own, zen.formSet, zen3.formSet], [own, zen.formSet, zen3.formSet].map((f) => varStore(f.id, 1, 'AmdSetup', 4)));
    expect(r.variants).toHaveLength(2);
    expect(r.variantOf.has(own.id)).toBe(false);
  });

  it('take the defaults of each of two setups from its own volume', () => {
    const at = (n: number, volumeIndex: number) => [
      module(SETUP_MODULE, [0], 'pe32', { id: `${SETUP_MODULE}#${n}`, volumeIndex }),
      module(NVRAM, defaultsImage([{ name: 'Setup', guidIndex: 0, data: n === 0 ? [1, 1] : [2, 2, 2] }], [SETUP_VAR]), 'raw', { id: `${NVRAM}#${n}`, volumeIndex }),
    ];
    const sets = [0, 1].map((n) => formSet(SETUP_FS, [{ formId: 1 }, ...(n ? [{ formId: 2 }] : [])], { moduleId: `${SETUP_MODULE}#${n}` }));
    const r = applyAmiData({ modules: [...at(0, 0), ...at(1, 4)] }, { formSets: sets, varStores: [varStore(sets[0]!.id, 1, 'Setup', 2), varStore(sets[1]!.id, 1, 'Setup', 3)], stringTables: [] });
    expect(r.varStores.map((v) => [...v.defaults!.standard!])).toEqual([[1, 1], [2, 2, 2]]);
  });
});
