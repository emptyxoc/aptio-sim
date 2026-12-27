import type { FirmwareModel, Question } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { buildDemoModel, createSession } from '../src/index.ts';
import { GUID_A, GUID_B, SyntheticModel, X, open, rowsOf, small } from './builder.ts';

/** Uses everything a session offers. The only expectation is that nothing throws or hangs. */
function exercise(model: FirmwareModel): void {
  const s = createSession(model);
  for (const mode of ['as-shipped', 'show-hidden'] as const) {
    s.viewMode = mode;
    s.tabs();
    for (const set of model.formSets) {
      for (const form of set.forms) {
        for (const row of s.page({ formSetId: set.id, formId: form.formId }).rows) {
          s.step(row.key, 1);
          s.setValue(row.key, row.value);
          s.getValue(row.key);
        }
      }
    }
    s.search('e');
    s.changes();
  }
  s.save();
  s.importProfile(s.exportProfile('x'));
  s.loadDefaults('failsafe');
  s.loadDefaults('optimized');
  s.restore(s.snapshot());
  s.discard();
}

/** Small repeatable random numbers. */
function random(seed: number): (n: number) => number {
  let x = seed;
  return (n) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return Math.floor((x / 2 ** 32) * n); };
}

function freeze(value: unknown): void {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value) || Object.isFrozen(value)) return;
  Object.freeze(value);
  Object.values(value).forEach(freeze);
}

it('a session never changes the model, whose condition arrays are shared between items', () => {
  const model = buildDemoModel();
  freeze(model);
  const bytes = JSON.stringify(model);
  exercise(model);
  expect(JSON.stringify(model)).toBe(bytes);
});

