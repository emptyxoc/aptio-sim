import type { PageRow, RuntimeRowProvider } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { buildDemoModel, createSession } from '../src/index.ts';
import { GUID_A, GUID_B, SyntheticModel, X, open, rowNamed, rowsOf, small } from './builder.ts';

const range = { min: 0, max: 255, step: 1 };
const prompts = (rows: PageRow[]): string[] => rows.map((r) => r.prompt);

describe('visibility', () => {
  it('conditions follow every change, DisableIf only the start', () => {
    const { m, f, store } = small();
    const mode = f.oneOf('Mode', [[0, 'A'], [1, 'B']], { store, offset: 0, standard: 0 });
    f.checkbox('Hidden in A', { suppressIf: [X.eq(mode, 0)] });
    f.checkbox('Gray in A', { grayOutIf: [X.eq(mode, 0)] });
    f.checkbox('Off at start', { disableIf: [X.eq(mode, 0)] });
    const s = open(m);
    expect(prompts(rowsOf(s))).toEqual(['Mode', 'Gray in A']);
    expect(rowNamed(s, 'Gray in A')).toMatchObject({ grayed: true, selectable: false });
    s.setValue(mode.key, 1);
    expect(prompts(rowsOf(s))).toEqual(['Mode', 'Hidden in A', 'Gray in A']);
    expect(rowNamed(s, 'Gray in A')).toMatchObject({ grayed: false, selectable: true });
    s.save();
    const next = createSession(m.model);
    next.restore(s.snapshot());
    expect(prompts(rowsOf(next))).toContain('Off at start');
  });

  it('the view with hidden items names every reason', () => {
    const { m, f, store } = small();
    const mode = f.oneOf('Mode', [[0, 'A'], [1, 'B']], { store, offset: 0, standard: 0 });
    f.checkbox('By level', { access: { raw: 1, shown: false }, suppressIf: [X.and(X.eq(mode, 0), X.not(X.eq(mode, 1)))] });
    f.checkbox('Always', { suppressIf: [X.always] });
    f.checkbox('Unknown', { suppressIf: [X.unknown], grayOutIf: [X.unknown] });
    const s = open(m);
    expect(prompts(rowsOf(s))).toEqual(['Mode', 'Unknown']);
    expect(rowNamed(s, 'Unknown')).toMatchObject({ visible: true, uncertain: true, grayed: false });
    s.viewMode = 'show-hidden';
    const row = rowNamed(s, 'By level')!;
    expect(row.visible).toBe(false);
    expect(row.hiddenReasons.map((r) => r.kind)).toEqual(['access-level', 'suppressIf']);
    expect(row.hiddenReasons[1]!.text).toBe('Hidden while: ("Mode" = 0 and not ("Mode" = 1))');
    expect(rowNamed(s, 'Always')!.hiddenReasons[0]!.text).toBe('Hidden while: always');
  });

  it('conditions shared by many items follow a change', () => {
    const { m, f, store } = small();
    const mode = f.oneOf('Mode', [[0, 'A'], [1, 'B']], { store, offset: 0, standard: 0 });
    const shared = [X.eq(mode, 0)];
    const own = [[{ op: 'this' as const }, { op: 'uint' as const, value: 3 }, { op: 'equal' as const }]];
    for (const v of [3, 4]) f.numeric(`Value ${v}`, range, { store, offset: v, standard: v, suppressIf: own });
    f.checkbox('One', { suppressIf: shared });
    f.checkbox('Two', { suppressIf: shared });
    const s = open(m);
    expect(prompts(rowsOf(s))).toEqual(['Mode', 'Value 4']);
    s.setValue(mode.key, 1);
    expect(prompts(rowsOf(s))).toEqual(['Mode', 'Value 4', 'One', 'Two']);
  });

  it('a hidden parent hides its children from search and paths', () => {
    const { m, s: set, f, store } = small();
    const mode = f.oneOf('Mode', [[0, 'A'], [1, 'B']], { store, offset: 0, standard: 0 });
    f.ref('Go', { formId: 2 }, { suppressIf: [X.eq(mode, 0)] });
    set.form(2, 'Second').ref('Deeper', { formId: 3 });
    set.form(3, 'Third').checkbox('Needle', { help: 'Some help' });
    const s = open(m);
    expect(s.search('needle')).toEqual([]);
    s.viewMode = 'show-hidden';
    expect(s.search('needle')).toHaveLength(1);
    s.viewMode = 'as-shipped';
    s.setValue(mode.key, 1);
    expect(s.search('SOME HELP').map((h) => h.path)).toEqual([['First', 'Second', 'Third']]);
    expect(s.page({ formSetId: set.formSet.id, formId: 3 }).breadcrumb).toEqual(['First', 'Second', 'Third']);
  });

  it('a suppressed form hides its links, its rows and its tab', () => {
    const { m, s: set, f, store } = small();
    const mode = f.oneOf('Mode', [[0, 'A'], [1, 'B']], { store, offset: 0, standard: 0 });
    f.ref('Go', { formId: 2 });
    const second = set.form(2, 'Second');
    second.checkbox('Needle');
    second.form.visibility = { suppressIf: [X.eq(mode, 0)], grayOutIf: [], disableIf: [] };
    const third = set.form(3, 'Third');
    third.checkbox('Grayed by its form', { store, offset: 9 });
    third.form.visibility = { suppressIf: [], grayOutIf: [X.eq(mode, 0)], disableIf: [] };
    m.tab(second);
    m.tab(third);
    const s = open(m);
    expect(prompts(rowsOf(s))).toEqual(['Mode']);
    expect(rowsOf(s, 2)).toEqual([]);
    expect(s.tabs().map((t) => t.title)).toEqual(['First', 'Third']);
    expect(rowsOf(s, 3)[0]).toMatchObject({ grayed: true, selectable: false });
    expect(s.setValue(rowsOf(s, 3)[0]!.key, true).ok).toBe(false);
    s.viewMode = 'show-hidden';
    expect(rowsOf(s, 2)[0]).toMatchObject({ prompt: 'Needle', visible: false });
    expect(rowNamed(s, 'Go')!.hiddenReasons).toEqual([{ kind: 'suppressIf', text: 'The menu behind it: Hidden while: "Mode" = 0' }]);
    s.viewMode = 'as-shipped';
    s.setValue(mode.key, 1);
    expect(prompts(rowsOf(s))).toEqual(['Mode', 'Go']);
    expect(rowsOf(s, 2)).toHaveLength(1);
    expect(s.search('needle')).toHaveLength(1);
  });

  it('references inside expressions may be nested or point at themselves', () => {
    const { m, f, store } = small();
    f.numeric('Pointer', range, { id: 10, store, offset: 0, standard: 11 });
    f.numeric('Pointed', range, { id: 11, store, offset: 1, standard: 10 });
    f.checkbox('Two steps', { id: 12, suppressIf: [[{ op: 'questionRef1', questionId: 10 }, { op: 'questionRef2' }, { op: 'questionRef2' }, { op: 'uint', value: 11 }, { op: 'equal' }]] });
    f.checkbox('Own value', { id: 13, store, offset: 2, standard: true, suppressIf: [X.eq(13, 1)] });
    expect(prompts(rowsOf(open(m)))).toEqual(['Pointer', 'Pointed']);
  });
});

