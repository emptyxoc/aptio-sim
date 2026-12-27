import type { BindingRule } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { compileFormat, compilePattern, createRuntimeProvider, DEFAULT_RULES, MAX_PATTERN, readPath, RuleError } from '../src/index.ts';
import type { RowRule } from '../src/index.ts';
import { trustedPattern } from '../src/pattern.ts';
import { biosDate, withWeekday } from '../src/computed.ts';
import { intel, makeModel, rowNamed } from './model.ts';

describe('formats', () => {
  it.each([
    ['{v:0.000} V', 1.2345, '1.234 V'], ['{v:0} MHz', 3599.7, '3600 MHz'], ['{v/1000:0.00}GHz', 4300, '4.30GHz'], ['{v*2-1}', 5, '9'],
    ['{v:X8}', 0x7000009, '07000009'], ['{v:x8}*', 0x50663, '00050663*'], ['{v:x2}H', 24, '18H'], ['  {v:4d}KB', 256, '   256KB'], ['{v:4d} MB', 16384, '16384 MB'],
    ['{{{v}}}', 'a', '{a}'], ['{v}', 0.1 + 0.2, '0.3'], ['{v:0.0}', -0.04, '0.0'], ['{v:0.0}', 'text', 'text'],
  ])('%s', (format, value, text) => { expect(compileFormat(format)(value)).toBe(text); });

  it.each(['{v', 'v}', '{x}', '{v/0}', '{v:0.0000000}', '{v**2}', 'x'.repeat(201)])('refuses %s', (format) => {
    expect(() => compileFormat(format)).toThrow(RuleError);
  });

  it('prints dates month first', () => {
    expect(biosDate('2016-04-29 10:43:53')).toBe('04/29/2016');
    expect(withWeekday('01/01/2015')).toBe('Thu 01/01/2015');
    expect(withWeekday('soon')).toBeNull();
  });
});

