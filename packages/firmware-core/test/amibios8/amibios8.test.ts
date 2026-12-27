import { existsSync, readFileSync } from 'node:fs';
import { DEFAULT_LIMITS, FirmwareError } from '@aptio/contracts';
import type { FirmwareModel, Question } from '@aptio/contracts';
import { LOCAL_IMAGES } from '@aptio/test-corpus';
import { describe, expect, it } from 'vitest';
import { alarmList, alarmRule, busSpeeds, hiddenRule, lineColour, versionText } from '../../src/amibios8/handlers.ts';
import { readAmibios8 } from '../../src/amibios8/index.ts';
import { decodeLh5 } from '../../src/amibios8/lh5.ts';
import { SLOT, cleanLabel, readLanguage } from '../../src/amibios8/strings.ts';

const path = (id: string): string => LOCAL_IMAGES.find((i) => i.id === id)?.path ?? '';
const has = (id: string): boolean => path(id) !== '' && existsSync(path(id));
const read = (id: string): Uint8Array => new Uint8Array(readFileSync(path(id)));
const open = (bytes: Uint8Array): FirmwareModel => readAmibios8(bytes, 'x.rom', 'hash', DEFAULT_LIMITS).model;

/** Fields of the given widths, highest bit first. */
function bits(...fields: [width: number, value: number][]): Uint8Array {
  const text = fields.map(([w, v]) => v.toString(2).padStart(w, '0')).join('') + '0'.repeat(64);
  return Uint8Array.from({ length: text.length >> 3 }, (_, i) => parseInt(text.slice(i * 8, i * 8 + 8), 2));
}

describe('lh5', () => {
  // A block of 7 symbols whose tables each hold one entry, so the symbols themselves take no bits.
  const block = bits([16, 7], [5, 0], [5, 0], [9, 0], [9, 0x41], [4, 0], [4, 0]);
  it('reads a block with one symbol', () => { expect(String.fromCharCode(...decodeLh5(block, 7))).toBe('AAAAAAA'); });
  it('refuses data that ends early or makes no sense, and does not hang', () => {
    for (const data of [new Uint8Array(0), new Uint8Array(3), new Uint8Array(64).fill(0xff), new Uint8Array(64)]) {
      expect(() => decodeLh5(data, 1 << 20)).toThrow(FirmwareError);
    }
  });
});

describe('texts', () => {
  it('drops colour codes and keeps the place of a reading', () => {
    expect(cleanLabel('$A77Voltage $E1712345')).toBe(`Voltage ${SLOT.repeat(5)}`);
    expect(cleanLabel('$A11$A99123456789ab123456789ab\nMin')).toBe(`${SLOT.repeat(22)}\nMin`);
    expect(cleanLabel('Plain 123')).toBe('Plain 123');
  });
  it('gives null for anything that is no language module', () => {
    for (const b of [new Uint8Array(0), new Uint8Array(40), Uint8Array.from([...Buffer.from('GNALSU'), ...new Array(40).fill(0xff)])]) expect(readLanguage(b)).toBeNull();
  });
});

describe('what a handler says about its line', () => {
  // cmp ax, 8; je +3; retf; nop; nop; mov cl, 7Eh; mov ax, 55AAh; retf
  const code = [0x83, 0xf8, 8, 0x74, 3, 0x90, 0x90, 0x90, 0xb1, 0x7e, 0xb8, 0xaa, 0x55, 0xcb];
  it('reads the colour, and nothing from other code', () => {
    expect(lineColour(Uint8Array.from(code), 0)).toBe(0x7e);
    expect(lineColour(Uint8Array.from([0xcb, ...code]), 0)).toBeNull();
    expect(lineColour(Uint8Array.from(code.slice(0, 5)), 0)).toBeNull();
    expect(lineColour(new Uint8Array(0), 0)).toBeNull();
  });
  it('reads version numbers, and nothing from other code', () => {
    const part = (n: number, next: number): number[] => [0xb8, n, 0, 0xe8, 0, 0, 0x67, 0x26, 0xc6, 0x07, next, 0x66, 0x47];
    const jump = [0xb8, 6, 0, 0xe9, 0, 0];
    expect(versionText(Uint8Array.from([...jump, ...part(2, 0x2e), ...part(0x24, 0)]), 0)).toBe('2.24');
    expect(versionText(Uint8Array.from([...jump, ...part(2, 0x2e)]), 0)).toBeNull();
    expect(versionText(Uint8Array.from([...jump, ...part(2, 0x41)]), 0)).toBeNull();
  });
});

