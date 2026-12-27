import { hasFixture, loadFixture } from '@aptio/test-corpus';
import { describe, expect, it } from 'vitest';
import { applyAmiData, readRowMap } from '../../src/ami/index.ts';
import { parseFormSets, primaryLanguage } from '../../src/forms/index.ts';

const w = (v: number): number[] => [v & 0xff, (v >> 8) & 0xff];
const dw = (v: number): number[] => [...w(v & 0xffff), ...w(v >>> 16)];
const code = (...parts: number[][]): Uint8Array => Uint8Array.from([...parts.flat(), ...new Array<number>(16).fill(0xcc)]);
const storeForm = (v: number): number[] => [0x66, 0xc7, 0x01, ...w(v)];
const storePrompt = (v: number): number[] => [0x66, 0xc7, 0x02, ...w(v)];
const RET = [0xc3];
/** movzx r8d,[rcx]; sub r8d,2690h; je A; cmp r8d,1; jne end; B: form 7001h, prompts 6 and 7; A: form 7021h, prompt 1 */
const B = [...storeForm(0x7001), 0x0f, 0xb7, 0x0a, 0x83, 0xe9, 6, 0x74, 11, 0x83, 0xf9, 1, 0x75, 5,...storePrompt(0x1c), ...RET, ...storePrompt(0x6e), ...RET];
const A = [...storeForm(0x7021), 0x66, 0x83, 0x3a, 1, 0x75, 5, ...storePrompt(0x1d5), ...RET];
const TWO_FORMS = code([0x44, 0x0f, 0xb7, 0x01], [0x41, 0x81, 0xe8, ...dw(0x2690)], [0x74, 6 + B.length], [0x41, 0x83, 0xf8, 1], [0x75, B.length + A.length - 1], B, A);

describe('row maps of Gigabyte drivers', () => {
  it('reads the comparisons as a table', () => {
    const map = readRowMap(TWO_FORMS, 0)!;
    expect(map.sort((a, b) => a.fromForm - b.fromForm || a.fromPrompt - b.fromPrompt)).toEqual([
      { fromForm: 0x2690, fromPrompt: 1, form: 0x7021, prompt: 0x1d5 },
      { fromForm: 0x2691, fromPrompt: 6, form: 0x7001, prompt: 0x6e },
      { fromForm: 0x2691, fromPrompt: 7, form: 0x7001, prompt: 0x1c },
    ]);
  });

  it('refuses other code and endless jumps', () => {
    expect(readRowMap(code([0x44, 0x0f, 0xb7, 0x01], [0xff, 0xd0], RET), 0)).toBeNull();
    expect(readRowMap(code([0xeb, 0xfe]), 0)).toBeNull();
    expect(readRowMap(TWO_FORMS, TWO_FORMS.length + 5)).toBeNull();
    expect(readRowMap(new Uint8Array(0), 0)).toBeNull();
  });

  it('survives truncation and every single damaged byte', () => {
    for (let n = 0; n < TWO_FORMS.length; n++) expect(() => readRowMap(TWO_FORMS.slice(0, n), 0)).not.toThrow();
    for (let at = 0; at < TWO_FORMS.length; at++) for (let v = 0; v < 256; v++) {
      const x = TWO_FORMS.slice();
      x[at] = v;
      expect(() => readRowMap(x, 0)).not.toThrow();
    }
  });
});

describe.skipIf(!hasFixture('gb-x870-tachyon-f10'))('X870 AORUS TACHYON ICE F10', () => {
  it('finds all rows that drivers choose, per processor family', () => {
    const modules = loadFixture('gb-x870-tachyon-f10');
    const parsed = parseFormSets({ modules });
    const r = applyAmiData({ modules }, parsed);
    const pages = r.details.vendorPages!;
    expect(pages.mapped).toHaveLength(24);
    expect(pages.unresolved).toEqual([]);
    expect(r.warnings.map((x) => x.code)).not.toContain('vendor-rows-at-run-time');
    const rows = (formId: number, variant: string | null): string[] => (pages.forms.find((f) => f.formId === formId)!.borrowed ?? []).flatMap((b) => {
      const fs = r.formSets.find((f) => f.id === b.formSetId)!;
      if (fs.variantId && fs.variantId !== variant) return [];
      const table = parsed.stringTables.find((t) => t.id === fs.stringTableId)!;
      return [table.languages[primaryLanguage(table)!]![fs.forms.flatMap((f) => f.items).find((i) => i.key === b.key)!.promptId]!.trim()];
    });
    expect(rows(0x2610, 'cpu-rpl')).toEqual(['Manual iGPU Overclocking', 'ECO Mode', 'X3D Turbo Mode']);
    expect(rows(0x2610, 'cpu-stxkrk')).toEqual(['Manual iGPU Overclocking']);
    expect(rows(0x261b, 'cpu-rpl')).toEqual(['Power Down Enable', 'Gear Down Mode', 'Bank Refresh Mode', 'Memory Context Restore']);
    expect(rows(0x261e, 'cpu-phx')).toEqual(['Hybrid Graphics Features', 'Above 4G Decoding', 'Re-Size BAR Support', 'SR-IOV Support', 'Discrete USB4 Features']);
    const above4g = pages.forms.find((f) => f.formId === 0x261e)!.borrowed![3]!;
    expect(above4g.origin).toMatchObject({ tag: 'inferred', rule: 'form-set-with-all-rows-of-the-driver' });
  });
});
