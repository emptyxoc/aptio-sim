import { describe, expect, it } from 'vitest';
import type { Expr } from '@aptio/contracts';
import { accessOf, applyAmiData, cpuIdsIn, findDefaultStores, findPageTable, findRootMenu, findVariants, parseSetupData } from '../../src/ami/index.ts';
import { ascii, dw, guid, noise, ucs2, w } from '../forms/builder.ts';
import type { Bytes } from '../forms/builder.ts';
import {
  AMITSE, NVRAM, OTHER_FS, SETUP_FS, SETUP_MODULE, SETUP_VAR, defaultsImage, formSet, gap, menuRecord, module, nvar, nvarStore, question, setupData,
  strings, textItem, varStore,
} from './builder.ts';

const FS_ID = `${SETUP_MODULE}#0/${SETUP_FS}`;
const store = (offset: number, width: 1 | 2 | 4 | 8 = 1): { varStoreId: string; offset: number; width: 1 | 2 | 4 | 8 } => ({ varStoreId: `${FS_ID}/1`, offset, width });

describe('setupdata', () => {
  const data = setupData({
    formSets: [SETUP_VAR, SETUP_FS],
    pages: [
      { formSetIndex: 0, formId: 0, controls: [{ type: 0, questionId: 0, flags: 0, ifrOffset: 0 }] },
      { formSetIndex: 1, formId: 0x2711, controls: [{ questionId: 5, flags: 0x09, ifrOffset: 0x40, failsafe: 1, optimal: 2, declared: [[0, 2], [1, 1]] }, { questionId: 6, ifrOffset: 0x60, width: 4, optimal: 0x01020304 }] },
    ],
    variables: [{ guid: SETUP_VAR, name: 'Setup', store: 1, size: 0x200 }],
  });

  it('reads pages, controls and variables', () => {
    const sd = parseSetupData(data, { id: 'm#0', guid: 'M' });
    expect(sd.problems).toEqual([]);
    expect(sd.formSets.map((f) => f.guid)).toEqual([SETUP_VAR, SETUP_FS]);
    expect(sd.variables[0]).toMatchObject({ name: 'Setup', varStoreId: 1, size: 0x200 });
    expect(sd.pages[1]!.controls[0]).toMatchObject({ questionId: 5, flags: 9, ifrOffset: 0x40, failsafe: 1, optimal: 2, declared: [{ defaultId: 0, value: 2 }, { defaultId: 1, value: 1 }] });
    expect(sd.pages[1]!.controls[1]).toMatchObject({ optimal: 0x01020304 });
  });

  it('refuses other data and survives every truncation', () => {
    expect(() => parseSetupData(Uint8Array.from(ascii('NOPE'.repeat(40))), { id: '', guid: '' })).toThrow();
    for (let n = 0; n < data.length; n++) {
      try { parseSetupData(data.slice(0, n), { id: '', guid: '' }); } catch (e) { expect((e as Error).name).toBe('FirmwareError'); }
    }
  });

  it('caps absurd counts', () => {
    const bad = data.slice();
    new DataView(bad.buffer).setUint32(new DataView(bad.buffer).getUint32(0x2c, true), 0xffffffff, true);
    expect(parseSetupData(bad, { id: '', guid: '' }).problems.length).toBeGreaterThan(0);
  });

  it('shows an item when bit 0 is set, whatever the reset and callback bits say', () => {
    for (const raw of [0x01, 0x09, 0x21, 0x29]) expect(accessOf(raw, 'M', 0)).toMatchObject({ raw, shown: true });
    expect(accessOf(0, 'M', 0).shown).toBe(false);
    expect(accessOf(1, 'M', 0x10, 1).origin).toMatchObject({ offset: 0x2c, section: 1 });
  });
});

