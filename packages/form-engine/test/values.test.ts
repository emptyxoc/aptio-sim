import type { Expr, RuntimeRowProvider, SetResult } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { createSession } from '../src/index.ts';
import { GUID_A, GUID_B, SyntheticModel, X, open, rowNamed, rowsOf, small } from './builder.ts';

const range = { min: 0, max: 255, step: 1 };

describe('variables', () => {
  it('questions on the same bytes stay in sync, also bit fields', () => {
    const { m, f, store } = small();
    const byte = f.numeric('Byte', range, { store, offset: 4, standard: 0, source: 'inferred-minimum' });
    const low = f.oneOf('Low bit', [[0, 'Off'], [1, 'On']], { store, offset: 4, bitOffset: 0, bitWidth: 1, standard: 1 });
    const mid = f.numeric('Middle', { min: 0, max: 7, step: 1 }, { store, offset: 4, bitOffset: 3, bitWidth: 3, standard: 5 });
    const word = f.numeric('Word', { min: 0, max: 65535, step: 1 }, { store, offset: 4, width: 2 });
    const s = open(m);
    expect(s.getValue(byte.key)).toBe(0b0010_1001);
    expect(s.setValue(byte.key, 0b1111_0110)).toEqual({ ok: true });
    expect([s.getValue(low.key), s.getValue(mid.key), s.getValue(word.key)]).toEqual([0, 6, 0xf6]);
    s.setValue(mid.key, 1);
    expect(s.getValue(byte.key)).toBe(0b1100_1110);
    s.setValue(word.key, 0x1234);
    expect(s.getValue(byte.key)).toBe(0x34);
  });

  it('a bit field may cross a byte border', () => {
    const { m, f, store } = small();
    const wide = f.numeric('Wide', { min: 0, max: 1023, step: 1 }, { store, offset: 2, bitOffset: 5, bitWidth: 10, width: 2 });
    f.numeric('Next', range, { store, offset: 4, standard: 0xaa });
    const s = open(m);
    s.setValue(wide.key, 1023);
    expect(s.getValue(wide.key)).toBe(1023);
    s.save();
    expect([...s.snapshot()[store]!.slice(2, 5)]).toEqual([0b1110_0000, 0b0111_1111, 0xaa]);
  });

  it('a text field can hold a number that is kept next to it', () => {
    const { m, f, store } = small();
    const volts = f.string('Volts', 0, 10, { store, offset: 4 });
    const s = open(m);
    const provider: Partial<RuntimeRowProvider> = {
      subscribe: () => () => undefined, resolveText: () => null, dynamicRows: () => [],
      textEntry: (key) => (key === volts.key ? {
        place: 30, width: 2, origin: { tag: 'extracted' }, text: (n) => (n === 0 ? 'Auto' : String(n)), colour: (n) => (n > 500 ? '!' : ''),
        accept: (t, n) => (/^\d+$/.test(t) ? Number(t) : /^a/i.test(t) ? 0 : n), next: (n, d) => Math.max(0, n + d),
      } : null),
    };
    s.setRuntimeProvider(provider as RuntimeRowProvider);
    const row = () => rowNamed(s, 'Volts')!;
    expect([s.getValue(volts.key), row().changed, row().numeric]).toEqual(['Auto', false, true]);
    expect(s.setValue(volts.key, '600')).toEqual({ ok: true });
    expect([s.getValue(volts.key), row().valueText, row().changed]).toEqual(['600', '!600', true]);
    s.setValue(volts.key, 'x');
    s.step(volts.key, 1);
    expect(s.getValue(volts.key)).toBe('601');
    s.save();
    expect([...s.snapshot()[store]!.slice(30, 32)]).toEqual([0x59, 2]);
    s.setValue(volts.key, 'auto');
    expect([s.getValue(volts.key), row().changed]).toEqual(['Auto', true]);
  });

  it('64-bit values and limits keep every digit', () => {
    const { m, f, store } = small();
    const big = f.numeric('Big', { min: 0, max: 2 ** 64, step: 0 }, { store, offset: 8, width: 8, standard: '9007199254740993' });
    const exact = f.numeric('Exact', { min: 0, max: 0, step: 0 }, { store, offset: 16, width: 8 });
    exact.range = { min: 2 ** 53, max: 2 ** 53, step: 2, exact: { min: '9007199254740993', max: '9007199254740999', step: '2' } };
    const s = open(m);
    expect(s.getValue(big.key)).toBe('9007199254740993');
    expect(s.setValue(big.key, '18446744073709551615').ok).toBe(true);
    expect(rowNamed(s, 'Big')!.valueText).toBe('18446744073709551615');
    expect(s.setValue(big.key, '18446744073709551616').ok).toBe(false);
    s.setValue(big.key, 7);
    expect(s.getValue(big.key)).toBe(7);
    expect(['9007199254740992', '9007199254740994', '9007199254740995', '9007199254741001'].map((v) => s.setValue(exact.key, v).ok)).toEqual([false, true, true, false]);
    s.step(exact.key, 1);
    expect(s.getValue(exact.key)).toBe('9007199254740997');
  });

  it('signed numbers are shown and checked with their sign', () => {
    const { m, f, store } = small();
    // Ranges may arrive as raw two's complement or as signed numbers.
    const a = f.numeric('A', { min: -20, max: 20, step: 5 }, { store, offset: 0, standard: -10 }, 'signed');
    const b = f.numeric('B', { min: 0xffec, max: 20, step: 5 }, { store, offset: 2, width: 2, standard: 0xfff6 }, 'signed');
    const s = open(m);
    expect([s.getValue(a.key), s.getValue(b.key)]).toEqual([-10, -10]);
    expect(rowNamed(s, 'B')!.range).toEqual({ min: -20, max: 20, step: 5 });
    expect(s.setValue(b.key, -25).ok).toBe(false);
    s.step(b.key, -1);
    expect(s.getValue(b.key)).toBe(-15);
  });

  it('a question without storage has its own place, and one variable is shared by form sets', () => {
    const m = new SyntheticModel('Two');
    const one = m.formSet(GUID_A, 'One');
    const two = m.formSet(GUID_B, 'Two');
    const f1 = one.form(1, 'F1');
    const f2 = two.form(1, 'F2');
    const p1 = f1.numeric('Private', range);
    const p2 = f1.numeric('Private too', range);
    const a = f1.numeric('A', range, { store: one.store('Shared', 8), offset: 3, standard: 1 });
    const b = f2.numeric('B', range, { store: two.store('Shared', 16), offset: 3 });
    const c = f2.numeric('C', range, { store: two.store('Shared', 16, { guid: GUID_B }), offset: 3 });
    const s = open(m);
    s.setValue(p1.key, 9);
    s.setValue(a.key, 77);
    expect([p1, p2, a, b, c].map((q) => s.getValue(q.key))).toEqual([9, 0, 77, 77, 0]);
  });
});

