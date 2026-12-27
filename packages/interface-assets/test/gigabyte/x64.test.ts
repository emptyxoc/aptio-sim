import { describe, expect, it } from 'vitest';
import { ByteReader } from '../../src/common/index.ts';
import { readPe } from '../../src/gigabyte/pe.ts';
import { decode, listFunctions, traceFunction } from '../../src/gigabyte/x64.ts';
import type { TraceOptions } from '../../src/gigabyte/x64.ts';
import { pe, u32 } from '../common/synthetic.ts';

const START = 0x200;
/** Traces hand-written code placed at the start of the code section. */
function trace(code: number[], options: Partial<TraceOptions> = {}, data: number[][] = [[0]]) {
  const file = pe(data, () => code);
  const r = new ByteReader(file);
  return traceFunction(r, readPe(r)!, { start: START, end: START + code.length }, { budget: { left: 10_000 }, ...options });
}
const len = (...b: number[]): number | undefined => decode(new ByteReader(Uint8Array.from([...b, ...new Array<number>(16).fill(0x90)])), 0)?.len;

describe('instruction lengths', () => {
  it.each<[string, number[]]>([
    ['mov eax, imm32', [0xb8, 1, 2, 3, 4]],
    ['mov rax, imm64', [0x48, 0xb8, 1, 2, 3, 4, 5, 6, 7, 8]],
    ['mov word [rsp+disp8], imm16', [0x66, 0xc7, 0x44, 0x24, 0x20, 1, 2]],
    ['mov dword [rip+disp32], imm32', [0xc7, 0x05, 1, 2, 3, 4, 5, 6, 7, 8]],
    ['test byte [rcx], imm8', [0xf6, 0x01, 8]],
    ['not eax', [0xf7, 0xd0]],
    ['call [rax+disp32]', [0xff, 0x90, 0xd8, 1, 0, 0]],
    ['jne near', [0x0f, 0x85, 1, 2, 3, 4]],
    ['movups [rsp+8], xmm0', [0x0f, 0x11, 0x44, 0x24, 8]],
  ])('%s', (_, b) => expect(len(...b)).toBe(b.length));

  it('returns null when the instruction does not fit', () => {
    expect(decode(new ByteReader(Uint8Array.from([0x48, 0x8b])), 0)).toBeNull();
    expect(decode(new ByteReader(Uint8Array.from([0x66, 0x66, 0x66])), 0)).toBeNull();
    expect(decode(new ByteReader(Uint8Array.from(new Array<number>(20).fill(0x66))), 0)).toBeNull();
  });
});

describe('constant tracking', () => {
  it('reports register and stack arguments of a call', () => {
    const t = trace([
      0x48, 0x83, 0xec, 0x38, // sub rsp, 38h
      0xc7, 0x44, 0x24, 0x20, ...u32(700), // fifth argument
      0x41, 0xb8, ...u32(45), // mov r8d, 45
      0x33, 0xd2, // xor edx, edx
      0xe8, ...u32(0x40), 0xc3,
    ]);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]!.args).toEqual([{ k: 'arg', n: 0 }, 0, 45, { k: 'arg', n: 3 }]);
    expect(t.calls[0]!.stack(0)).toBe(700);
    expect(t.calls[0]!.stack(1)).toBeNull();
  });

  it('forgets volatile registers after a call', () => {
    const t = trace([0xba, ...u32(5), 0xe8, ...u32(0x40), 0xe8, ...u32(0x40), 0xc3]);
    expect(t.calls[0]!.args[1]).toBe(5);
    expect(t.calls[1]!.args[1]).toBeNull();
  });

  it('reads both sides of a branch, each with its own values', () => {
    // mov edx,1; test ecx,ecx; je +5; mov edx,2; call
    const t = trace([0xba, ...u32(1), 0x85, 0xc9, 0x74, 11, 0xba, ...u32(2), 0xe8, ...u32(0x40), 0xc3, 0xe8, ...u32(0x40), 0xc3]);
    expect(t.calls.map((c) => c.args[1]).sort()).toEqual([1, 2]);
  });

  it('follows one side only when the compared argument is given', () => {
    // cmp edx,95; jne +6; call; ret; call; ret
    const code = [0x83, 0xfa, 95, 0x75, 6, 0xe8, ...u32(0x40), 0xc3, 0xe8, ...u32(0x60), 0xc3];
    const at = (n: number) => trace(code, { args: [null, n, 0, 0] }).calls.map((c) => c.at - START);
    expect(at(95)).toEqual([5]);
    expect(at(37)).toEqual([11]);
  });

  it('keeps the condition that uses a compare', () => {
    // cmp dword [rcx+40h],1Fh; setae [rip+..]
    const t = trace([0x83, 0x79, 0x40, 0x1f, 0x0f, 0x93, 0x05, ...u32(0), 0xc3]);
    expect(t.compares).toMatchObject([{ to: 0x1f, cond: 3, of: { k: 'member', disp: 0x40 } }]);
  });

  it('ends on an endless loop and respects the budget', () => {
    expect(trace([0xeb, 0xfe]).calls).toEqual([]);
    const budget = { left: 3 };
    trace(new Array<number>(100).fill(0x90), { budget });
    expect(budget.left).toBeLessThan(0);
  });

  it('finds functions behind padding and at call targets', () => {
    const code = [0xe8, ...u32(11), 0xc3, ...new Array<number>(10).fill(0xcc), 0x33, 0xc0, 0xc3, 0xcc, 0x33, 0xc9, 0xc3];
    const file = pe([[0]], () => code);
    // The entry point of the test file is 0; the reader needs one inside the code section.
    new DataView(file.buffer).setUint32(0x40 + 24 + 16, START, true);
    const r = new ByteReader(file);
    expect(listFunctions(r, readPe(r)!).map((f) => f.start - START)).toEqual([16, 20]);
  });
});