describe('navigation', () => {
  it('follows links across form sets by GUID, survives loops, and drops missing targets', () => {
    const m = new SyntheticModel('Links');
    const a = m.formSet(GUID_A, 'A');
    const b = m.formSet(GUID_B, 'B');
    const a1 = a.form(1, 'A1');
    m.tab(a1);
    a1.ref('To B', { formId: 7, formSetGuid: GUID_B.toLowerCase() });
    a1.ref('To first of B', { formId: 0, formSetGuid: GUID_B });
    a1.ref('Nowhere', { formId: 99 });
    a1.ref('Unknown set', { formId: 1, formSetGuid: '00000000-0000-0000-0000-000000000000' });
    b.form(6, 'B6');
    b.form(7, 'B7').ref('Back', { formId: 1, formSetGuid: GUID_A });
    const s = open(m);
    const targets = rowsOf(s).map((r) => r.target);
    expect(targets).toEqual([{ formSetId: b.formSet.id, formId: 7 }, { formSetId: b.formSet.id, formId: 6 }, undefined, undefined]);
    expect(s.page(targets[0]!).breadcrumb).toEqual(['A1', 'B7']);
    expect(s.page({ formSetId: a.formSet.id, formId: 1 }).breadcrumb).toEqual(['A1']);
  });

  it('variants: only the chosen processor family is active', () => {
    const m = new SyntheticModel('Variants');
    const f = m.formSet(GUID_A, 'Main').form(1, 'Main');
    m.tab(f);
    f.ref('Processor menu', { formId: 1, formSetGuid: GUID_B });
    for (const id of ['x', 'y']) {
      const set = m.formSet(GUID_B, `Set ${id}`, { moduleId: `M${id}#0`, variantId: id });
      set.form(1, `Page ${id}`).numeric('Value', range, { store: set.store('Cbs', 4), offset: 0, standard: id === 'x' ? 1 : 2 });
      m.model.variants.push({ id, label: id, formSetIds: [set.formSet.id] });
    }
    const s = createSession(m.build(), { variantId: 'y' });
    expect(s.page(rowsOf(s)[0]!.target!)).toMatchObject({ title: 'Page y', rows: [{ value: 2 }] });
    s.variantId = 'x';
    expect(s.page(rowsOf(s)[0]!.target!).rows[0]!.value).toBe(1);
    expect(rowsOf(s, 1, 2)).toEqual([]);
  });

  it('variants: the tabs come from the setup copy of the processor, also when several share it', () => {
    const m = new SyntheticModel('Two setups');
    const sets = ['first', 'second'].map((name, i) => {
      const set = m.formSet(GUID_A, name, { moduleId: `S#${i}` });
      const form = set.form(1, 'Main');
      form.checkbox(`Row of the ${name}`);
      if (i === 0) m.tab(form);
      return set.formSet.id;
    });
    for (const [id, set] of [['x', 0], ['y', 1], ['z', 1]] as const) m.model.variants.push({ id, label: id, formSetIds: [sets[set]!] });
    const s = createSession(m.build(), { variantId: 'x' });
    const prompts = () => s.page(s.tabs()[0]!).rows.map((r) => r.prompt);
    expect(prompts()).toEqual(['Row of the first']);
    s.variantId = 'z';
    expect([s.tabs().length, ...prompts()]).toEqual([1, 'Row of the second']);
    s.variantId = 'y';
    expect(prompts()).toEqual(['Row of the second']);
  });

  it('infers tabs when the menu list is missing, and says so', () => {
    const m = new SyntheticModel('Level 2');
    const set = m.formSet(GUID_A, 'Setup');
    const root = set.form(1, 'Root');
    root.ref('One', { formId: 2 });
    root.ref('Two', { formId: 3 });
    root.ref('Three', { formId: 4 }, { suppressIf: [X.always] });
    for (const [id, title] of [[2, 'One'], [3, 'Two'], [4, 'Three']] as const) set.form(id, title).checkbox('X');
    m.formSet(GUID_B, 'Other').form(1, 'Other page').checkbox('Z');
    const s = open(m);
    expect(s.tabs().map((t) => [t.title, t.origin.tag, t.origin.rule])).toEqual([['One', 'inferred', 'links-of-first-form'], ['Two', 'inferred', 'links-of-first-form']]);
    s.viewMode = 'show-hidden';
    expect(s.tabs().map((t) => t.title)).toEqual(['One', 'Two', 'Three', 'Other page']);
  });

  it('infers one tab per form set when the Setup module holds several', () => {
    const m = new SyntheticModel('Older');
    for (const [i, title] of ['Main', 'Advanced', 'Boot'].entries()) {
      m.formSet(`A0000000-0000-4000-8000-00000000000${i}`, title, { moduleId: '899407D7-99FE-43D8-9A21-79EC328CAC21#0' }).form(1, title).checkbox('X');
    }
    expect(open(m).tabs().map((t) => t.title)).toEqual(['Main', 'Advanced', 'Boot']);
  });
});