describe('conditions in handler code', () => {
  const READ = 0x40001000;
  const call = [0x9a, 0x00, 0x10, 0x00, 0x40];
  // mov ax, 4F0h; call read; cmp al, 5; jne hidden; mov ah, 2; retf; hidden: mov ah, 7; retf
  const direct = [0xb8, 0xf0, 0x04, ...call, 0x3c, 5, 0x75, 3, 0xb4, 2, 0xcb, 0xb4, 7, 0xcb];
  it('hides an option unless a setting has a value', () => {
    expect(hiddenRule(Uint8Array.from(direct), 0, READ, false)).toEqual({ token: 0x4f0, value: 5, equal: false });
  });
  it('accepts an unknown answer only when both ways agree', () => {
    // call x; jc second; first copy; second copy
    const fork = [0xe8, 0, 0, 0x72, direct.length, ...direct, ...direct];
    expect(hiddenRule(Uint8Array.from(fork), 0, READ, false)).toEqual({ token: 0x4f0, value: 5, equal: false });
    const other = [...fork];
    other[5 + direct.length + 9] = 6;
    expect(hiddenRule(Uint8Array.from(other), 0, READ, false)).toBeNull();
  });
  it('reads a chain of values, and both ways behind each jump', () => {
    // mov ax, 520h; call read; cmp al, 0; je shown; cmp al, 1; je more; cmp al, 2; je shown
    // shown: xor ax, ax; retf; more: call x; je +3; mov ax, 4000h; mov ax, 4000h; retf
    const chain = [0xb8, 0x20, 0x05, ...call, 0x3c, 0, 0x74, 8, 0x3c, 1, 0x74, 7, 0x3c, 2, 0x74, 0, 0x33, 0xc0, 0xcb, 0xe8, 0, 0, 0x74, 3, 0xb8, 0, 0x40, 0xb8, 0, 0x40, 0xcb];
    expect(hiddenRule(Uint8Array.from(chain), 0, READ, true)).toEqual({ token: 0x520, value: 1, equal: true, values: [1] });
    chain.splice(-2, 1, 0);
    expect(hiddenRule(Uint8Array.from(chain), 0, READ, true)).toBeNull();
  });
  it('ends on loops and at the end of the data', () => {
    expect(hiddenRule(Uint8Array.from([0xb8, 0x20, 0x05, ...call, 0x3c, 0, 0x74, 0xfe, 0x3c, 1, 0x74, 0xfe, 0x74, 0xfe]), 0, READ, true)).toBeNull();
    for (const f of [(b: Uint8Array) => busSpeeds(b, 0, () => true, 333), (b: Uint8Array) => alarmList(b, 0, 0x6868), (b: Uint8Array) => alarmRule(b, 0, READ)]) {
      for (const b of [new Uint8Array(0), new Uint8Array(600).fill(0x68), Uint8Array.from([0xbb, 0, 0, 0x81, 0xfb, 8, 0, 0])]) expect(f(b)).toBeNull();
    }
    expect(hiddenRule(Uint8Array.from([0xeb, 0xfe]), 0, READ, false)).toBeNull();
    expect(hiddenRule(Uint8Array.from([0x72, 0xfe, 0x72, 0xfc]), 0, READ, false)).toBeNull();
    expect(hiddenRule(Uint8Array.from([0x50]), 0, READ, true)).toBeNull();
  });
});

const questions = (m: FirmwareModel): Question[] => m.formSets[0]!.forms.flatMap((f) => f.items).filter((i): i is Question => 'questionId' in i);
const text = (m: FirmwareModel, id: number): string => (m.stringTables[0]!.languages['en-US']![id] ?? '').trim();
const named = (m: FirmwareModel, name: string): Question => questions(m).find((x) => text(m, x.promptId) === name)!;
const options = (m: FirmwareModel, name: string): string[] => named(m, name).options!.map((o) => text(m, o.textId));

describe.skipIf(!has('asus-r3e-1502-legacy'))('Rampage III Extreme 1502', () => {
  const m = has('asus-r3e-1502-legacy') ? open(read('asus-r3e-1502-legacy')) : null!;
  it('knows the board', () => {
    expect(m.identity).toMatchObject({ board: { value: 'Rampage III Extreme' }, biosVersion: { value: '1502' }, biosDate: { value: '2011-10-03' }, chipset: { value: 'X58' }, coreVersion: { value: '8.00' } });
    expect(m).toMatchObject({ level: 3, interface: { family: 'amibios8', vendor: 'asus' }, counts: { forms: 58, questions: 428 } });
    expect(Object.keys(m.stringTables[0]!.languages)).toEqual(['en-US', 'fr-FR', 'de-DE']);
  });
  it('has the menu bar of the board', () => {
    const titles = m.rootMenu.map((r) => text(m, m.formSets[0]!.forms.find((f) => f.formId === r.formId)!.titleId));
    expect(titles).toEqual(['Extreme Tweaker', 'Main', 'Advanced', 'Power', 'Boot', 'Tools', 'Exit']);
  });
  it('reads lists, defaults and conditions', () => {
    expect(options(m, 'Ai Overclock Tuner')).toEqual(['Manual', 'Auto', 'X.M.P.', 'CPU Level Up', 'ROG Memory Profile']);
    expect(named(m, 'Ai Overclock Tuner').defaults.standard).toBe(1);
    expect(options(m, 'DRAM Frequency')).toEqual(['Auto', ...[800, 1066, 1333, 1600, 1866, 2133, 2400].map((n) => `DDR3-${n}MHz`)]);
    expect(named(m, 'BCLK Frequency')).toMatchObject({ kind: 'numeric', range: { min: 100, max: 500 }, defaults: { standard: 133 } });
    const tuner = named(m, 'Ai Overclock Tuner').questionId;
    expect(named(m, 'eXtreme Memory Profile').visibility.suppressIf).toEqual([[{ op: 'eqIdVal', questionId: tuner, value: 5 }, { op: 'not' }]]);
    expect(named(m, 'Change Supervisor Password').kind).toBe('password');
  });
  it('takes font, line colours and version numbers from the file', () => {
    expect(m.resources.fonts).toHaveLength(1);
    const items = m.formSets[0]!.forms.flatMap((f) => f.items);
    const records = (widget: string) => Object.fromEntries(m.resources.geometry.filter((g) => g.widget === widget).map((g) => [text(m, items.find((i) => i.key.endsWith(`/o${g.property}`))!.promptId), g.text ?? g.value]));
    // Yellow on grey for the two targets; the lines below them leave the colour to their class.
    expect(records('colour')).toMatchObject({ 'Target CPU Frequency:': 0x7e, 'Target DRAM Frequency:': 0x7e });
    expect(records('colour')).not.toHaveProperty('LN2 Mode:');
    expect(records('fixed')).toMatchObject({ 'Module Version:': '01.0D' });
    expect(m.resources.geometry.find((g) => g.widget === 'footer')?.text).toContain('American Megatrends');
  });
});

