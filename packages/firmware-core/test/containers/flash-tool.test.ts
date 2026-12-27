import { describe, expect, it } from 'vitest';
import { detect } from '../../src/containers/detect.ts';
import { openFlashTool } from '../../src/containers/flash-tool.ts';
import { join, put16, put32, putText, random, volume } from './builder.ts';

const PROGRAM = 0x600;

/** Smallest Windows program with one section. */
function program(): Uint8Array {
  const b = new Uint8Array(PROGRAM);
  putText(b, 0, 'MZ');
  put32(b, 0x3c, 0x80);
  put32(b, 0x80, 0x4550);
  put16(b, 0x86, 1);
  put16(b, 0x94, 0xe0);
  const section = 0x80 + 24 + 0xe0;
  put32(b, section + 16, 0x200);
  put32(b, section + 20, 0x400);
  return b;
}

/** A chip of 2 MB: one volume at its end, with the first instruction of the processor. */
function chip(size = 0x200000): Uint8Array {
  const b = new Uint8Array(size).fill(0xff);
  b.set(volume(0x20000), size - 0x20000);
  b.set([0x90, 0x90, 0xe9, 0, 0], size - 16);
  return b;
}

describe('flash tools of MSI', () => {
  it('finds the image after the program', () => {
    const tool = openFlashTool(join(program(), new Uint8Array(100), chip()));
    expect([tool?.offset, tool?.image.length, tool?.images]).toEqual([PROGRAM + 100, 0x200000, 1]);
  });

  it('takes the first of two images and says so', () => {
    const file = join(program(), chip(), chip());
    const tool = openFlashTool(file);
    expect([tool?.offset, tool?.image.length, tool?.images]).toEqual([PROGRAM, 0x200000, 2]);
    const r = detect('E7640VK5.exe', file);
    expect(r.status).toBe('ok');
    if (r.status === 'ok') expect(r.warnings.map((x) => x.code)).toContain('several-images');
  });

  it('leaves other programs alone', () => {
    expect(openFlashTool(program())).toBeNull();
    expect(openFlashTool(chip())).toBeNull();
    expect(detect('tool.exe', program()).status).not.toBe('ok');
  });

  it('survives damaged headers', () => {
    const file = join(program(), chip());
    const next = random(5);
    for (let round = 0; round < 200; round++) {
      const d = file.slice(0, round % 5 === 0 ? Math.floor(next() * file.length) : file.length);
      for (let k = 0; k < 4; k++) d[Math.floor(next() * 0x200)] = Math.floor(next() * 256);
      const tool = openFlashTool(d);
      if (tool) expect(tool.offset + tool.image.length).toBeLessThanOrEqual(d.length);
    }
  });
});