describe('one question in several forms', () => {
  it('has one value, can be set where it is open, and is named after the page the user can reach', () => {
    const { m, s: set, f, store } = small(['en-US', 'de-DE']);
    const closed = set.form(7, 'Closed copy');
    closed.form.visibility = { suppressIf: [], grayOutIf: [X.always], disableIf: [] };
    const q = closed.numeric('Ratio', range, { store, offset: 0, standard: 1 });
    const guessed = closed.oneOf('Guessed', [[4, 'Four']], { store, offset: 1 });
    const lang = closed.oneOf('Language', [[0, ''], [1, '']], { store: set.store('PlatformLang', 2), offset: 0, width: 2, standard: 0 });
    // As separate objects, which is how they arrive from a worker or from a file.
    f.form.items.push(...structuredClone([q, guessed, lang]));
    const s = open(m);
    expect(rowNamed(s, 'Ratio', 7)!.grayed).toBe(true);
    expect(rowNamed(s, 'Ratio')!.grayed).toBe(false);
    expect(s.setValue(q.key, 9)).toEqual({ ok: true });
    expect([rowNamed(s, 'Ratio', 7)!.value, rowNamed(s, 'Ratio')!.value]).toEqual([9, 9]);
    expect(s.changes()).toEqual([{ key: q.key, prompt: 'Ratio', path: ['First'], from: '1', to: '9' }]);
    for (const form of [1, 7]) {
      expect(rowNamed(s, 'Guessed', form)!.valueOrigin.rule).toBe('inferred-minimum');
      expect(rowNamed(s, 'Language', form)!.options).toHaveLength(2);
      expect(rowNamed(s, 'Language', form)!.unbound).toBeUndefined();
    }
    expect(s.exportProfile('x').values.filter((v) => v.prompt === 'Ratio')).toHaveLength(1);
  });

  it('question id 0 is no question that a condition can ask for', () => {
    const { m, s: set, f } = small();
    const made = f.ref('Made by the board', { formId: 2 }, { id: 0 });
    f.checkbox('Asks for 0', { suppressIf: [X.eq(0, 1)] });
    set.form(2, 'Second');
    const s = open(m);
    expect(made.questionId).toBe(0);
    expect(rowNamed(s, 'Made by the board')!.target).toEqual({ formSetId: set.formSet.id, formId: 2 });
    expect(rowNamed(s, 'Asks for 0')).toMatchObject({ visible: true, uncertain: true });
  });
});

