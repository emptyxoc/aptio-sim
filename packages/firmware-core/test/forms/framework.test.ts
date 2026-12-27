import { describe, expect, it } from 'vitest';
import { parseFormSets } from '../../src/forms/index.ts';
import type { Bytes } from './builder.ts';
import { VAR_GUID, dw, guid, moduleOf, ucs2, w } from './builder.ts';

/** Packages of the EFI Framework: a length of 32 bits, a type of 16 bits, opcodes without scopes. */
const pack = (type: number, body: Bytes): Bytes => [...dw(body.length + 6), ...w(type), ...body];
const op = (code: number, body: Bytes = []): Bytes => [code, body.length + 2, ...body];

function texts(list: string[]): Bytes {
  const all = ['eng', ...list];
  const parts: Bytes = [];
  const at: number[] = [];
  const start = 22 + 4 * all.length;
  for (const s of all) { at.push(start + parts.length); parts.push(...ucs2(s)); }
  return pack(2, [...dw(at[0]!), ...dw(at[1]!), ...dw(all.length), ...dw(0), ...at.flatMap(dw), ...parts]);
}

const set = op(0x0e, [...guid(VAR_GUID), ...w(2), ...w(3), ...w(0), ...new Array<number>(6).fill(0), ...w(5), ...w(0), ...w(16)]);
const choice = (at: number): Bytes[] => [
  op(0x05, [...w(at), 1, ...w(3), ...w(4)]),
  op(0x09, [...w(5), ...w(0), 0x04, ...w(0)]), op(0x09, [...w(6), ...w(1), 0x07, ...w(0)]), op(0x10),
];
const forms = (body: Bytes[]): Bytes => pack(3, [...set, ...op(0x01, [...w(1), ...w(2)]), ...body.flat(), ...op(0x0b), ...op(0x0d)]);
const image = (body: Bytes[]): Uint8Array => Uint8Array.from([...forms(body), ...texts(['English', 'Title', 'Prompt', 'Help', 'Off', 'On'])]);
const read = (d: Uint8Array): ReturnType<typeof parseFormSets> => parseFormSets({ modules: [moduleOf(d)] });

const page = image([
  ...choice(4),
  op(0x0a), op(0x12, [...w(4), 1, ...w(0)]), op(0x19), op(0x12, [...w(4), 1, ...w(1)]),
  op(0x06, [...w(5), 1, ...w(3), ...w(4), 0x01, ...w(0)]), op(0x18),
  op(0x07, [...w(6), 2, ...w(3), ...w(4), 0, ...w(0), ...w(10), ...w(200), ...w(5), ...w(100)]),
]);

describe('forms of the EFI Framework', () => {
  it('reads texts, storage, options, limits and defaults', () => {
    const r = read(page);
    expect(r.formSets).toHaveLength(1);
    const f = r.formSets[0]!;
    expect([f.guid, f.classValue, f.forms.length]).toEqual([VAR_GUID, 5, 1]);
    const [one, check, number] = f.forms[0]!.items as any[];
    expect(one).toMatchObject({ kind: 'oneOf', promptId: 3, storage: { offset: 4, width: 1 }, defaults: { standard: 1 } });
    expect(one.options.map((o: any) => [o.value, o.textId])).toEqual([[0, 5], [1, 6]]);
    expect(check).toMatchObject({ kind: 'checkbox', defaults: { standard: true } });
    expect(number).toMatchObject({ kind: 'numeric', range: { min: 10, max: 200, step: 5 }, defaults: { standard: 100 } });
  });

  it('closes a suppress and a gray-out behind it with one end', () => {
    const [, check, number] = read(page).formSets[0]!.forms[0]!.items as any[];
    expect([check.visibility.suppressIf.length, check.visibility.grayOutIf.length]).toEqual([1, 1]);
    expect(check.visibility.suppressIf[0]).toEqual([{ op: 'eqIdVal', questionId: 1, value: 0 }]);
    expect([number.visibility.suppressIf, number.visibility.grayOutIf]).toEqual([[], []]);
  });

  it('survives a cut at every position and every single-bit error', () => {
    for (let n = 0; n < page.length; n++) read(page.slice(0, n));
    for (let i = 0; i < page.length * 8; i++) { const d = page.slice(); d[i >> 3]! ^= 1 << (i & 7); read(d); }
  });

  it('stops at endless conditions', () => {
    const many: Bytes[] = [];
    for (let i = 0; i < 3000; i++) many.push(op(0x0a), op(0x12, [...w(4), 1, ...w(0)]), ...choice(4));
    const t = performance.now();
    const r = read(image(many));
    expect(performance.now() - t).toBeLessThan(5000);
    expect(r.warnings.some((x) => x.code === 'condition-limit')).toBe(true);
  });
});
