// Needs no firmware: volumes made in synthetic.ts.
import { beforeAll, describe, expect, it } from 'vitest';
import { FirmwareError } from '@aptio/contracts';
import type { Limits } from '@aptio/contracts';
import { createUnpackEngine, toFirmwareModules } from '../src/index.ts';
import type { WasmUnpackEngine } from '../src/index.ts';
import { GZIP_SECTION, file, gzipSection, section, sections, ui, volume } from './synthetic.ts';

const A = '11111111-2222-3333-4444-555555555555';
const B = 'AABBCCDD-EEFF-0011-2233-445566778899';
const OUTER = '01234567-89AB-CDEF-0123-456789ABCDEF';
const MB = 1024 * 1024;
const bytes = (...b: number[]): Uint8Array => Uint8Array.from(b);

let engine: WasmUnpackEngine;
beforeAll(async () => { engine = await createUnpackEngine(); });

function codeOf(image: Uint8Array, limits?: Partial<Limits>): string {
  try {
    engine.unpack(image, limits).dispose();
    return 'ok';
  } catch (error) {
    expect(error).toBeInstanceOf(FirmwareError);
    return (error as FirmwareError).code;
  }
}

describe('modules of a made volume', () => {
  const inner = volume([
    file(A, 0x07, sections(section(0x13, bytes(8)), section(0x10, bytes(1, 2, 3)), ui('Setup'))),
    file(B, 0x02, sections(section(0x18, bytes(...new Array<number>(16).fill(7), 9, 9)))),
  ]);
  const image = volume([
    file(A, 0x01, bytes(0xde, 0xad)),
    file(OUTER, 0x0b, sections(gzipSection(sections(section(0x17, inner))))),
  ]);

  it('resolves wrappers, nested volumes and repeated GUIDs', () => {
    const result = engine.unpack(image);
    const modules = toFirmwareModules(result);
    expect(modules.map((m) => [m.id, m.fileType, m.volumeIndex, m.name])).toEqual([
      [`${A}#0`, 'raw', 0, undefined],
      [`${OUTER}#0`, 'volume', 0, undefined],
      [`${A}#1`, 'driver', 1, 'Setup'],
      [`${B}#0`, 'freeform', 1, undefined],
    ]);
    expect(modules[0]!.imageOffset).toBe(0x48);
    expect(modules[2]!.imageOffset).toBeNull();
    expect(modules[0]!.sections).toEqual([{ kind: 'raw', data: bytes(0xde, 0xad) }]);
    expect(modules[1]!.sections).toEqual([{ kind: 'volume', data: new Uint8Array(0) }]);
    expect(modules[2]!.sections.map((s) => s.kind)).toEqual(['depex', 'pe32', 'ui']);
    expect(modules[2]!.sections[1]!.data).toEqual(bytes(1, 2, 3));
    expect(modules[3]!.sections).toEqual([{ kind: 'freeform', guid: '07070707-0707-0707-0707-070707070707', data: bytes(9, 9) }]);

    const wrapper = result.nodes.find((n) => n.guid === GZIP_SECTION)!;
    expect(result.unpacked(wrapper.id)).toEqual(sections(section(0x17, inner)));
    expect(result.nodes.every((n, i) => n.id === i && (n.parentId ?? -1) < i)).toBe(true);
    result.dispose();
    expect(() => result.body(0)).toThrow(/disposed/);
    // Copies survive the engine's memory
    expect(modules[2]!.sections[1]!.data).toEqual(bytes(1, 2, 3));
  });

  it('gives the same answer again: nothing is left over between images', () => {
    const first = engine.unpack(image);
    const second = engine.unpack(image);
    expect(second.nodes).toEqual(first.nodes);
    expect(second.report).toBe(first.report);
    // One header line, one line per node, and the final line break
    expect(first.report.split('\n').length).toBe(first.nodes.length + 2);
  });
});

describe('limits', () => {
  const small = volume([file(A, 0x01, bytes(1))]);

  it('refuses empty and oversized input before copying it', () => {
    expect(codeOf(new Uint8Array(0))).toBe('empty');
    expect(codeOf(small, { maxInputBytes: small.length - 1 })).toBe('too-large');
    expect(codeOf(small, { maxInputBytes: small.length })).toBe('ok');
  });

  it('stops at the time limit', () => {
    expect(codeOf(small, { maxMillis: -1 })).toBe('timeout');
  });

  it('stops a decompression bomb by ratio and by total', () => {
    const zeros = gzipSection(new Uint8Array(60 * MB));
    const bomb = volume([file(A, 0x02, sections(zeros, zeros, zeros))]);
    expect(bomb.length).toBeLessThan(300 * 1024);
    expect(codeOf(bomb)).toBe('output-limit');
    expect(codeOf(bomb, { maxRatio: 1e9, maxTotalOutputBytes: 100 * MB })).toBe('output-limit');
  });

  it('stops at the memory limit', () => {
    const zeros = gzipSection(new Uint8Array(60 * MB));
    expect(codeOf(volume([file(A, 0x02, sections(zeros))]), { maxRatio: 1e9, maxWasmBytes: 64 * MB })).toBe('memory-limit');
  });

  it('stops at the depth limit', () => {
    const wrap = (v: Uint8Array): Uint8Array => volume([file(A, 0x0b, sections(gzipSection(sections(section(0x17, v)))))]);
    let nested = small;
    for (let i = 0; i < 4; i++) nested = wrap(nested);
    expect(codeOf(nested)).toBe('ok');
    expect(codeOf(nested, { maxDepth: 10 })).toBe('too-deep');
    for (let i = 0; i < 30; i++) nested = wrap(nested);
    expect(codeOf(nested)).toBe('too-deep');
  });

  it('survives data that is no firmware', () => {
    expect(codeOf(new Uint8Array(1))).toBe('ok');
    const noise = new Uint8Array(MB);
    let x = 1;
    for (let i = 0; i < noise.length; i++) {
      x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
      noise[i] = x >> 16;
    }
    expect(toFirmwareModules(engine.unpack(noise))).toEqual([]);
  });

  it('works on after every failure', () => {
    expect(codeOf(small)).toBe('ok');
  });
});