describe('default stores', () => {
  it('takes GUIDs from the end of the nested store', () => {
    const image = defaultsImage([{ name: 'Setup', guidIndex: 0, data: [1, 2, 3] }, { name: 'Other', guidIndex: 1, data: [9] }], [SETUP_VAR, OTHER_FS]);
    const [std] = findDefaultStores([module(NVRAM, image, 'raw')]);
    expect(std!.name).toBe('StdDefaults');
    expect(std!.variables.map((v) => [v.name, v.guid, [...v.data]])).toEqual([['Setup', SETUP_VAR, [1, 2, 3]], ['Other', OTHER_FS, [9]]]);
  });

  it('follows a replaced variable to its newest data', () => {
    const first = nvar({ name: 'Setup', guidIndex: 0, data: [1] });
    first[6] = first.length; first[7] = 0; first[8] = 0;
    const newer: Bytes = [...ascii('NVAR'), ...w(12), 0xff, 0xff, 0xff, 0x88, 7, 8];
    const nested = nvarStore([first, newer], [SETUP_VAR]);
    const image = nvarStore([nvar({ name: 'StdDefaults', guidIndex: 0, data: nested })], [OTHER_FS], 4);
    expect([...findDefaultStores([module(NVRAM, image, 'raw')])[0]!.variables[0]!.data]).toEqual([7, 8]);
  });

  it('ends on a loop, on zero sizes and on noise', () => {
    const loop = nvar({ name: 'StdDefaults', guidIndex: 0, data: [1], next: 1 });
    expect(() => findDefaultStores([module(NVRAM, loop, 'raw')])).not.toThrow();
    expect(findDefaultStores([module(NVRAM, [...ascii('NVAR'), ...new Array<number>(40).fill(0)], 'raw')])).toEqual([]);
    for (let s = 1; s < 20; s++) expect(() => findDefaultStores([module(NVRAM, Uint8Array.from([...ascii('NVAR'), ...noise(500, s)]), 'raw')])).not.toThrow();
  });
});

describe('top-level menu', () => {
  const setup = formSet(SETUP_FS, [0x2710, 0x2711, 0x2712, 0x2713].map((formId) => ({ formId })));
  const server = formSet(OTHER_FS, [{ formId: 0x801 }], { moduleId: 'server#0' });
  const pages = [menuRecord(SETUP_FS, 0x2711), menuRecord(SETUP_FS, 0x2712), menuRecord(SETUP_FS, 0x2713)].flat();
  const ids = (r: ReturnType<typeof findRootMenu>): number[] => r.entries.map((e) => e.formId);

  it('uses the page list when there is no order list', () => {
    const r = findRootMenu([module(AMITSE, [...gap, ...pages, ...gap, ...menuRecord(SETUP_FS, 0x2710)])], [setup]);
    expect(r.method).toBe('page-list');
    expect(ids(r)).toEqual([0x2711, 0x2712, 0x2713]);
    expect(r.excluded.map((x) => x.formId)).toEqual([0x2710]);
    expect(r.entries[0]!.origin).toEqual({ tag: 'extracted', moduleGuid: AMITSE, offset: 32 });
  });

  it('prefers the order list, takes pages of other modules and leaves event pages out', () => {
    const event = formSet('932D37B0-0D4A-11E0-81E0-0800200C9A66', [{ formId: 1 }], { moduleId: 'event#0' });
    const order = [menuRecord('9204ECBE-1665-41D3-AEC7-3FC47B11D35D', 0), menuRecord(SETUP_FS, 0x2712), menuRecord(OTHER_FS, 0x801), menuRecord(event.guid, 1), menuRecord(SETUP_FS, 0x2711)].flat();
    const r = findRootMenu([module(AMITSE, [...gap, ...pages, ...gap, ...order, ...gap])], [setup, server, event]);
    expect(r.method).toBe('page-order-list');
    expect(ids(r)).toEqual([0x2712, 0x801, 0x2711]);
    expect(r.notInOrderList.map((e) => e.formId)).toEqual([0x2713]);
  });

  it('keeps the page list when the order list lost two tabs (ASUS X99)', () => {
    const titled = { ...setup, stringTableId: 't', forms: setup.forms.map((form, i) => ({ ...form, titleId: i + 1 })) };
    const table = (names: string[]) => [{ id: 't', languages: { 'en-US': Object.fromEntries(names.map((n, i) => [i + 1, n])) } }] as unknown as Parameters<typeof findRootMenu>[3];
    const all = [...pages, ...menuRecord(SETUP_FS, 0x2710)];
    const order = [menuRecord('9204ECBE-1665-41D3-AEC7-3FC47B11D35D', 0), menuRecord(SETUP_FS, 0x2712), menuRecord(SETUP_FS, 0x2711)].flat();
    const image = [module(AMITSE, [...gap, ...all, ...gap, ...order, ...gap])];
    expect(findRootMenu(image, [titled], [], table(['Monitor', 'Main', 'Advanced', 'Ai Tweaker'])).method).toBe('page-list');
    // Second copies of tabs the order list has (ASRock) do not count.
    expect(findRootMenu(image, [titled], [], table(['Main', 'Main', 'Advanced', 'Advanced'])).method).toBe('page-order-list');
  });

  it('takes the order of an Aptio IV setup from setupdata', () => {
    const tabs = [SETUP_FS, OTHER_FS].map((g) => formSet(g, [{ formId: 1 }]));
    const sd = parseSetupData(setupData({ formSets: [SETUP_VAR, OTHER_FS, SETUP_FS, SETUP_VAR], pages: [] }), { id: '', guid: AMITSE }, 2);
    const r = findRootMenu([module(AMITSE, noise(400, 3))], tabs, [sd]);
    expect(r.method).toBe('setupdata-order');
    expect(r.entries.map((e) => e.formSetId)).toEqual([tabs[1]!.id, tabs[0]!.id]);
    expect(r.entries[0]!.origin).toMatchObject({ tag: 'extracted', moduleGuid: AMITSE, section: 2, offset: sd.formSets[1]!.offset });
    // A table that misses a tab is not a tab list
    const partial = parseSetupData(setupData({ formSets: [SETUP_VAR, SETUP_FS], pages: [] }), { id: '', guid: AMITSE });
    expect(findRootMenu([], tabs, [partial]).method).toBe('form-set-package-order');
  });

  it('marks an order that is only guessed', () => {
    const tabs = [SETUP_FS, OTHER_FS].map((g) => formSet(g, [{ formId: 1 }]));
    const r = findRootMenu([module(AMITSE, noise(400, 3))], tabs);
    expect(r.method).toBe('form-set-package-order');
    expect(r.entries[0]!.origin).toMatchObject({ tag: 'inferred', rule: 'form-set-package-order' });
    expect(findRootMenu([], []).method).toBe('none');
  });
});