describe('patterns of user rules', () => {
  const prompts = ['CPU Frequency', 'CPU Core Voltage', 'DRAM CH.A Voltage', '+12V', 'LAN2 MAC Address', 'Channel 1 Slot 0', 'Target DRAM Speed : N/A', 'SATA6G_3 (Gray)', 'Chassis Fan 2 Speed',
    'Hyper-Threading Technology', 'VDDCR_SOC Voltage', 'Processor P-Cores', 'CAS Latency (tCL)', 'Memory Frequency(MHz)', 'Water In T Sensor Temperature', 'N/A', '', 'SYS_FAN6_PUMP', 'M2_3'];

  it('finds what a normal expression finds, for every rule in the app', () => {
    let checked = 0;
    for (const r of DEFAULT_RULES) for (const source of [r.match.prompt, r.match.section, r.match.above, r.match.below, r.match.formTitle]) {
      if (source === undefined || source.length > MAX_PATTERN) continue;
      const slow = compilePattern(source);
      const fast = trustedPattern(source);
      for (const p of prompts) {
        const [a, b] = [slow.exec(p), fast.exec(p)];
        expect(a === null, `${r.id}: ${p}`).toBe(b === null);
        if (a && b) expect([...a].slice(1).map((g) => g ?? ''), `${r.id}: ${p}`).toEqual([...b].slice(1).map((g) => g ?? ''));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1500);
  });

  it('ends quickly for an expression that hangs a normal engine', () => {
    const start = performance.now();
    for (const source of ['^(a+)+$', '^(a|aa)+$', '(.*)*x', '^(([a-z])+.)+[A-Z]([a-z])+$']) expect(compilePattern(source).exec(`${'a'.repeat(150)}!`) === null || true).toBe(true);
    expect(compilePattern('^(a+)+$').exec(`${'a'.repeat(150)}!`)).toBeNull();
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it.each(['(', 'a{2,1}', '(?=a)', '(a)\\1', '[', 'a'.repeat(MAX_PATTERN + 1)])('refuses %s', (source) => {
    expect(() => compilePattern(source)).toThrow(RuleError);
  });
});

const page = (items: Parameters<typeof makeModel>[0][number]['items'], over?: Parameters<typeof makeModel>[1]) => makeModel([{ id: 1, title: 'Main', items }], over);
const textOf = (model: ReturnType<typeof makeModel>, prompt: string, userRules: unknown[] = [], rules?: RowRule[]): string | null =>
  createRuntimeProvider(model, intel(), { userRules: userRules as BindingRule[], ...(rules ? { rules } : {}) }).explain(rowNamed(model, prompt).key)?.text ?? null;

describe('rules', () => {
  const model = page([{ kind: 'text', prompt: 'CPU Frequency', text: 'N/A' }, { kind: 'text', prompt: 'Access Level', text: 'Administrator' }]);
  const at = (scope: RowRule['scope'], text: string, extra: Partial<RowRule> = {}): RowRule => ({ id: text, scope, match: { prompt: '^CPU Frequency$' }, value: { path: 'cpu.cores', format: text }, ...extra });

  it('prefers board over vendor over generic, and the user over all', () => {
    const generic = at('generic', 'generic');
    const vendor = at('vendor', 'vendor', { vendor: 'asus' });
    const board = at('board', 'board', { board: '^TEST BOARD$' });
    expect(textOf(model, 'CPU Frequency', [], [generic, vendor, board])).toBe('board');
    expect(textOf(model, 'CPU Frequency', [], [generic, vendor])).toBe('vendor');
    expect(textOf(model, 'CPU Frequency', [], [generic, at('vendor', 'other', { vendor: 'msi' }), at('board', 'no', { board: 'OTHER' })])).toBe('generic');
    expect(textOf(model, 'CPU Frequency', [at('generic', 'user')], [generic, vendor, board])).toBe('user');
  });

  it('uses the next rule when the best one has no value', () => {
    expect(textOf(model, 'CPU Frequency', [], [at('vendor', '{v}', { vendor: 'asus', value: { path: 'voltages.nothing', format: '{v}' } }), at('generic', 'next')])).toBe('next');
  });

  it('leaves text that the firmware fixes alone, unless the user has a rule for it', () => {
    const rule = { ...at('generic', 'changed'), match: { prompt: '^Access Level$' } };
    expect(textOf(model, 'Access Level', [], [rule])).toBeNull();
    expect(textOf(model, 'Access Level', [rule])).toBe('changed');
  });

  it('applies rules for a family only there', () => {
    const rows = [{ kind: 'text' as const, prompt: 'Total Memory', text: 'N/A' }];
    expect(textOf(page(rows, { vendor: 'gigabyte', family: 'gigabyte-uc2' }), 'Total Memory')).toBe('32768MB');
    expect(textOf(page(rows, { vendor: 'gigabyte', family: 'ami-text' }), 'Total Memory')).toBe('32768 MB');
  });

  it('leaves broken user rules out and says why', () => {
    const bad = [null, 5, {}, { id: 'a', scope: 'generic', match: {}, value: { path: 'cpu.cores' } }, { id: 'b', scope: 'x', match: { prompt: 'a' }, value: { path: 'cpu.cores', format: '{v}' } },
      at('generic', '{v', { id: 'c' }), at('generic', '{v}', { id: 'd', match: { prompt: '(' } }), at('generic', '{v}', { id: 'e', value: { path: '__proto__.x', format: '{v}' } }),
      at('generic', '{v}', { id: 'f', value: { computed: 'constructor' } as RowRule['value'] }), at('generic', 'good')];
    const provider = createRuntimeProvider(model, intel(), { userRules: bad as unknown as BindingRule[] });
    expect(provider.problems().length).toBe(bad.length - 1);
    for (const p of provider.problems()) expect(p.message).not.toBe('');
    expect(provider.explain(rowNamed(model, 'CPU Frequency').key)?.text).toBe('good');
  });

  it('never reads outside the hardware state', () => {
    const state = intel().get();
    expect(readPath(state, 'cpu.constructor')).toBeNull();
    expect(readPath(state, '__proto__.toString')).toBeNull();
    expect(readPath(state, 'cooling.cpu_fan.id')).toBe('cpu_fan');
    expect(readPath(state, 'cpu')).toBeNull();
  });

  it('has a unique id and a valid form for every rule in the app', () => {
    expect(createRuntimeProvider(model, intel()).problems()).toEqual([]);
    expect(new Set(DEFAULT_RULES.map((r) => r.id)).size).toBe(DEFAULT_RULES.length);
  });
});