describe('languages', () => {
  it('falls back to English, then to any language, never to internal names', () => {
    const { m, s: set, f } = small(['x-UEFI-AMI', 'fr-FR', 'en-US', 'de-DE']);
    for (const texts of [['id1', 'Bonjour', 'Hello', 'Hallo'], ['id2', 'Un', 'One'], ['id3', 'Seul'], ['id4']]) f.text(texts);
    set.formSet.titleId = 0;
    const s = createSession(m.build(), { language: 'de-DE' });
    expect(s.languages()).toEqual(['fr-FR', 'en-US', 'de-DE']);
    expect(prompts(rowsOf(s))).toEqual(['Hallo', 'One', 'Seul', '']);
    s.language = 'fr-FR';
    expect(prompts(rowsOf(s))).toEqual(['Bonjour', 'Un', 'Seul', '']);
  });

  it('the language row offers the real languages and switches the session', () => {
    const { m, s: set, f } = small(['en-US', 'de-DE']);
    const store = set.store('PlatformLang', 2);
    set.table.languages['en-US']![1] = 'English';
    set.table.languages['de-DE']![1] = 'Deutsch';
    const lang = f.oneOf(['Language', 'Sprache'], [[0, ''], [1, '']], { store, offset: 0, width: 2, standard: 0 });
    const s = open(m);
    expect(rowNamed(s, 'Language')).toMatchObject({ valueText: 'English', options: [{ value: 0, text: 'English' }, { value: 1, text: 'Deutsch' }] });
    expect(rowNamed(s, 'Language')!.unbound).toBeUndefined();
    s.setValue(lang.key, 1);
    expect(s.language).toBe('de-DE');
    expect(s.changes()).toMatchObject([{ prompt: 'Sprache', from: 'English', to: 'Deutsch' }]);
    s.discard();
    expect(s.language).toBe('en-US');
    s.language = 'de-DE';
    expect(s.getValue(lang.key)).toBe(1);
    expect(s.changes()).toEqual([]);
    s.loadDefaults('optimized');
    expect(s.language).toBe('de-DE');
  });
});