describe('defaults', () => {
  const at = (n: number): number => 0x100 + n;
  const control = (questionId: number, n: number, optimal: number, failsafe = 0) => ({ questionId, ifrOffset: n, optimal, failsafe });
  const when: Expr = [{ op: 'eqIdVal', questionId: 1, value: 1 }];
  const items = [
    question(FS_ID, at(0x40), { questionId: 1, kind: 'numeric', storage: store(0), range: { min: 0, max: 9, step: 1 }, defaults: { source: 'ifr-default', standard: 3, candidates: [{ source: 'ifr-default', cls: 'standard', value: 3 }] } }),
    question(FS_ID, at(0x60), { questionId: 2, kind: 'checkbox', storage: store(1) }),
    question(FS_ID, at(0x80), { questionId: 3, kind: 'numeric', storage: { ...store(0), varStoreId: `${FS_ID}/2` }, range: { min: 4, max: 9, step: 1 } }),
    question(FS_ID, at(0xa0), { questionId: 4, kind: 'numeric', storage: { ...store(1), varStoreId: `${FS_ID}/2` }, defaults: { source: 'none', candidates: [], computed: [{ cls: 'standard', value: 5, suppressIf: [when] }] } }),
    question(FS_ID, at(0xc0), { questionId: 5, kind: 'numeric', storage: store(0x7f0), range: { min: 1, max: 2, step: 1 } }),
  ];
  const parsed = { formSets: [formSet(SETUP_FS, [{ formId: 0x2711, items }])], varStores: [varStore(FS_ID, 1, 'Setup', 0x10), varStore(FS_ID, 2, 'Second', 2, OTHER_FS)], stringTables: [strings({ 1: 'Setup' })] };
  const sd = (controls: ReturnType<typeof control>[]) => module('FE612B72-203C-47B1-8560-A66D946EB371', setupData({ formSets: [SETUP_VAR, SETUP_FS], pages: [{ formSetIndex: 1, formId: 0x2711, controls }] }), 'freeform');
  const nv = module(NVRAM, defaultsImage([{ name: 'Setup', guidIndex: 0, data: [7, 1] }], [SETUP_VAR]), 'raw');
  const all = [control(1, 0x40, 3), control(2, 0x60, 1), control(3, 0x80, 6, 5), control(4, 0xa0, 8), control(5, 0xc0, 2)];
  const run = (modules: Parameters<typeof applyAmiData>[0]['modules']) => {
    const r = applyAmiData({ modules }, parsed);
    return { r, d: (n: number) => { const i = r.formSets[0]!.forms[0]!.items[n - 1]!; if (!('defaults' in i)) throw new Error('no question'); return i.defaults; } };
  };

  it('ranks NVAR before setupdata before the form', () => {
    const { r, d } = run([nv, sd(all)]);
    expect(d(1)).toMatchObject({ standard: 7, source: 'nvar-stddefaults' });
    expect(d(1).candidates.map((c) => [c.source, c.value])).toEqual([['nvar-stddefaults', 7], ['setupdata', 3], ['ifr-default', 3]]);
    expect(d(2).standard).toBe(true);
    expect(d(3)).toMatchObject({ standard: 6, failsafe: 5, source: 'setupdata' });
    expect(r.details.stats).toMatchObject({ compared: 2, disagree: 1, withRecord: 5, withoutRecord: 0, mismatched: 0 });
    expect(r.details.stats.pairs['setupdata/ifr']).toEqual({ compared: 1, disagree: 0 });
    expect(r.varStores[0]!.defaults?.source).toBe(`StdDefaults in ${NVRAM}`);
    expect(parsed.varStores[0]).not.toHaveProperty('defaults');
  });

  it('does not take the 0 of an undeclared failsafe value for a default', () => {
    expect(run([sd(all)]).d(1).failsafe).toBeUndefined();
  });

  it('leaves a conditional default to the form engine, unless a stored value ranks higher', () => {
    const { r, d } = run([nv]);
    expect(d(4).standard).toBeUndefined();
    expect(d(4)).toMatchObject({ source: 'ifr-default', computed: [{ cls: 'standard', value: 5 }] });
    expect(r.details.stats.conditional).toBe(1);
    expect(run([nv, sd(all)]).d(4)).toMatchObject({ standard: 8, source: 'setupdata' });
  });

  it('tags a last resort and ignores variables that are too short', () => {
    expect(run([nv]).d(5)).toMatchObject({ standard: 1, source: 'inferred-minimum' });
  });

  it('rejects records that belong to another form set', () => {
    const { r, d } = run([sd(all.map((c) => ({ ...c, questionId: c.questionId + 40 })))]);
    expect(r.warnings.map((x) => x.code)).toContain('setupdata-mismatch');
    expect(d(3).source).toBe('inferred-minimum');
  });
});