describe('modules for several processor families', () => {
  it('one variable name with different sizes stays apart, with one size it is shared', () => {
    const m = new SyntheticModel('Families');
    const make = (module: string, size: number, standard: number): string => {
      const set = m.formSet(GUID_A, 'CBS', { moduleId: `${module}#0` });
      return set.form(1, 'CBS').numeric('Value', range, { store: set.store('AmdSetup', size), offset: 0, standard }).key;
    };
    const [a, b, c] = [make('M1', 10, 1), make('M2', 12, 2), make('M3', 12, 2)] as const;
    const s = open(m);
    s.setValue(b, 9);
    expect([a, b, c].map((k) => s.getValue(k))).toEqual([1, 9, 9]);
  });
});

describe('defaults', () => {
  it('follow the lookup order, whatever the order in the file', () => {
    const { m, s: set, f, store } = small();
    const strong = f.numeric('Strong', range, { store, offset: 1, standard: 8, source: 'setupdata' });
    f.numeric('Weak', range, { store, offset: 1, standard: 3, source: 'inferred-minimum' });
    const nv = set.store('Nv', 4, { guid: GUID_B, defaults: { standard: Uint8Array.of(11, 12, 13, 14), source: 'StdDefaults' } });
    const covered = f.numeric('Covered', range, { store: nv, offset: 2, standard: 99 });
    const guessed = f.oneOf('Guessed', [[4, 'Four'], [5, 'Five']], { store, offset: 6 });
    const s = open(m);
    expect([strong, covered, guessed].map((q) => s.getValue(q.key))).toEqual([8, 13, 4]);
    expect(rowNamed(s, 'Covered')!.valueOrigin).toMatchObject({ tag: 'extracted', rule: 'default:StdDefaults' });
    expect(rowNamed(s, 'Guessed')!.valueOrigin).toMatchObject({ tag: 'inferred', rule: 'inferred-minimum' });
    s.setValue(strong.key, 9);
    expect(rowNamed(s, 'Strong')!.valueOrigin.tag).toBe('simulated');
  });

  it('loading them leaves settings without a default alone', () => {
    const { m, f, store } = small();
    const none = f.numeric('None', range, { store, offset: 0 });
    const some = f.numeric('Some', range, { store, offset: 1, standard: 5 });
    const s = open(m);
    s.setValue(none.key, 7);
    s.setValue(some.key, 7);
    s.loadDefaults('optimized');
    expect([s.getValue(none.key), s.getValue(some.key)]).toEqual([7, 5]);
  });

  it('calculated defaults: the first entry whose condition is not true counts, against the state at load time', () => {
    const { m, f, store } = small();
    const mode = f.oneOf('Mode', [[0, 'A'], [1, 'B']], { store, offset: 0 });
    const q = f.numeric('Q', range, { store, offset: 1, source: 'none' });
    const twice: Expr = [{ op: 'questionRef1', questionId: mode.questionId }, { op: 'uint', value: 10 }, { op: 'add' }];
    q.defaults.computed = [
      { cls: 'failsafe', value: 99, suppressIf: [] },
      { cls: 'standard', value: 50, suppressIf: [X.eq(mode, 0)] },
      { cls: 'standard', expr: twice, suppressIf: [] },
      { cls: 'standard', value: 1, suppressIf: [] },
    ];
    const chained = f.numeric('Chained', range, { store, offset: 2, source: 'ifr-default' });
    chained.defaults.computed = [{ cls: 'standard', expr: [{ op: 'questionRef1', questionId: q.questionId }, { op: 'uint', value: 2 }, { op: 'multiply' }], suppressIf: [] }];
    const s = open(m);
    expect([s.getValue(q.key), s.getValue(chained.key)]).toEqual([10, 20]);
    expect(rowNamed(s, 'Q')).toMatchObject({ uncertain: false, valueOrigin: { tag: 'extracted', rule: 'default:ifr-default (calculated)' } });
    s.setValue(mode.key, 1);
    expect(s.getValue(q.key)).toBe(10);
    s.loadDefaults('optimized');
    expect([s.getValue(q.key), s.getValue(chained.key)]).toEqual([50, 100]);
    s.loadDefaults('failsafe');
    expect([s.getValue(q.key), s.getValue(chained.key)]).toEqual([99, 198]);
  });

  it('calculated defaults rank below setupdata and NVRAM, also on shared bytes', () => {
    const { m, s: set, f, store } = small();
    const nv = set.store('Nv', 2, { guid: GUID_B, defaults: { standard: Uint8Array.of(7, 8), source: 'StdDefaults' } });
    const computed = [{ cls: 'standard' as const, value: 1, suppressIf: [] }];
    const inNv = f.numeric('In NVRAM', range, { store: nv, offset: 0 });
    const own = f.numeric('Own setupdata', range, { store, offset: 0, standard: 2, source: 'setupdata' });
    const twin = f.numeric('Twin', range, { store, offset: 1 });
    const other = f.numeric('Other', range, { store, offset: 1, standard: 3, source: 'setupdata' });
    for (const q of [inNv, own, twin]) q.defaults.computed = computed;
    const s = open(m);
    expect([inNv, own, twin, other].map((q) => s.getValue(q.key))).toEqual([7, 2, 3, 3]);
  });

  it('an unknown default condition is skipped and marked', () => {
    const { m, f, store } = small();
    const q = f.numeric('Q', range, { store, offset: 0 });
    q.defaults.computed = [{ cls: 'standard', value: 5, suppressIf: [X.unknown] }, { cls: 'standard', value: 6, suppressIf: [] }];
    const loop = f.numeric('Loop', range, { store, offset: 1 });
    loop.defaults.computed = [{ cls: 'standard', expr: [{ op: 'questionRef1', questionId: loop.questionId }, { op: 'one' }, { op: 'add' }], suppressIf: [] }];
    const s = open(m);
    expect(s.getValue(q.key)).toBe(6);
    expect(rowNamed(s, 'Q')!.uncertain).toBe(true);
    expect(typeof s.getValue(loop.key)).toBe('number');
  });
});

