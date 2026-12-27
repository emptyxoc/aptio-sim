import { hasFixture, loadFixture } from '@aptio/test-corpus';
import { describe, expect, it } from 'vitest';
import { parseFormSets } from '../../src/forms/index.ts';
import type { Bytes } from './builder.ts';
import { TRUE, dflt, dw, form, formPackage, formSet, moduleOf, noise, op, option, packageList, pkg, qh, strings, suppressIf, varStore, w, OTHER_GUID } from './builder.ts';

const timed = (data: Uint8Array): { ms: number; r: ReturnType<typeof parseFormSets> } => {
  const t = performance.now();
  const r = parseFormSets({ modules: [moduleOf(data)] });
  return { ms: performance.now() - t, r };
};
const small = Uint8Array.from(packageList(OTHER_GUID, [
  formPackage(formSet([varStore(1, 16, 'Setup'), form(1, 1, [
    op(0x0a, [], [TRUE, op(0x05, [...qh(2, 3, 1), 0x10, 0, 1, 0], [option(3, 0x30, 0, [0]), option(4, 0, 0, [1])])]),
    op(0x07, [...qh(2, 3, 2), 0x12, ...dw(0), ...dw(9), ...dw(1)], [op(0x5b, [0, 0, 2, ...dw(3)])]),
  ])])),
  strings('en-US', ['Title', 'Prompt', 'Help', 'Other']),
]));

describe('damaged input', () => {
  it('survives a cut at every position', () => {
    for (let n = 0; n <= small.length; n++) {
      const { r } = timed(small.slice(0, n));
      if (n === small.length) expect(r.formSets).toHaveLength(1);
    }
  });

  it('survives every single-bit error', () => {
    let changed = 0;
    for (let i = 0; i < small.length * 8; i++) {
      const d = small.slice();
      d[i >> 3]! ^= 1 << (i & 7);
      const { r } = timed(d);
      if (r.warnings.length || r.formSets.length !== 1) changed++;
    }
    expect(changed).toBeGreaterThan(50);
  });

  it.skipIf(!hasFixture('GB-Z890-TACHYON-F2'))('handles random errors and cuts in a real setup module', () => {
    const setup = loadFixture('GB-Z890-TACHYON-F2').find((m) => m.guid.startsWith('899407D7'))!.sections[0]!.data;
    const seeds = noise(400, 7);
    let warned = 0;
    for (let round = 0; round < 24; round++) {
      let d = setup.slice();
      const at = (k: number): number => ((seeds[k]! << 16) | (seeds[k + 1]! << 8) | seeds[k + 2]!) % d.length;
      if (round % 3 === 0) d = d.slice(0, at(round * 9));
      else for (let k = 0; k < round; k++) d[at(k * 3 + round)]! ^= 1 << (k & 7);
      const { ms, r } = timed(d);
      if (r.warnings.length) warned++;
      expect(ms).toBeLessThan(5000);
      expect(() => JSON.stringify(r).length).not.toThrow();
    }
    expect(warned).toBeGreaterThan(5);
  });
});

/** A form package with one form that holds `unit` many times, inside the scopes that `open` starts. */
function repeated(open: Bytes, scopes: number, unit: Bytes, count: number, tail: Bytes = []): Uint8Array {
  const start = [0, 0, 0, 2, ...formSet([form(1, 1, [])]).slice(0, -4), ...open];
  const ends = Array.from({ length: scopes + 2 }, () => [0x29, 2]).flat();
  const length = start.length + unit.length * count + ends.length;
  expect(length).toBeLessThan(0x1000000);
  const d = new Uint8Array(length + tail.length);
  d.set(start);
  d.set([length & 0xff, (length >> 8) & 0xff, (length >> 16) & 0xff]);
  for (let i = 0; i < count; i++) d.set(unit, start.length + i * unit.length);
  d.set(ends, length - ends.length);
  d.set(tail, length);
  return d;
}