describe('hostile models', () => {
  it('missing parts give empty pages, not errors', () => {
    const { m, s: set, f } = small();
    f.ref('Lost', { formId: 77 });
    m.model.rootMenu.push({ formSetId: 'nothing', formId: 1, origin: { tag: 'extracted' } }, { formSetId: set.formSet.id, formId: 99, origin: { tag: 'extracted' } });
    m.model.variants.push({ id: 'v', label: 'v', formSetIds: ['nothing'] });
    const s = open(m);
    expect(s.tabs()).toHaveLength(1);
    expect(s.page({ formSetId: 'nothing', formId: 1 })).toEqual({ ref: { formSetId: 'nothing', formId: 1 }, title: '', breadcrumb: [], rows: [] });
    expect(s.page({ formSetId: set.formSet.id, formId: 99 }).rows).toEqual([]);
    expect(createSession({ ...m.model, formSets: [], rootMenu: [], varStores: [], stringTables: [] }).tabs()).toEqual([]);
  });

  it('bad string ids and a missing table give empty texts', () => {
    const { m, s: set, f } = small();
    const q = f.oneOf('Q', [[1, 'One']], { help: 'Help' });
    q.promptId = 60000;
    q.helpId = -1;
    q.options![0]!.textId = NaN;
    expect(rowsOf(open(m))[0]).toMatchObject({ prompt: '', help: '', valueText: '' });
    set.formSet.stringTableId = 'nothing';
    exercise(m.model);
  });

  it('places outside a variable never touch another one', () => {
    const { m, f, store } = small();
    const good = f.numeric('Good', { min: 0, max: 255, step: 1 }, { store, offset: 63, standard: 5 });
    const outside = [64, 63, -1, 2 ** 31, NaN].map((offset, i) => f.numeric(`Bad ${i}`, { min: 0, max: 65535, step: 1 }, { store, offset, width: 2 }));
    const bits = f.numeric('Bits', { min: 0, max: 255, step: 1 }, { store, offset: 63, bitOffset: 4, bitWidth: 8 });
    const lost = f.numeric('Lost store', { min: 0, max: 255, step: 1 }, { store: 'nothing', offset: 0 });
    const s = open(m);
    for (const q of [...outside, bits, lost]) expect(s.setValue(q.key, 200).ok).toBe(true);
    expect(s.getValue(good.key)).toBe(5);
    for (const q of [...outside, bits, lost]) expect(s.getValue(q.key)).toBe(200);
  });

  it('huge sizes do not allocate', () => {
    const { m, s: set, f } = small();
    for (let i = 0; i < 200; i++) {
      const store = set.store(`Huge ${i}`, 2 ** 32);
      f.string(`S${i}`, 0, 2 ** 32, { store, offset: 0 });
      f.question('orderedList', `L${i}`, { store, offset: 0, width: 8 }, { maxContainers: 2 ** 32, options: [{ value: 1, textId: 0, suppressIf: [] }] });
    }
    for (let i = 0; i < 100; i++) set.store(`Big ${i}`, 1 << 20);
    const s = open(m);
    const bytes = Object.values(s.snapshot()).reduce((n, b) => n + b.length, 0);
    expect(bytes).toBeLessThan(1 << 25);
    exercise(m.model);
  });

  it('link loops and very long chains end', () => {
    const m = new SyntheticModel('Loops');
    const a = m.formSet(GUID_A, 'A');
    const b = m.formSet(GUID_B, 'B');
    const count = 3000;
    for (let i = 1; i <= count; i++) {
      const f = a.form(i, `F${i}`);
      if (i === 1) m.tab(f);
      f.ref('Next', { formId: (i % count) + 1 });
      f.ref('Self', { formId: i });
      f.ref('Over', { formId: i, formSetGuid: GUID_B });
      b.form(i, `B${i}`).ref('Back', { formId: i, formSetGuid: GUID_A });
    }
    const start = performance.now();
    const s = open(m);
    expect(s.page({ formSetId: b.formSet.id, formId: count }).breadcrumb.length).toBeLessThan(64);
    expect(s.search('next')).toHaveLength(count);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('repeated ids keep the first and stay usable', () => {
    const { m, s: set, f, store } = small();
    f.numeric('First', { min: 0, max: 9, step: 1 }, { id: 5, store, offset: 0, standard: 1 });
    f.numeric('Second', { min: 0, max: 9, step: 1 }, { id: 5, store, offset: 1, standard: 2 });
    set.form(1, 'Same form id').checkbox('Shadowed');
    m.model.formSets.push(set.formSet);
    m.tab(f);
    const s = open(m);
    expect(rowsOf(s).map((r) => r.prompt)).toEqual(['First', 'Second']);
    expect(s.getValue(f.form.items[0]!.key)).toBe(1);
    exercise(m.model);
  });

  it('nonsense ranges, options and defaults are survived', () => {
    const { m, f, store } = small();
    const ranges = [{ min: 5, max: 1, step: 1 }, { min: NaN, max: NaN, step: NaN }, { min: -Infinity, max: Infinity, step: 0 }, { min: 0, max: 1e30, step: -4 }, { min: 0, max: 255, step: 1e9 }];
    ranges.forEach((r, i) => f.numeric(`R${i}`, r, { store, offset: i, standard: 'x' }));
    const q = f.numeric('Exact', { min: 0, max: 1, step: 1 }, { store, offset: 20, width: 8 });
    q.range!.exact = { min: 'x', max: '99999999999999999999999999', step: '' };
    f.oneOf('No options', [], { store, offset: 30, standard: [1, 2] });
    f.oneOf('Odd options', [['x', 'X'], [-1, 'Minus'], [1.5, 'Half'], ['0x10', 'Hex'], [true, 'True']], { store, offset: 31 });
    f.question('date', 'Date', { store, offset: 40, width: 4, standard: [1] });
    f.question('time', 'Time', { store, offset: 44, width: 4, standard: [NaN, 99, -1] });
    f.string('String', 9, 2, { store, offset: 50, standard: 5 });
    exercise(m.model);
  });

  it('keeps working on 300 randomly damaged models', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const rnd = random(seed);
      const model = buildDemoModel();
      const odd = [0, -1, 1, 0xffff, 2 ** 31, 2 ** 53, NaN, '', 'x', true, null, undefined, [], [1, 2]];
      const forms = model.formSets.flatMap((s) => s.forms);
      const items = forms.flatMap((f) => f.items);
      for (let i = 0; i < 6; i++) {
        const q = items[rnd(items.length)]! as Question & Record<string, unknown>;
        const value = odd[rnd(odd.length)] as never;
        switch (rnd(9)) {
          case 0: q.promptId = value; break;
          case 1: if (q.storage) q.storage.offset = Number(value); break;
          case 2: if (q.storage) q.storage.varStoreId = String(value); break;
          case 3: if (q.defaults) q.defaults.standard = value; break;
          case 4: if (q.range) q.range.max = Number(value); break;
          case 5: q.visibility.suppressIf = [[...X.eq(rnd(80), rnd(4)), X.unknown[0]!].slice(0, 1 + rnd(2))]; break;
          case 6: forms[rnd(forms.length)]!.items.splice(rnd(4), 1); break;
          case 7: if (q.target) q.target = { formId: rnd(0xffff) }; break;
          case 8: if (q.options) q.options.length = rnd(2); break;
        }
      }
      expect(() => { exercise(model); }, `seed ${seed}`).not.toThrow();
    }
  });
});
