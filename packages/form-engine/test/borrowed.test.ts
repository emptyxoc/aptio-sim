import type { Question } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { createSession } from '../src/index.ts';
import { SyntheticModel, X } from '../src/synthetic.ts';

/** A board page that shows AMD settings of two processor families between its own rows. */
function build() {
  const m = new SyntheticModel('Borrowed');
  const setup = m.formSet('00000000-0000-0000-0000-000000000001', 'Setup');
  const page = setup.form(1, 'Tweaker');
  m.tab(page);
  const own = setup.store('Setup', 4);
  const first = page.numeric('Ratio', { min: 0, max: 99, step: 1 }, { store: own, standard: 7 });
  page.numeric('Voltage', { min: 0, max: 99, step: 1 }, { store: own, offset: 1, standard: 8 });
  const family = (n: number, variantId: string) => {
    const set = m.formSet(`00000000-0000-0000-0000-00000000000${n}`, `AMD ${n}`, { variantId });
    const store = set.store(`Amd${n}`, 4);
    const form = set.form(0x7000, 'CBS');
    // The same question numbers as in the Setup form set, on purpose
    const mode = form.oneOf(`Mode ${n}`, [[0, 'Off'], [1, `On ${n}`]], { store, standard: 0 });
    const extra = form.checkbox(`Extra ${n}`, { store, offset: 1, standard: false, suppressIf: [X.eq(mode, 0)] });
    const deep = set.form(0x7001, `Deep ${n}`);
    deep.subtitle(`Inside ${n}`);
    const link = form.ref(`More ${n}`, { formId: 0x7001 });
    m.model.variants.push({ id: variantId, label: variantId, formSetIds: [set.formSet.id] });
    return { set, mode, extra, link };
  };
  const a = family(2, 'cpu-a');
  const b = family(3, 'cpu-b');
  const borrow = (f: typeof a, item: Question, tag: 'extracted' | 'inferred' = 'extracted') => ({ before: 1, formSetId: f.set.formSet.id, key: item.key, origin: { tag, rule: 'test' } });
  page.form.borrowed = [borrow(a, a.mode), borrow(b, b.mode), borrow(a, a.extra), borrow(a, a.link, 'inferred'), { ...borrow(a, a.mode), key: 'missing' }, { ...borrow(a, a.mode), formSetId: 'missing' }];
  const session = createSession(m.build(), { variantId: 'cpu-a' });
  const ref = { formSetId: setup.formSet.id, formId: 1 };
  return { session, ref, first, a, b, prompts: () => session.page(ref).rows.map((r) => r.prompt) };
}

describe('items of other form sets on a page', () => {
  it('stand in their place, with their own texts, for the active processor only', () => {
    const { session, prompts, ref } = build();
    expect(prompts()).toEqual(['Ratio', 'Mode 2', 'More 2', 'Voltage']);
    expect(session.page(ref).rows[1]).toMatchObject({ valueText: 'Off', selectable: true, origin: { tag: 'extracted' } });
    session.variantId = 'cpu-b';
    expect(prompts()).toEqual(['Ratio', 'Mode 3', 'Voltage']);
  });

  it('follow the conditions of their own form set and do not disturb equal question numbers', () => {
    const { session, prompts, ref, first, a } = build();
    expect(session.setValue(a.mode.key, 1)).toEqual({ ok: true });
    expect(prompts()).toEqual(['Ratio', 'Mode 2', 'Extra 2', 'More 2', 'Voltage']);
    expect(session.page(ref).rows[1]!.valueText).toBe('On 2');
    expect(session.getValue(first.key)).toBe(7);
  });

  it('name the board page in the list of changes and save', () => {
    const { session, a } = build();
    session.setValue(a.mode.key, 1);
    expect(session.changes()).toEqual([{ key: a.mode.key, prompt: 'Mode 2', path: ['Tweaker'], from: 'Off', to: 'On 2' }]);
    expect(session.save()).toEqual({ ok: true });
    expect(session.changes()).toEqual([]);
  });

  it('lead to pages of their form set and are found by the search', () => {
    const { session, ref, a } = build();
    const link = session.page(ref).rows.find((r) => r.kind === 'ref')!;
    expect(link.target).toEqual({ formSetId: a.set.formSet.id, formId: 0x7001 });
    expect(link.origin).toMatchObject({ tag: 'inferred', rule: 'test' });
    expect(session.page(link.target!).breadcrumb).toEqual(['Tweaker', 'Deep 2']);
    expect(session.search('mode 2').map((h) => h.path)).toEqual([['Tweaker']]);
    expect(session.search('mode 3')).toEqual([]);
  });
});
