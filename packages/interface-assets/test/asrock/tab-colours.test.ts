import { describe, expect, it } from 'vitest';
import { tabColours } from '../../src/asrock/index.ts';
import { ByteReader } from '../../src/common/index.ts';
import type { PeInfo } from '../../src/common/widget-tables/pe.ts';

const pe = (end: number): PeInfo => ({ imageBase: 0, sections: [{ start: 0, end, executable: true }] }) as unknown as PeInfo;

/** The menu bar: imul rax, rax, 34h; mov dword [rsp+48h], hover; ... test al, 2; je; mov ecx, chosen; mov ecx, other. */
function code(hover: number, chosen: number, other: number[]): Uint8Array {
  const d = new Uint8Array(0x900).fill(0x90);
  const c = (v: number): number[] => [v & 255, (v >> 8) & 255, v >> 16, 0];
  d.set([0x48, 0x6b, 0xc0, 0x34], 0x100);
  d.set([0xc7, 0x44, 0x24, 0x48, ...c(hover)], 0x120);
  d.set([0xa8, 2, 0x74, 7, 0xb9, ...c(chosen), 0xeb, 5, ...other], 0x300);
  return d;
}
const read = (d: Uint8Array): Record<string, number> => Object.fromEntries(Object.entries(tabColours(new ByteReader(d), pe(d.length))).map(([k, v]) => [k, v.value]));

describe('tab colours of ASRock', () => {
  it('reads the colours under the pointer, of the chosen tab and of the others', () => {
    expect(read(code(0xff0000, 0xffb6b6, [0xb9, 0xff, 0xff, 0xff, 0]))).toEqual({ tabHover: 0xffff0000, tabActive: 0xffffb6b6, tabText: 0xffffffff });
  });
  it('takes a colour that starts with zero, and black text on a light design', () => {
    expect(read(code(0x00eaff, 0x303030, [0x33, 0xc9, 0xe8]))).toEqual({ tabHover: 0xff00eaff, tabActive: 0xff303030, tabText: 0xff000000 });
  });
  it('finds nothing in other code, and survives a cut file', () => {
    expect(read(new Uint8Array(0x900))).toEqual({});
    const d = code(0xff0000, 0xffb6b6, []);
    for (let n = 0; n < d.length; n += 7) expect(() => tabColours(new ByteReader(d.slice(0, n)), pe(n))).not.toThrow();
  });
});