describe('run-time rows', () => {
  const simulated = { tag: 'simulated' as const, rule: 'test' };
  const made = (key: string, prompt: string): PageRow => ({
    key, kind: 'oneOf', prompt, help: '', valueText: 'SSD', value: 1, visible: true, hiddenReasons: [], grayed: false, uncertain: false,
    selectable: true, changed: false, options: [{ value: 1, text: 'SSD' }, { value: 2, text: 'USB' }], origin: simulated, valueOrigin: simulated,
  });

  it('marks rows without a binding and fills in the others', () => {
    const { m, f } = small();
    f.text('Fixed', 'Text');
    f.text('Only a line');
    f.text('Temperature', 'N/A');
    f.text('Name', ' ');
    const s = open(m);
    expect(rowsOf(s).map((r) => r.unbound ?? false)).toEqual([false, false, true, true]);
    const hub: { push: () => void } = { push: () => undefined };
    let value = '40 C';
    const provider: RuntimeRowProvider = {
      resolveText: (row) => (row.prompt === 'Temperature' ? { valueText: value, origin: simulated } : null),
      dynamicRows: () => [],
      subscribe: (l) => { hub.push = l; return () => { hub.push = () => undefined; }; },
    };
    s.setRuntimeProvider(provider);
    expect(rowNamed(s, 'Temperature')).toMatchObject({ valueText: '40 C', valueOrigin: simulated });
    expect(rowNamed(s, 'Temperature')!.unbound).toBeUndefined();
    let calls = 0;
    s.subscribe(() => { calls++; });
    value = '41 C';
    hub.push();
    expect(calls).toBe(1);
    expect(rowNamed(s, 'Temperature')!.valueText).toBe('41 C');
    s.setRuntimeProvider(null);
    expect(rowNamed(s, 'Temperature')).toMatchObject({ valueText: 'N/A', unbound: true });
  });

  it('dynamic rows can be edited, and replace the template row they stand for', () => {
    const { m, f, store } = small();
    f.subtitle('Order');
    const template = f.oneOf('Boot Option #%d', [[0, ''], [1, '']], { store, offset: 0, width: 2 });
    f.subtitle('End');
    const s = open(m);
    expect(rowsOf(s)[1]!.unbound).toBe(true);
    s.setRuntimeProvider({
      resolveText: () => null, subscribe: () => () => undefined,
      dynamicRows: () => [{ afterKey: template.key, rows: [made('dyn/1', 'Boot Option #1')] }, { afterKey: null, rows: [made('dyn/0', 'Top')] }, { afterKey: 'gone', rows: [made('dyn/9', 'Bottom')] }],
    });
    expect(prompts(rowsOf(s))).toEqual(['Top', 'Order', 'Boot Option #1', 'End', 'Bottom']);
    expect(s.setValue('dyn/1', 5).ok).toBe(false);
    expect(s.setValue('dyn/1', 2).ok).toBe(true);
    expect(rowNamed(s, 'Boot Option #1')).toMatchObject({ value: 2, valueText: 'USB', changed: true });
    expect(s.changes()).toMatchObject([{ prompt: 'Boot Option #1', from: 'SSD', to: 'USB' }]);
    s.save();
    expect(s.changes()).toEqual([]);
    expect(rowNamed(s, 'Boot Option #1')!.changed).toBe(false);
    s.step('dyn/1', 1);
    expect(s.getValue('dyn/1')).toBe(1);
    s.discard();
    expect(s.getValue('dyn/1')).toBe(2);
  });
});

describe('demo model', () => {
  it('is marked as synthetic and shows every kind and state', () => {
    const model = buildDemoModel();
    const s = createSession(model);
    expect(model.identity.board.value).toBe('Synthetic test firmware');
    expect(s.tabs()).toHaveLength(6);
    const all = model.formSets.flatMap((set) => set.forms.flatMap((form) => s.page({ formSetId: set.id, formId: form.formId }).rows));
    expect([...new Set(all.map((r) => r.kind))].sort()).toEqual(['action', 'checkbox', 'date', 'numeric', 'oneOf', 'orderedList', 'password', 'ref', 'resetButton', 'string', 'subtitle', 'text', 'time']);
    for (const state of ['grayed', 'uncertain', 'unbound'] as const) expect(all.some((r) => r[state]), state).toBe(true);
    s.language = 'de-DE';
    expect(s.tabs()[0]!.title).toBe('Übersicht');
  });
});