describe.skipIf(!has('asus-rampage-extreme-1301'))('Rampage Extreme 1301', () => {
  const m = has('asus-rampage-extreme-1301') ? open(read('asus-rampage-extreme-1301')) : null!;
  it('follows a chain that starts in the second megabyte and goes on in the first', () => {
    expect(m).toMatchObject({ level: 3, counts: { forms: 50 }, identity: { board: { value: 'Rampage Extreme' }, biosVersion: { value: '1301' }, chipset: { value: 'X48' } } });
  });
  it('works out memory speeds from bus and strap', () => {
    expect(options(m, 'DRAM Frequency')).toEqual(['Auto', ...['667', '800', '835', '887', '1002', '1066', '1111', '1333', '*1600', '*1800', '*2000'].map((n) => `DDR3-${n}MHz${n.startsWith('*') ? '*' : ''}`)]);
  });
  it('reads lists behind jumps, alarm fields and readings', () => {
    expect(options(m, 'Intel(R) SpeedStep(TM) Tech')).toEqual(['Enabled', 'Disabled']);
    expect(options(m, 'RTC Alarm Date').slice(0, 3)).toEqual(['Every Day', '01', '02']);
    expect(options(m, 'RTC Alarm Minute')).toHaveLength(60);
    expect(options(m, 'RTC Alarm Hour')[0]).toBe('00');
    for (const name of ['12V   Voltage', 'MB Temperature', 'NB Temperature']) expect(options(m, name)[0]).toBe('Ignored');
  });
  it('knows when a field is hidden', () => {
    const id = (name: string): number => named(m, name).questionId;
    expect(named(m, 'FSB Frequency').visibility.suppressIf).toEqual([[{ op: 'eqIdValList', questionId: id('Ai Overclock Tuner'), values: [1, 4, 5, 6, 7] }]]);
    expect(named(m, 'RTC Alarm Hour').visibility.suppressIf).toEqual([[{ op: 'eqIdVal', questionId: id('Power On By RTC Alarm'), value: 0 }]]);
    expect(named(m, 'Pull-In of CHA PH1').visibility.suppressIf).toEqual([[{ op: 'eqIdVal', questionId: id('Ai Transaction Booster'), value: 0 }]]);
  });
});

describe.skipIf(!has('asus-m5a78l-m-lx3-1401'))('M5A78L-M LX3 1401', () => {
  it('opens as well', () => {
    const m = open(read('asus-m5a78l-m-lx3-1401'));
    expect(m).toMatchObject({ level: 3, counts: { forms: 33, questions: 235 }, identity: { board: { value: 'M5A78L-M LX3' }, chipset: { value: '760G' } } });
    expect(options(m, 'Overclock Options')).toEqual(['Auto', 'Overclock  2%', 'Overclock  5%', 'Overclock  8%', 'Overclock  10%']);
  });
});

describe.skipIf(!has('asus-m5a78l-m-lx3-1401'))('damaged files', () => {
  it('end in a model or a FirmwareError, never in a crash or a loop', () => {
    const good = has('asus-m5a78l-m-lx3-1401') ? read('asus-m5a78l-m-lx3-1401') : new Uint8Array(0);
    let seed = 7;
    const next = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    let models = 0;
    for (let round = 0; round < 60; round++) {
      let bytes = good.slice();
      if (round % 6 === 0) bytes = bytes.subarray(0, next(bytes.length));
      else if (round % 6 === 1) { const at = next(bytes.length); bytes.fill(0xff, at, at + 0x4000); }
      else for (let i = 0; i < 1 + next(200); i++) bytes[next(bytes.length)] = next(256);
      const start = performance.now();
      try { open(bytes); models++; } catch (e) { expect(e).toBeInstanceOf(FirmwareError); }
      expect(performance.now() - start).toBeLessThan(5000);
    }
    expect(models).toBeGreaterThan(5);
  }, 60_000);
});