describe('bytes set by the hardware', () => {
  it('are no change and survive discard, every kind of defaults and restore', () => {
    const { m, f, store } = small();
    const cpu = f.numeric('Processor type', range, { store, offset: 0, standard: 0 });
    const own = f.numeric('Own', range, { store, offset: 1, standard: 5 });
    const s = createSession(m.build());
    const empty = s.snapshot();
    s.setValue(own.key, 6);
    s.saveUserDefaults();
    expect(s.setMachineBytes!(store, 0, Uint8Array.of(3))).toBe(true);
    expect(s.changes().map((c) => c.prompt)).toEqual(['Own']);
    expect(rowNamed(s, 'Processor type')).toMatchObject({ value: 3, changed: false, valueOrigin: { tag: 'simulated', rule: 'virtual-hardware' } });
    for (const act of [() => s.discard(), () => s.loadDefaults('optimized'), () => s.loadDefaults('failsafe'), () => s.loadDefaults('user'), () => s.loadDefaults('previous'), () => s.restore(empty)]) {
      act();
      expect(s.getValue(cpu.key)).toBe(3);
    }
    expect(s.changes()).toEqual([]);
    // Also after the user edited and saved the byte.
    s.setValue(cpu.key, 9);
    s.save();
    s.saveUserDefaults();
    for (const kind of ['optimized', 'user'] as const) { s.loadDefaults(kind); expect(s.getValue(cpu.key)).toBe(3); }
  });

  it('are refused outside the variable, and the same bytes again notify nobody', () => {
    const { m, f, store } = small();
    const own = f.numeric('No variable', range);
    const s = createSession(m.build());
    const set = (id: string, offset: number, ...bytes: number[]): boolean => s.setMachineBytes!(id, offset, Uint8Array.from(bytes));
    let calls = 0;
    // A listener that sets the bytes each time must not run for ever.
    s.subscribe(() => { calls++; set(store, 62, 1, 2); });
    expect([set(store, 63, 1, 2), set(store, -1, 1), set(store, 0.5, 1), set(store, NaN, 1), set('nothing', 0, 1), set(`~private/${own.key}`, 0, 1)]).toEqual([false, false, false, false, false, false]);
    expect(calls).toBe(0);
    expect(set(store, 62, 1, 2)).toBe(true);
    expect(set(store, 62, 1, 2)).toBe(true);
    expect(calls).toBe(1);
    expect([...s.snapshot()[store]!.slice(61)]).toEqual([0, 1, 2]);
  });

  it('count for conditions, DisableIf and calculated defaults as if they had been there at the start', () => {
    const { m, f, store } = small();
    const cpu = f.numeric('Cpu', range, { store, offset: 0, standard: 0 });
    f.checkbox('Only cpu 2', { suppressIf: [X.not(X.eq(cpu, 2))] });
    f.checkbox('Not cpu 2', { disableIf: [X.eq(cpu, 2)] });
    const edited = f.numeric('Edited', range, { store, offset: 1, standard: 0 });
    f.checkbox('Off by an edit', { disableIf: [X.eq(edited, 1)] });
    const plusTen = [{ cls: 'standard' as const, expr: [{ op: 'questionRef1' as const, questionId: cpu.questionId }, { op: 'uint' as const, value: 10 }, { op: 'add' as const }], suppressIf: [] }];
    const [follows, kept] = [f.numeric('Follows', range, { store, offset: 2 }), f.numeric('Kept', range, { store, offset: 3 })];
    for (const q of [follows, kept]) q.defaults.computed = plusTen;
    const s = createSession(m.build());
    expect([s.getValue(follows.key), s.getValue(kept.key)]).toEqual([10, 10]);
    s.setValue(kept.key, 77);
    s.setValue(edited.key, 1);
    s.setMachineBytes!(store, 0, Uint8Array.of(2));
    expect(rowsOf(s).map((r) => r.prompt)).toEqual(['Cpu', 'Only cpu 2', 'Edited', 'Off by an edit', 'Follows', 'Kept']);
    expect([s.getValue(follows.key), s.getValue(kept.key)]).toEqual([12, 77]);
    expect(s.changes().map((c) => [c.prompt, c.from])).toEqual([['Edited', '0'], ['Kept', '12']]);
  });

  it('a profile does not overwrite them', () => {
    const { m, f, store } = small();
    const cpu = f.numeric('Cpu', range, { store, offset: 0, standard: 1 });
    const s = createSession(m.build());
    const profile = s.exportProfile('x');
    s.setMachineBytes!(store, 0, Uint8Array.of(2));
    expect(s.importProfile(profile)).toEqual({ applied: 0, unmatched: [{ prompt: 'Cpu', reason: 'The hardware decides this value.' }] });
    expect(s.getValue(cpu.key)).toBe(2);
  });
});