describe('Gigabyte page table', () => {
  const rec = (code: number, a = 0, b = 0, c = 0): Bytes => [...w(code), ...w(a), ...w(b), ...w(c)];
  const TEXT_AT = 0x200;
  const TABLE_AT = 0x300;
  /** PE file with one section: file offset 0x200 is address 0x1000. */
  const pe = (table: Bytes): Uint8Array => {
    const d = new Uint8Array(TABLE_AT + table.length + 16).fill(0xcc);
    const put = (o: number, b: Bytes): void => d.set(b, o);
    put(0, [...ascii('MZ'), ...new Array<number>(0x3a).fill(0), ...dw(0x40)]);
    put(0x40, [...ascii('PE'), 0, 0, ...w(0x8664), ...w(1), ...new Array<number>(12).fill(0), ...w(0), ...w(0)]);
    put(0x58, [...ascii('.data'), 0, 0, 0, ...dw(0x1000), ...dw(0x1000), ...dw(0x1000), ...dw(0x200)]);
    put(TEXT_AT, ucs2('AMD CBS'));
    put(TABLE_AT - 8, [...dw(0x1000), ...dw(0)]);
    put(TABLE_AT, table);
    return d;
  };
  const q = (n: number, promptId = n) => ({ ...question(FS_ID, 0x100 + n, { questionId: n, kind: 'numeric' }), promptId });
  const setup = formSet(SETUP_FS, [
    { formId: 0x2711, titleId: 20, items: [q(1), q(2), q(3), q(4), q(5)] },
    { formId: 0x2712, titleId: 21, items: [textItem(FS_ID, 0x500, 10), textItem(FS_ID, 0x501, 11), textItem(FS_ID, 0x502, 12), q(6, 30)] },
  ]);
  const table = strings({ 1: 'One', 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 10: 'Info', 11: 'Model', 12: 'Date', 20: 'M.I.T.', 21: 'Main', 30: 'AMD CBS', 40: 'Tweaker', 41: 'Settings', 42: 'More', 43: 'Processor', 44: '?' });
  const good = [
    rec(0, 0x2610, 40, 0xffff), rec(0xfff1, 0x2711, 2), rec(0xfff1, 0x2711, 4, 0xfff5), rec(0xfff3), rec(0xfff4, 0x261a, 42, 42), rec(0xfff1, 0x2690, 1, 0xffe0), rec(0xfff1, 0x2711, 99),
    rec(0, 0x2611, 41), rec(0xfff1, 0x2712, 0xfe00, 0xfff5), rec(0xfff1, 0x2712, 1, 1), rec(0xfff6, 0, 43, 44), rec(0xfff1, 0x2712, 2, 0xffff),
    rec(0, 0x261a, 42), rec(0xfff9, 0x2711, 2, 3), rec(0xfffa, 0x2711, 3, 0xffff), rec(0xfff1, 0x2711, 0xffff),
    rec(0xfff7, 0x2610), rec(0xfff7, 0x2611), rec(0xffff),
  ].flat();
  const run = (data: Uint8Array) => applyAmiData({ modules: [module(AMITSE, data)] }, { formSets: [setup], varStores: [], stringTables: [table] });

  it('builds the pages the user sees', () => {
    const r = run(pe(good));
    const pages = r.details.vendorPages!;
    expect(r.rootMenu.map((e) => e.formId)).toEqual([0x2610, 0x2611]);
    expect(r.rootMenu[0]!.origin).toEqual({ tag: 'extracted', moduleGuid: AMITSE, offset: TABLE_AT + 16 * 8 });
    expect(pages.table.texts).toEqual(['AMD CBS']);
    const [tweaker, settings, more] = r.formSets[0]!.forms;
    expect(tweaker!.items.map((i) => [i.kind, i.promptId])).toEqual([['numeric', 2], ['numeric', 4], ['subtitle', 0], ['ref', 42]]);
    expect(tweaker!.items[3]).toMatchObject({ target: { formId: 0x261a }, helpId: 42 });
    // By text, then one item from index 1, a run-time row, then the rest from index 2 without the item placed before
    expect(settings!.items.map((i) => i.promptId)).toEqual([30, 11, 43, 12]);
    // From "Two" to "Three", then everything after "Three" except the claimed "Four", then the whole form once more
    expect(more!.items.map((i) => i.promptId)).toEqual([2, 3, 5, 1]);
    expect(r.formSets[0]!.forms.map((f) => f.formId)).toEqual([0x2610, 0x2611, 0x261a, 0x2711, 0x2712]);
    expect(pages.mapped.length).toBe(1);
    expect(pages.absent.length).toBe(1);
    expect(r.warnings.map((x) => x.code)).toContain('vendor-rows-at-run-time');
  });

  it('keeps the item keys of the original forms', () => {
    const r = run(pe(good));
    expect(r.formSets[0]!.forms[0]!.items[0]!.key).toBe(setup.forms[0]!.items[1]!.key);
  });

  it('refuses tables that do not end, name unknown tabs or have titles without text', () => {
    const bad = (b: Bytes): void => { expect(findPageTable([module(AMITSE, pe(b))], setup, table)).toBeNull(); };
    bad(good.slice(0, -8));
    bad([...good.slice(0, -16), ...rec(0xfff7, 0x4444), ...rec(0xffff)]);
    bad([...rec(0, 0x2610, 999, 0xffff), ...good.slice(8)]);
  });

  it('survives truncation and random damage', () => {
    const d = pe(good);
    for (let n = 0; n < d.length; n += 3) expect(() => run(d.slice(0, n))).not.toThrow();
    for (let s = 1; s <= 200; s++) {
      const x = d.slice();
      const r = noise(8, s);
      for (let i = 0; i < 8; i += 2) x[(r[i]! * 256 + r[i + 1]!) % x.length] = r[i]!;
      expect(() => run(x)).not.toThrow();
    }
  });
});