describe('hostile input ends in bounded time', () => {
  it('a question with very many text defaults without a text', () => {
    const question = op(0x1c, [...qh(1, 1, 1), 1, 9, 0], []).slice(0, -2);
    const { ms, r } = timed(repeated(question, 1, [...dflt(0, 7, w(999)), ...dflt(0x1000, 7, w(999))], 300_000, strings('en-US', ['a'])));
    expect(r.formSets[0]!.forms[0]!.items[0]).toMatchObject({ kind: 'string', defaults: { source: 'none', candidates: [] } });
    expect(r.extras.otherDefaults).toEqual([]);
    expect(ms).toBeLessThan(5000);
  });

  it('very many items, each with its own condition under 120 others', () => {
    const open = Array.from({ length: 120 }, () => [0x0a, 0x82, ...TRUE]).flat();
    const { ms, r } = timed(repeated(open, 120, suppressIf(TRUE, [op(0x03, [...w(1), ...w(1), ...w(1)])]), 1_000_000));
    expect(r.warnings.map((x) => x.code)).toContain('condition-limit');
    expect(ms).toBeLessThan(5000);
  });

  it('very many items under the same 120 conditions share them', () => {
    const open = Array.from({ length: 120 }, () => [0x0a, 0x82, ...TRUE]).flat();
    const { ms, r } = timed(repeated(open, 120, op(0x03, [...w(1), ...w(1), ...w(1)]), 1_000_000));
    const items = r.formSets[0]!.forms[0]!.items;
    expect(items).toHaveLength(1_000_000);
    expect(items[0]!.visibility.suppressIf).toHaveLength(120);
    expect(items[1]!.visibility.suppressIf).toBe(items[0]!.visibility.suppressIf);
    expect(ms).toBeLessThan(8000);
  });

  it('deeply nested scopes', () => {
    const head = formPackage(formSet([form(1, 1, [])]));
    const body = head.slice(4, -4);
    const depth = 1_000_000;
    const nested = new Uint8Array(4 + body.length + depth * 4 + depth * 2 + 4);
    nested.set(pkg(2, new Array<number>(8).fill(0)).slice(0, 4));
    const len = nested.length;
    nested.set([len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff, 2]);
    nested.set(body, 4);
    let o = 4 + body.length;
    for (let i = 0; i < depth; i++) { nested.set([0x0a, 0x82, 0x46, 0x02], o); o += 4; }
    for (; o < len; o += 2) nested.set([0x29, 0x02], o);
    const { ms, r } = timed(nested);
    expect(r.warnings.some((x) => x.code === 'scope-limit')).toBe(true);
    expect(ms).toBeLessThan(5000);
  });

  it('many overlapping package heads', () => {
    // Each 64-byte opcode hides a package head whose chain goes on with the following opcodes, up to the end of the data.
    const d = new Uint8Array(8_000_000);
    const head = formSet([]).slice(0, 0x17);
    for (let i = 0; i + 0x40 <= d.length; i += 0x40) {
      const len = Math.min(d.length - (i + 0x25), 0xffffff);
      d.set([0x5f, 0x40], i);
      d.set([len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff, 2, ...head], i + 0x25);
    }
    const { ms, r } = timed(d);
    expect(r.warnings.some((x) => x.code === 'form-opcode-limit')).toBe(true);
    expect(ms).toBeLessThan(5000);
  });

  it('huge string counts, skips and duplicates', () => {
    const body: Bytes = [];
    for (let i = 0; i < 200_000; i++) body.push(0x20, 1, 0);
    const big = Uint8Array.from([...strings('en-US', ['x']).slice(0, -1)]);
    const d = new Uint8Array(big.length + body.length + 1);
    d.set(big);
    d.set(body, big.length);
    d.set([d.length & 0xff, (d.length >> 8) & 0xff, (d.length >> 16) & 0xff], 0);
    const { ms, r } = timed(d);
    expect(ms).toBeLessThan(3000);
    expect(Object.keys(r.stringTables[0]!.languages['en-US']!).length).toBe(0xffff);
    expect(r.warnings.map((x) => x.code)).toEqual(['string-package-damaged']);
  });

  it('thousands of tables and form sets in one module', () => {
    const f = formPackage(formSet([form(1, 1, [])]));
    const s = strings('en-US', ['a', 'b']);
    const gap = [0xcc];
    const unit = [...f, ...gap, ...s, ...gap];
    const d = new Uint8Array(unit.length * 12_000);
    for (let i = 0; i < 12_000; i++) d.set(unit, i * unit.length);
    const { ms, r } = timed(d);
    expect(r.warnings.some((x) => x.code === 'hii-package-limit')).toBe(true);
    expect(ms).toBeLessThan(20_000);
  });
});