describe('editing', () => {
  const refused = (r: SetResult): boolean => !r.ok && r.reason !== '';

  it('refuses what the form forbids and leaves the value alone', () => {
    const { m, f, store } = small();
    const n = f.numeric('N', { min: 10, max: 20, step: 5 }, { store, offset: 0, standard: 10 });
    const o = f.oneOf('O', [[1, 'One'], [2, 'Two', [X.eq(n, 10)]]], { store, offset: 1, standard: 1 });
    const t = f.string('T', 2, 4, { store, offset: 2 });
    const ro = f.checkbox('R', { store, offset: 12, readOnly: true });
    const s = open(m);
    for (const [key, value] of [[n.key, 9], [n.key, 21], [n.key, 10.5], [n.key, 'x'], [n.key, null], [n.key, [1]], [o.key, 3], [o.key, 2], [t.key, 'a'], [t.key, 'abcde'], [ro.key, true], ['nothing', 1]] as const) {
      expect(refused(s.setValue(key, value as never)), `${key} ${String(value)}`).toBe(true);
    }
    expect(s.changes()).toEqual([]);
    expect([s.setValue(n.key, 15), s.setValue(o.key, 2), s.setValue(t.key, 'abc')].every((r) => r.ok)).toBe(true);
    expect(s.getValue(t.key)).toBe('abc');
  });

  it('InconsistentIf refuses the value, NoSubmitIf refuses saving, WarningIf only warns', () => {
    const { m, f, store } = small();
    const than = (value: number): Expr => [{ op: 'this' }, { op: 'uint', value }, { op: 'greaterThan' }];
    const n = f.numeric('N', range, { store, offset: 0, standard: 1, validators: [
      { kind: 'inconsistentIf', condition: than(100), message: 'Too much' },
      { kind: 'noSubmitIf', condition: than(50), message: 'Not saved' },
      { kind: 'warningIf', condition: than(20), message: 'Careful' },
    ] });
    const s = open(m);
    expect(s.setValue(n.key, 101)).toEqual({ ok: false, reason: 'Too much' });
    expect(s.getValue(n.key)).toBe(1);
    expect(s.setValue(n.key, 60)).toEqual({ ok: true, warning: 'Careful' });
    expect(s.save()).toEqual({ ok: false, reason: 'Not saved' });
    s.setValue(n.key, 10);
    expect(s.save()).toEqual({ ok: true });
  });

  it('steps over hidden and grayed options, and stops numbers at their limits', () => {
    const { m, f, store } = small();
    const o = f.oneOf('O', [[1, 'One'], [2, 'Two', [X.always]], [3, 'Three'], [4, 'Four']], { store, offset: 0, standard: 1 });
    o.options![2]!.grayOutIf = [X.always];
    const n = f.numeric('N', { min: 10, max: 31, step: 5 }, { store, offset: 1, standard: 30 });
    const off = f.numeric('Off grid', { min: 0, max: 100, step: 10 }, { store, offset: 2, standard: 14 });
    const c = f.checkbox('C', { store, offset: 3 });
    const s = open(m);
    expect(rowNamed(s, 'O')!.options).toEqual([{ value: 1, text: 'One' }, { value: 3, text: 'Three', grayed: true }, { value: 4, text: 'Four' }]);
    expect(refused(s.setValue(o.key, 3))).toBe(true);
    const walk = (key: string, dir: 1 | -1, times: number): unknown[] => Array.from({ length: times }, () => { s.step(key, dir); return s.getValue(key); });
    expect(walk(o.key, 1, 3)).toEqual([4, 1, 4]);
    // 35 is above the maximum, so nothing happens.
    expect(walk(n.key, 1, 2)).toEqual([30, 30]);
    expect(walk(n.key, -1, 5)).toEqual([25, 20, 15, 10, 10]);
    expect(walk(off.key, -1, 2)).toEqual([4, 4]);
    s.discard();
    expect(walk(off.key, 1, 1)).toEqual([24]);
    expect(walk(c.key, 1, 2)).toEqual([true, false]);
  });

  it('goes round at the limits when the image does, and has no steps with a step of 0', () => {
    const { m, f, store } = small();
    const n = f.numeric('N', { min: 10, max: 20, step: 5 }, { store, offset: 0, standard: 20 });
    const none = f.numeric('No step', { min: 0, max: 20, step: 0 }, { store, offset: 1, standard: 3 });
    const s = open(m);
    s.setRuntimeProvider({ resolveText: () => null, dynamicRows: () => [], subscribe: () => () => {}, numberRules: () => ({ wraps: true, grid: 'keep', outside: 'refuse' }) });
    const walk = (key: string, dir: 1 | -1, times: number): unknown[] => Array.from({ length: times }, () => { s.step(key, dir); return s.getValue(key); });
    expect(walk(n.key, 1, 2)).toEqual([10, 15]);
    expect(walk(n.key, -1, 2)).toEqual([10, 20]);
    s.setValue(n.key, 18);
    expect(walk(n.key, 1, 1)).toEqual([18]);
    expect(walk(none.key, 1, 1)).toEqual([3]);
    expect(rowNamed(s, 'N')!.range).toMatchObject({ min: 10, max: 20, step: 5, wraps: true, outside: 'refuse' });
  });

  it('lists changes once per variable, and saves, discards and loads defaults', () => {
    const { m, f, store } = small();
    const hidden = f.oneOf('Hidden twin', [[0, 'Off'], [1, 'On']], { store, offset: 0, standard: 0, failsafe: 1, suppressIf: [X.always] });
    const shown = f.oneOf('Shown', [[0, 'Disabled'], [1, 'Enabled']], { store, offset: 0, standard: 0, failsafe: 1 });
    const s = open(m);
    let calls = 0;
    const stop = s.subscribe(() => { calls++; });
    s.setValue(shown.key, 1);
    expect(calls).toBe(1);
    expect(s.getValue(hidden.key)).toBe(1);
    expect(s.changes()).toEqual([{ key: shown.key, prompt: 'Shown', path: ['First'], from: 'Disabled', to: 'Enabled' }]);
    expect(rowNamed(s, 'Shown')!.changed).toBe(true);
    s.discard();
    expect(s.getValue(shown.key)).toBe(0);
    s.setValue(shown.key, 1);
    s.saveUserDefaults();
    s.save();
    expect(s.changes()).toEqual([]);
    const after = (kind: 'optimized' | 'failsafe' | 'previous' | 'user'): unknown => { s.loadDefaults(kind); return s.getValue(shown.key); };
    expect([after('optimized'), after('previous'), after('optimized'), after('failsafe'), after('optimized'), after('user')]).toEqual([0, 1, 0, 1, 0, 1]);
    stop();
    calls = 0;
    s.discard();
    expect(calls).toBe(0);
  });

  it('passwords are never kept, shown or exported', () => {
    const { m, f, store } = small();
    const pw = f.password('Password', 3, 8, { id: 50, store, offset: 20 });
    f.text('State', 'Not installed', { suppressIf: [X.not(X.eq(50, 0))] });
    const s = open(m);
    expect(s.setValue(pw.key, 'ab').ok).toBe(false);
    expect(s.setValue(pw.key, 'secret1').ok).toBe(true);
    expect(rowsOf(s).map((r) => [r.prompt, r.valueText, r.value])).toEqual([['Password', '********', null]]);
    expect(s.changes()).toMatchObject([{ from: '', to: '********' }]);
    s.save();
    expect(JSON.stringify([s.exportProfile('p'), s.changes(), rowsOf(s), s.search('pass')])).not.toContain('secret1');
    expect(Object.values(s.snapshot()).every((b) => b.every((x) => x === 0))).toBe(true);
    s.setValue(pw.key, '');
    expect(rowsOf(s)).toHaveLength(2);
  });

  it('ordered lists start in form order and accept only their own options', () => {
    const { m, f, store } = small();
    const list = f.orderedList('Order', [[5, 'Five'], [6, 'Six'], [7, 'Seven']], { store, offset: 0 });
    const s = open(m);
    expect(s.getValue(list.key)).toEqual([5, 6, 7]);
    expect(s.setValue(list.key, [7, 5, 6]).ok).toBe(true);
    expect(rowNamed(s, 'Order')!.valueText).toBe('Seven, Five, Six');
    for (const bad of [[5, 5, 6], [8], [5, 6, 7, 5], [0], [5.5]]) expect(s.setValue(list.key, bad).ok).toBe(false);
  });

  it('date and time without a variable are a running clock', () => {
    const { m, f } = small();
    const date = f.question('date', 'Date');
    const time = f.question('time', 'Time');
    let now = new Date(2026, 1, 28, 23, 59, 58).getTime();
    const s = createSession(m.build(), { now: () => now });
    const shown = (): string[] => rowsOf(s).map((r) => r.valueText);
    expect(shown()).toEqual(['02/28/2026', '23:59:58']);
    now += 2000;
    expect(shown()).toEqual(['03/01/2026', '00:00:00']);
    expect(rowsOf(s)[0]!.valueOrigin.tag).toBe('simulated');
    expect(s.setValue(date.key, [2027, 2, 29]).ok).toBe(false);
    expect(s.setValue(date.key, [2028, 2, 29]).ok).toBe(true);
    expect(s.setValue(time.key, [24, 0, 0]).ok).toBe(false);
    expect(s.setValue(time.key, [8, 30, 0]).ok).toBe(true);
    now += 1000;
    expect(shown()).toEqual(['02/29/2028', '08:30:01']);
    const other = createSession(m.build(), { now: () => now });
    other.restore(s.snapshot());
    expect(rowsOf(other)[0]!.valueText).toBe('02/29/2028');
  });

  it('a snapshot brings back saved values, open edits and user defaults', () => {
    const { m, f, store } = small();
    const a = f.numeric('A', range, { store, offset: 0, standard: 1 });
    const s = open(m);
    s.setValue(a.key, 2);
    s.saveUserDefaults();
    s.setValue(a.key, 3);
    s.save();
    s.setValue(a.key, 4);
    const t = createSession(m.model);
    t.restore(s.snapshot());
    expect(t.getValue(a.key)).toBe(4);
    t.discard();
    expect(t.getValue(a.key)).toBe(3);
    t.loadDefaults('user');
    expect(t.getValue(a.key)).toBe(2);
    t.restore({ [store]: new Uint8Array(3) });
    expect(t.getValue(a.key)).toBe(2);
  });
});