describe('variants', () => {
  const cpu = (...ids: number[]): Bytes => ids.flatMap((v) => [0x81, 0xf9, ...dw(v)]);
  const cbs = (n: number, name: string | undefined, items: number, ids: number[]) => {
    const g = `0000000${n}-0000-0000-0000-000000000000`;
    return {
      module: module(g, [...cpu(...ids), 0x90], 'pe32', name ? { name } : {}),
      formSet: formSet(OTHER_FS, [{ formId: 0x7000, items: Array.from({ length: items }, (_, i) => question(`${g}#0/${OTHER_FS}`, i, { questionId: i + 1, kind: 'numeric' })) }], { moduleId: `${g}#0` }),
    };
  };
  const run = (list: ReturnType<typeof cbs>[], names: string[]) =>
    findVariants(list.map((x) => x.module), list.map((x) => x.formSet), list.map((x, i) => varStore(x.formSet.id, 1, names[i]!, 4)));

  it('reads the processor family from the variable name and the CPUID constants', () => {
    const r = run([cbs(1, undefined, 1, [0xa60f00, 0xb40f00]), cbs(2, undefined, 2, [0xa70f00]), cbs(3, undefined, 3, [0xb20f00, 0xb60f00])], ['AmdSetupRPL', 'AmdSetupPHX', 'AmdSetupSTXKRK']);
    expect(r.variants.map((v) => [v.id, v.cpuFamilies])).toEqual([
      ['cpu-rpl', ['Raphael (Zen 4)', 'Granite Ridge (Zen 5)']], ['cpu-phx', ['Phoenix (Zen 4)']], ['cpu-stxkrk', ['Strix Point (Zen 5)', 'Krackan Point (Zen 5)']],
    ]);
  });

  it('merges the overclocking form set of the same family', () => {
    const r = run([cbs(1, undefined, 1, [0xb20f00]), cbs(2, undefined, 2, []), cbs(3, undefined, 3, [0xa60f00])], ['AmdSetupSTXKRK', 'AodSetupStx', 'AmdSetupRPL']);
    expect(r.variants.map((v) => v.formSetIds.length)).toEqual([2, 1]);
  });

  it('falls back to the module name, then to the CPUIDs alone', () => {
    const named = run([cbs(1, 'CbsSetupDxeZP', 1, [0x800f00]), cbs(2, 'CbsSetupDxeRV', 2, [0x700f00])], ['AmdSetup', 'AmdSetup']);
    expect(named.variants.map((v) => v.label)).toEqual(['Summit Ridge / Pinnacle Ridge (Zen)', 'Processor group RV']);
    // A driver that also names families of another group does not claim them
    const bare = run([cbs(1, undefined, 1, [0x800f00, 0x870f00, 0xa20f00]), cbs(2, undefined, 2, [0x870f00, 0xa20f00])], ['AmdSetup', 'AmdSetup']);
    expect(bare.variants.map((v) => v.cpuFamilies)).toEqual([['Summit Ridge / Pinnacle Ridge (Zen)'], ['Matisse (Zen 2)', 'Vermeer (Zen 3)']]);
  });

  it('sees exact copies as copies, not variants', () => {
    const r = run([cbs(1, undefined, 2, [0xa60f00]), cbs(2, undefined, 2, [0xa60f00])], ['AmdSetupRPL', 'AmdSetupRPL']);
    expect(r.variants).toEqual([]);
    expect(r.copies).toHaveLength(1);
  });

  it('separates two setups in different volumes', () => {
    const mods = [module(SETUP_MODULE, [0]), module(SETUP_MODULE, [0], 'pe32', { n: 1, volumeIndex: 4, id: `${SETUP_MODULE}#1` })];
    const sets = [formSet(SETUP_FS, [{ formId: 1 }]), formSet(SETUP_FS, [{ formId: 1 }, { formId: 2 }], { moduleId: `${SETUP_MODULE}#1` })];
    const r = findVariants(mods, sets, []);
    expect(r.variants.map((v) => v.id)).toEqual(['volume-0', 'volume-4']);
    expect(r.variantOf.get(sets[1]!.id)).toBe('volume-4');
  });

  it('gives each processor the setup in the volume of its reference setup', () => {
    const zen = cbs(1, undefined, 1, [0x800f00]);
    const zen3 = cbs(2, undefined, 2, [0xa20f00]);
    zen3.module.volumeIndex = 4;
    const mods = [zen.module, zen3.module, module(SETUP_MODULE, [0]), module(SETUP_MODULE, [0], 'pe32', { n: 1, volumeIndex: 4, id: `${SETUP_MODULE}#1` })];
    const sets = [zen.formSet, zen3.formSet, formSet(SETUP_FS, [{ formId: 1 }]), formSet(SETUP_FS, [{ formId: 1 }, { formId: 2 }], { moduleId: `${SETUP_MODULE}#1` })];
    const r = findVariants(mods, sets, [varStore(sets[0]!.id, 1, 'AmdSetup', 4), varStore(sets[1]!.id, 1, 'AmdSetup', 4)]);
    expect(r.variants.map((v) => v.formSetIds)).toEqual([[sets[0]!.id, sets[2]!.id], [sets[1]!.id, sets[3]!.id]]);
  });

  it('knows the AM4 reference setups when each names every processor', () => {
    const every = [0x800f00, 0x810f00, 0x820f00, 0x860f00, 0x870f00, 0xa20f00, 0xa50f00];
    const list = ['A5E369C8-ABF9-4B43-B212-FF1BFD35666D', '8E38A88A-C267-4131-A8CD-C0BC80A24CB5'].map((g, i) => ({
      module: module(g, [...cpu(...every), 0x90]),
      formSet: formSet(OTHER_FS, [{ formId: 1, items: Array.from({ length: i + 1 }, (_, n) => question(`${g}#0/${OTHER_FS}`, n, { questionId: n + 1, kind: 'numeric' })) }], { moduleId: `${g}#0` }),
    }));
    expect(run(list, ['AmdSetup', 'AmdSetup']).variants.map((v) => v.cpuFamilies)).toEqual([['Summit Ridge / Pinnacle Ridge (Zen)'], ['Matisse (Zen 2)', 'Vermeer (Zen 3)']]);
  });

  it('only counts CPUIDs in compare and move instructions', () => {
    expect(cpuIdsIn(module(OTHER_FS, [0, 0, ...dw(0xa60f00), 0x3d, ...dw(0xb40f00), ...guid(SETUP_FS)]))).toEqual([0xb40f]);
  });
});

describe('applyAmiData on bad input', () => {
  it('returns what it has when nothing is there', () => {
    const r = applyAmiData({ modules: [] }, { formSets: [], varStores: [], stringTables: [] });
    expect(r).toMatchObject({ level: 1, rootMenu: [], variants: [], formSets: [] });
  });
  it('never throws on noise in every role', () => {
    for (let s = 1; s <= 30; s++) {
      const n = noise(3000, s);
      const modules = [module(AMITSE, n), module(NVRAM, Uint8Array.from([...ascii('NVAR'), ...n]), 'raw'), module('FE612B72-203C-47B1-8560-A66D946EB371', Uint8Array.from([...ascii('$SPF'), ...n]), 'freeform')];
      const r = applyAmiData({ modules }, { formSets: [formSet(SETUP_FS, [{ formId: 1, items: [question(FS_ID, 0x140, { questionId: 1, kind: 'numeric', storage: store(0) })] }])], varStores: [varStore(FS_ID, 1, 'Setup', 4)], stringTables: [strings({})] });
      expect(r.formSets).toHaveLength(1);
    }
  });
});
