import { describe, expect, it } from 'vitest';
import type { FirmwareModule } from '@aptio/contracts';
import { readTimingLimits } from '../../src/gigabyte/timing-limits.ts';

const ROWS = 24;
const u32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];

/** A 32-bit MZ file with the given content from 200h on. */
function file(content: number[]): Uint8Array {
  const d = new Uint8Array(0x200 + content.length + 64);
  d.set([0x4d, 0x5a]);
  d.set(u32(0x40), 0x3c);
  d.set([0x50, 0x45, 0, 0, 0x4c, 1], 0x40);
  d.set(content, 0x200);
  return d;
}

const table = (channel: number): number[] => [
  ...Array.from({ length: ROWS }, (_, i) => [...u32(i * 0x20 + channel * 0x10), ...u32(0x100 + 2 * i + channel * 0x80), 2, 0, i + 1, 0]).flat(),
  ...u32(0xffff_fffa),
];

/** The code form of the Z390 memory module: flags in esi, 1 in edx, the lowest value from the stack, the highest in ebx. */
function code(max: (row: number) => number, eax = 0): number[] {
  const out = [0xc3, 0x55, 0xbe, ...u32(0x204001), 0x6a, 0x01, 0x5a];
  for (let i = 0; i < ROWS; i++) {
    const at = (o: number): number[] => u32(i * 0x20 + o - eax);
    out.push(0xbb, ...u32(max(i)), 0x66, 0x89, 0x98, ...at(2), 0x6a, 0x05, 0x5b, 0x66, 0x89, 0x98, ...at(0));
    out.push(0x66, 0x89, 0x90, ...at(4), 0x66, 0x89, 0x90, ...at(6), 0x89, 0xb0, ...at(-4));
  }
  return [...out, 0x5d, 0xc3];
}

const module = (guid: string, data: Uint8Array): FirmwareModule => ({ guid, sections: [{ kind: 'pe32', data }] }) as unknown as FirmwareModule;
const tables = module('TABLES', file([...table(0), ...table(1)]));
const read = (...m: FirmwareModule[]): Map<string, string | undefined> => new Map(readTimingLimits([tables, ...m]).map((r) => [`${r.widget} ${String(r.property)}`, r.text]));

describe('limits of memory timings', () => {
  it('reads both channels from the code of the memory module', () => {
    const got = read(module('MEMORY', file(code((i) => 20 + i))));
    expect(got.get('256:2 limits')).toBe('5,20,1,1');
    expect(got.get('258:2 limits')).toBe('5,21,1,1');
    expect(got.get('384:2 limits')).toBe('5,20,1,1');
    expect(got.size).toBe(2 * ROWS);
  });

  it('accepts a register that points into the record', () => {
    expect(read(module('MEMORY', file(code((i) => 20 + i, -6)))).get('258:2 limits')).toBe('5,21,1,1');
  });

  it('reads copies of the same module once and gives up when modules differ without a reason', () => {
    const a = module('A', file(code((i) => 20 + i)));
    expect(read(a, module('B', file(code((i) => 20 + i)))).size).toBe(2 * ROWS);
    expect(read(a, module('B', file(code((i) => 40 + i)))).size).toBe(0);
  });

  it('survives damaged code', () => {
    const d = file(code((i) => 20 + i));
    for (let i = 0x200; i < d.length; i += 7) d[i] = (i * 31) & 255;
    expect(() => read(module('MEMORY', d))).not.toThrow();
    expect(() => read(module('MEMORY', file(code((i) => 20 + i)).subarray(0, 0x2f1)))).not.toThrow();
    expect(() => read(module('MEMORY', new Uint8Array(3)))).not.toThrow();
  });
});
