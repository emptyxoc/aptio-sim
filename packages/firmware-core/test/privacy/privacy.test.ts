import { describe, expect, it } from 'vitest';
import type { FirmwareImage, FirmwareModule } from '@aptio/contracts';
import { findPrivateData } from '../../src/index.ts';
import { findGbeMacs, findWindowsKeys, readDmiStore } from '../../src/privacy/index.ts';
import { intelFlash, join, noise, put16, put32, putText, random } from '../containers/builder.ts';

// All values here are made up. Never put a value from a real dump into a test or a message.
const KEY = 'BBBBB-CCCCC-DDDDD-FFFFF-GGGG2';
const SMBIOS = 'DAF4BF89-CE71-4917-B522-C89D32FBC59F';

const module = (guid: string, data: Uint8Array): FirmwareModule => ({
  id: `${guid}#0`, guid, fileType: 'freeform', volumeIndex: 0, imageOffset: null, sections: [{ kind: 'raw', data }],
});
const image = (bytes: Uint8Array, modules: FirmwareModule[] = []): FirmwareImage => ({
  fileName: 'x', sha256: '', bytes, containers: [], modules, nodes: [], counts: { volumes: 0, files: 0, peiModules: 0, dxeDrivers: 0 }, warnings: [],
});

function structure(type: number, length: number, fields: Record<number, number>, strings: string[], extra?: [number, Uint8Array]): Uint8Array {
  const b = new Uint8Array(length);
  b[0] = type; b[1] = length;
  for (const [o, v] of Object.entries(fields)) b[Number(o)] = v;
  if (extra) b.set(extra[1], extra[0]);
  return join(b, new TextEncoder().encode(strings.map((s) => `${s}\0`).join('') + '\0'));
}
const smbios = (serial: string, uuid: Uint8Array): Uint8Array => join(
  structure(1, 0x1b, { 4: 1, 5: 2, 7: 3 }, ['Maker', 'Board', serial], [8, uuid]),
  structure(2, 0x0f, { 4: 1, 5: 2, 7: 3 }, ['Maker', 'Board', serial]),
  structure(127, 4, {}, ['']),
);

function dmiRecord(type: number, field: number, data: Uint8Array, header: 4 | 9): Uint8Array {
  const h = new Uint8Array(header);
  h[0] = type; h[1] = field;
  if (header === 9) { h[4] = 9; put16(h, 5, data.length); } else put16(h, 2, data.length);
  return join(h, data);
}
function dmiStore(records: Uint8Array[]): Uint8Array {
  const body = join(...records, new Uint8Array(64).fill(0xff));
  const head = new Uint8Array(8);
  putText(head, 0, 'BSA_');
  put32(head, 4, body.length);
  return join(head, body);
}
const text = (t: string): Uint8Array => new TextEncoder().encode(`${t}\0`);

describe('private data', () => {
  it('finds a Windows key only in its exact form', () => {
    const b = new Uint8Array(4096);
    putText(b, 100, KEY);
    putText(b, 1000, 'AAAAA-CCCCC-DDDDD-FFFFF-GGGG2'); // A is not in the alphabet
    putText(b, 2000, 'BBBBB-CCCCC-DDDDD-FFFFF');
    expect(findWindowsKeys(b)).toEqual([KEY]);
  });

  it('reads the network address when the settings are valid, but not the sample address', () => {
    const withMac = (mac: number[], valid = true): Uint8Array => {
      const b = intelFlash();
      b.fill(0, 0x1000, 0x1080);
      b.set(mac, 0x1000);
      let sum = 0;
      for (let i = 0; i < 0x7e; i += 2) sum += b[0x1000 + i]! | (b[0x1001 + i]! << 8);
      put16(b, 0x107e, (0xbaba - sum + (valid ? 0 : 1)) & 0xffff);
      return b;
    };
    expect(findGbeMacs(withMac([2, 1, 3, 4, 5, 6]))).toEqual(['02:01:03:04:05:06']);
    expect(findGbeMacs(withMac([2, 1, 3, 4, 5, 6], false))).toEqual([]);
    expect(findGbeMacs(withMac([0x88, 0x88, 0x88, 0x88, 0x87, 0x88]))).toEqual([]);
  });

  it.each([4, 9] as const)('reads the AMI DMI store with %i-byte records', (header) => {
    const uuid = Uint8Array.from({ length: 16 }, (_, i) => i * 7 + 1);
    const found = readDmiStore(dmiStore([dmiRecord(1, 8, uuid, header), dmiRecord(2, 7, text('TEST-SERIAL-42'), header), dmiRecord(2, 5, text('Board'), header)]));
    expect(found.map((x) => x.kind)).toEqual(['uuid', 'serial']);
    expect(found[1]!.value).toBe('TEST-SERIAL-42');
  });

  it('leaves out placeholders of vendor files', () => {
    const uuid = Uint8Array.from([0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0, 8, 0, 9]);
    for (const serial of ['Default string', 'To be filled by O.E.M.', '123456789', '01234567890123456789AB', '00000000']) {
      expect(findPrivateData(image(new Uint8Array(64), [module(SMBIOS, smbios(serial, uuid))]))).toEqual([]);
    }
  });

  it('collects everything once', () => {
    const uuid = Uint8Array.from({ length: 16 }, (_, i) => i * 3 + 5);
    const b = new Uint8Array(4096);
    putText(b, 100, KEY);
    putText(b, 300, KEY);
    const found = findPrivateData(image(b, [module(SMBIOS, smbios('TEST-SERIAL-42', uuid))]));
    expect(found.map((x) => x.kind)).toEqual(['windows-key', 'serial', 'uuid']);
  });

  it('survives damaged stores', () => {
    const good = dmiStore([dmiRecord(2, 7, text('TEST-SERIAL-42'), 9)]);
    const next = random(3);
    for (let i = 0; i < 300; i++) {
      const b = good.slice(0, 1 + Math.floor(next() * good.length));
      b[Math.floor(next() * b.length)] = Math.floor(next() * 256);
      expect(Array.isArray(readDmiStore(b))).toBe(true);
    }
    expect(findPrivateData(image(noise(0x20000), [module(SMBIOS, noise(5000, 9))])).length).toBeLessThan(200);
  });
});
