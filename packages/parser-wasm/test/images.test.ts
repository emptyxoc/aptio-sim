// Real images of this machine against an independent Python unpacker. Skipped where they are absent.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { FirmwareError } from '@aptio/contracts';
import type { FirmwareModule, FirmwareNode } from '@aptio/contracts';
import { LOCAL_IMAGES, hasFixture, hasImage, loadFixture } from '@aptio/test-corpus';
import { createUnpackEngine, toFirmwareModules } from '../src/index.ts';
import type { EngineUnpackResult, WasmUnpackEngine } from '../src/index.ts';

const IDS = ['asus-m7-impact-3503', 'asus-m12-apex-3401', 'gb-z890-tachyon-f2', 'gb-x870-tachyon-f10'];
/** AMD's zlib section, which the Python tool does not unpack. On AM5 it holds the PEI volume. */
const AMD_ZLIB_SECTION = 'CE3233F5-2CD6-4D87-9152-4A238BB6D1C4';

let engine: WasmUnpackEngine;
beforeAll(async () => { engine = await createUnpackEngine(); });

function read(id: string): Uint8Array {
  return new Uint8Array(readFileSync(LOCAL_IMAGES.find((i) => i.id === id)!.path));
}

function hasAncestor(result: EngineUnpackResult, node: FirmwareNode, guid: string): boolean {
  for (let id = node.parentId; id !== null; id = result.nodes[id]!.parentId) if (result.nodes[id]!.guid === guid) return true;
  return false;
}

for (const id of IDS) {
  const fixtureId = LOCAL_IMAGES.find((i) => i.id === id)?.fixture;
  describe.skipIf(!hasImage(id) || !fixtureId || !hasFixture(fixtureId))(id, () => {
    let result: EngineUnpackResult;
    let fixture: FirmwareModule[];
    const mine = new Map<string, FirmwareModule[]>();
    beforeAll(() => {
      result = engine.unpack(read(id));
      fixture = loadFixture(fixtureId!);
      for (const m of toFirmwareModules(result)) mine.set(m.guid, [...(mine.get(m.guid) ?? []), m]);
    });

    it('has the same GUIDs, apart from pad files and what only this engine unpacks', () => {
      expect(fixture.length).toBeGreaterThan(300);
      const missing = fixture.filter((f) => !mine.has(f.guid));
      expect(missing.filter((f) => f.fileType !== 'pad')).toEqual([]);
      const known = new Set(fixture.map((f) => f.guid));
      const extra = result.nodes.filter((n) => n.type === 'file' && n.subtype !== 'Pad' && !known.has(n.guid!));
      expect(extra.filter((n) => !hasAncestor(result, n, AMD_ZLIB_SECTION))).toEqual([]);
      if (id !== 'gb-x870-tachyon-f10') expect(extra).toEqual([]);
      else expect(extra.length).toBeGreaterThan(100);
    });

    it('has the same section bytes, types and names', () => {
      const wrong: string[] = [];
      let compared = 0;
      for (const f of fixture) {
        const copies = mine.get(f.guid);
        if (!copies) continue;
        if (!copies.some((m) => m.fileType === f.fileType.replace('fv_image', 'volume'))) wrong.push(`${f.id}: type ${f.fileType}, not ${copies[0]!.fileType}`);
        if (f.name && !copies.some((m) => m.name === f.name)) wrong.push(`${f.id}: name ${f.name}, not ${copies[0]!.name}`);
        for (const s of f.sections) {
          if (s.kind === 'other') continue;
          // The fixture folder of the M12 Apex also holds a saved disassembly (*.dis.pkl), taken for a section
          if (s.data.length > 2 && s.data[0] === 0x80 && s.data[1]! <= 5 && s.data.at(-1) === 0x2e) continue;
          compared++;
          const bytes = Buffer.from(s.data.buffer, s.data.byteOffset, s.data.length);
          if (!copies.some((m) => m.sections.some((x) => x.data.length === bytes.length && bytes.equals(x.data)))) {
            wrong.push(`${f.id}: ${s.kind} of ${s.data.length} bytes`);
          }
        }
      }
      expect(wrong).toEqual([]);
      expect(compared).toBeGreaterThan(300);
    });

    it('gives header and body as they are in the image', () => {
      const image = Buffer.from(read(id));
      let checked = 0;
      for (const n of result.nodes) {
        // Nodes in decompressed data have no offset
        if (n.type !== 'file' || n.offset === null) continue;
        expect(image.subarray(n.offset, n.offset + n.headerSize).equals(result.header(n.id))).toBe(true);
        expect(image.subarray(n.offset + n.headerSize, n.offset + n.headerSize + n.bodySize).equals(result.body(n.id))).toBe(true);
        checked++;
      }
      expect(checked).toBeGreaterThan(20);
    });
  });
}

describe.skipIf(!hasImage('asus-m7-impact-3503'))('NVAR stores', () => {
  it('lists the variables of the default store with name, GUID and data', () => {
    const result = engine.unpack(read('asus-m7-impact-3503'));
    const std = result.nodes.filter((n) => n.type === 'nvar entry' && n.text === 'StdDefaults');
    expect(std.length).toBeGreaterThan(0);
    const setup = result.nodes.find((n) => n.parentId === std[0]!.id && n.text === 'Setup')!;
    expect(setup.guid).toBe('EC87D643-EBA4-4BB5-A1E5-3F3E36B20DA9');
    expect(result.body(setup.id).length).toBe(setup.bodySize);
    expect(setup.bodySize).toBeGreaterThan(500);
    result.dispose();
  });
});

describe.skipIf(!hasImage('asus-m7-impact-3503'))('damaged images', () => {
  // The same damage every run
  let x = 20261224;
  const random = (n: number): number => {
    x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((x / 0x80000000) * n);
  };
  const outcome = (image: Uint8Array): string => {
    try {
      const result = engine.unpack(image, { maxMillis: 20_000 });
      toFirmwareModules(result);
      result.dispose();
      return 'ok';
    } catch (error) {
      if (error instanceof FirmwareError) return error.code;
      throw error;
    }
  };

  it('never fails with anything but a FirmwareError', () => {
    const image = read('asus-m7-impact-3503');
    const outcomes: string[] = [];
    for (let i = 0; i < 8; i++) outcomes.push(outcome(image.subarray(random(4096), random(image.length))));
    for (let i = 0; i < 16; i++) {
      const copy = image.slice();
      // Half the time only near the volume headers, where a changed byte does the most
      const flips = 1 << random(12);
      for (let k = 0; k < flips; k++) copy[i % 2 ? random(copy.length) : (random(copy.length >> 16) << 16) + random(256)]! ^= 1 << random(8);
      outcomes.push(outcome(copy));
    }
    expect(outcomes).toHaveLength(24);
    expect(outcomes.filter((o) => o === 'ok').length).toBeGreaterThan(12);
  });
});
