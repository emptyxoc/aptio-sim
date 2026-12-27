import { FirmwareError } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { ByteReader, extractPlainPictures, guidAt, indexOfBytes, scanPictures, sniffPicture, sniffTga } from '../../src/common/index.ts';
import { bmp, gif, jpeg, module, png, u16, u32, u32be, zeros } from './synthetic.ts';

const join = (...parts: (Uint8Array | number[])[]): Uint8Array => Uint8Array.from(parts.flatMap((p) => [...p]));

describe('ByteReader', () => {
  it('reads little-endian values and refuses every read outside the data', () => {
    const r = new ByteReader(Uint8Array.from([1, 2, 3, 4, 0xff, 0xff, 0xff, 0xff]));
    expect(r.u16(0)).toBe(0x0201);
    expect(r.u32(0)).toBe(0x04030201);
    expect(r.i32(4)).toBe(-1);
    expect(r.u32be(0)).toBe(0x01020304);
    expect(r.u64(0)).toBeNull();
    for (const bad of [-1, 5, 8, 1.5, Number.NaN, 2 ** 40]) expect(() => r.u32(bad)).toThrow(FirmwareError);
    expect(() => r.slice(4, 5)).toThrow(FirmwareError);
  });

  it('respects the offset of a view into a larger buffer', () => {
    const r = new ByteReader(Uint8Array.from([9, 9, 1, 0, 0, 0, 9]).subarray(2, 6));
    expect(r.u32(0)).toBe(1);
    expect(() => r.u32(1)).toThrow(FirmwareError);
  });

  it('finds byte patterns and formats GUIDs', () => {
    expect(indexOfBytes(Uint8Array.from([1, 1, 2, 1, 2, 3]), [1, 2, 3])).toBe(3);
    expect(indexOfBytes(Uint8Array.from([1, 2]), [1, 2, 3])).toBe(-1);
    const r = new ByteReader(Uint8Array.from([0x33, 0x22, 0x11, 0x00, 0x55, 0x44, 0x77, 0x66, 0x88, 0x99, 1, 2, 3, 4, 5, 6]));
    expect(guidAt(r, 0)).toBe('00112233-4455-6677-8899-010203040506');
  });
});

describe('sniffPicture', () => {
  const samples: [string, Uint8Array][] = [['png', png(12, 34)], ['jpeg', jpeg(640, 480)], ['bmp', bmp(5, 7)], ['gif', gif(3, 4)]];

  it.each(samples)('%s: size, format and exact length, also with data behind it', (format, data) => {
    const h = sniffPicture(join(zeros(3), data, [1, 2, 3, 4, 5]), 3);
    expect(h).toMatchObject({ format, size: data.length });
  });

  it.each(samples)('%s: every truncation is refused without an exception', (_format, data) => {
    for (let n = 0; n < data.length; n++) expect(sniffPicture(data.subarray(0, n))).toBeNull();
  });

  it.each(samples)('%s: any single damaged byte never throws or claims more than there is', (_format, data) => {
    for (let i = 0; i < Math.min(data.length, 200); i++) {
      for (const v of [0, 0x7f, 0xff]) {
        const d = data.slice();
        d[i] = v;
        const h = sniffPicture(d);
        if (h) expect(h.size).toBeLessThanOrEqual(d.length);
      }
    }
  });

  it('refuses a PNG with a hostile chunk length and absurd dimensions', () => {
    const d = png(1, 1);
    d.set(u32be(0xffffffff), 33);
    expect(sniffPicture(d)).toBeNull();
    expect(sniffPicture(png(0x7fffffff, 1))).toBeNull();
    expect(sniffPicture(png(0, 1))).toBeNull();
  });

  it('reads TGA only when asked, raw and run-length', () => {
    const head = (type: number, w: number, h: number): number[] => [0, 0, type, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...u16(w), ...u16(h), 32, 8];
    expect(sniffTga(new ByteReader(Uint8Array.from([...head(2, 2, 2), ...zeros(16)])), 0)).toMatchObject({ format: 'tga', width: 2, height: 2, size: 34 });
    expect(sniffTga(new ByteReader(Uint8Array.from([...head(10, 4, 1), 0x83, 1, 2, 3, 4])), 0)).toMatchObject({ size: 23 });
    // A run that goes past the last pixel is damaged data.
    expect(sniffTga(new ByteReader(Uint8Array.from([...head(10, 4, 1), 0x84, 1, 2, 3, 4])), 0)).toBeNull();
  });
});

describe('scanPictures', () => {
  it('finds all pictures with their offsets and skips thumbnails inside a picture', () => {
    const thumb = jpeg(8, 8);
    const outer = join([0xff, 0xd8, 0xff, 0xe1, (thumb.length + 2) >> 8, (thumb.length + 2) & 255], thumb, jpeg(100, 50).subarray(2));
    const data = join(zeros(10), png(1, 2), [0x42, 0x4d, 0, 0], outer, bmp(2, 2));
    const found = scanPictures(data);
    expect(found.map((f) => [f.format, f.width, f.height])).toEqual([['png', 1, 2], ['jpeg', 100, 50], ['bmp', 2, 2]]);
    expect(found[0]!.offset).toBe(10);
  });

  it('stops at the limits and says so', () => {
    const data = join(png(1, 1), png(2, 2), png(3, 3));
    let hit = 0;
    expect(scanPictures(data, { maxPictures: 2, maxTotalBytes: 1e6, maxPixels: 1e6 }, () => hit++)).toHaveLength(2);
    expect(scanPictures(data, { maxPictures: 9, maxTotalBytes: png(1, 1).length, maxPixels: 1e6 }, () => hit++)).toHaveLength(1);
    expect(hit).toBe(2);
  });
});

describe('extractPlainPictures', () => {
  it('makes one pack per section with hits and keeps module and offset', () => {
    const m = module('11111111-2222-3333-4444-555555555555', [
      { kind: 'raw', data: join(u32(0), png(4, 5)) }, { kind: 'raw', data: Uint8Array.from(zeros(40)) }, { kind: 'raw', data: bmp(1, 1) },
    ]);
    const r = extractPlainPictures([m]);
    expect(r.packs).toHaveLength(2);
    expect(r.pictures[0]).toMatchObject({ index: 0, width: 4, height: 5, origin: { tag: 'extracted', moduleGuid: m.guid, offset: 4 } });
    expect(new Set(r.pictures.map((p) => p.id)).size).toBe(2);
  });
});
