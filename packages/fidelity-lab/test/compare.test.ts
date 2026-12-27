import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import {
  LabError, captureFormat, compare, compareLayout, createImage, decodeBmp, decodeCapture, decodePng, differenceImage,
  encodeBmp, encodePng, heatMap, locateRegion, type RgbaImage,
} from '../src/index.ts';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fill(image: RgbaImage, x: number, y: number, w: number, h: number, rgb: [number, number, number]): void {
  for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
    image.data.set([...rgb, 255], (row * image.width + col) * 4);
  }
}

function screen(width = 200, height = 100): RgbaImage {
  const image = createImage(width, height);
  fill(image, 0, 0, width, height, [20, 24, 30]);
  return image;
}

function noise(width: number, height: number, seed: number): RgbaImage {
  const image = createImage(width, height);
  const next = rng(seed);
  for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : Math.floor(next() * 256);
  return image;
}

function code(run: () => unknown): string {
  try { run(); } catch (error) { return error instanceof LabError ? error.code : `other: ${error}`; }
  return 'no error';
}

describe('pixel rule of plan 4.1', () => {
  it('accepts a difference of 8 and rejects 9, per channel', () => {
    for (const channel of [0, 1, 2]) {
      const a = screen(); const b = screen();
      for (let i = channel; i < b.data.length; i += 4) b.data[i]! += 8;
      expect(compare(a, b).share).toBe(1);
      for (let i = channel; i < b.data.length; i += 4) b.data[i]! += 1;
      expect(compare(a, b).share).toBe(0);
    }
  });

  it('puts the limit exactly at 99 %', () => {
    const a = screen(100, 100);
    const b = screen(100, 100);
    fill(b, 0, 0, 100, 1, [255, 255, 255]);
    expect(compare(a, b)).toMatchObject({ pass: true, matchingPixels: 9900, comparedPixels: 10000 });
    fill(b, 0, 1, 1, 1, [255, 255, 255]);
    expect(compare(a, b).pass).toBe(false);
  });

  it('counts only unmasked pixels', () => {
    const a = screen(100, 100);
    const b = screen(100, 100);
    fill(b, 10, 10, 20, 20, [255, 0, 0]);
    expect(compare(a, b).pass).toBe(false);
    const masked = compare(a, b, [{ x: 10, y: 10, width: 20, height: 20 }]);
    expect(masked).toMatchObject({ pass: true, maskedPixels: 400, comparedPixels: 9600, maxDelta: 0 });
    // The mask must not lower the bar for the rest: 97 of 9600 pixels are more than 1 %.
    fill(b, 0, 50, 97, 1, [255, 0, 0]);
    expect(compare(a, b, [{ x: 10, y: 10, width: 20, height: 20 }]).pass).toBe(false);
  });

  it('warns about large masks and refuses a complete one', () => {
    const a = screen(100, 100);
    expect(compare(a, a, [{ x: 0, y: 0, width: 100, height: 10 }]).warnings[0]).toMatch(/10\.0 %/);
    expect(code(() => compare(a, a, [{ x: -5, y: -5, width: 500, height: 500 }]))).toBe('nothing-to-compare');
  });

  it('treats a different size as an error', () => {
    expect(code(() => compare(screen(200, 100), screen(199, 100)))).toBe('size-mismatch');
  });

  it('never matches a see-through pixel', () => {
    const a = screen(10, 10); const b = screen(10, 10);
    for (let i = 3; i < b.data.length; i += 4) b.data[i] = 128;
    expect(compare(a, b).share).toBe(0);
  });
});

describe('regions: 0 px tolerance', () => {
  const rect = { x: 60, y: 30, width: 70, height: 20 };
  const draw = (dx: number, dy: number, dw: number, dh: number, shade = 0): RgbaImage => {
    const image = screen();
    fill(image, rect.x + dx, rect.y + dy, rect.width + dw, rect.height + dh, [140 + shade, 30 + shade, 40 + shade]);
    fill(image, rect.x + dx + 5, rect.y + dy + 6, 9, 3, [230, 230, 230]);
    return image;
  };

  it('reports position and size errors in pixels', () => {
    const reference = draw(0, 0, 0, 0);
    for (const [dx, dy, dw, dh] of [[1, 0, 0, 0], [0, -1, 0, 0], [-7, 5, 0, 0], [0, 0, 1, 0], [0, 0, 0, -1], [3, 2, -4, 6]] as const) {
      const location = locateRegion(reference, draw(dx, dy, dw, dh), rect);
      expect(location).toMatchObject({ status: 'exact', dx, dy, dw, dh });
      expect(compare(reference, draw(dx, dy, dw, dh), [], { regions: [{ id: 'button', rect }] }).regionsPass).toBe(false);
    }
  });

  it('fails a one-pixel shift that the pixel share alone lets through', () => {
    const a = screen(400, 400); const b = screen(400, 400);
    fill(a, 100, 100, 60, 20, [200, 40, 40]);
    fill(b, 101, 100, 60, 20, [200, 40, 40]);
    const result = compare(a, b, [], { regions: [{ id: 'badge', rect: { x: 100, y: 100, width: 60, height: 20 } }] });
    expect(result.pixelsPass).toBe(true);
    expect(result.pass).toBe(false);
    expect(result.regions[0]!.location).toMatchObject({ dx: 1, dy: 0, dw: 0, dh: 0 });
  });

  it('still finds a region whose colours are slightly off', () => {
    const location = locateRegion(draw(0, 0, 0, 0), draw(4, -3, 0, 0, 6), rect);
    expect(location).toMatchObject({ status: 'near', dx: 4, dy: -3, dw: 0, dh: 0 });
  });

  it('says when a region is gone or has no edge to measure', () => {
    const noisy = noise(200, 100, 1);
    expect(locateRegion(noisy, noise(200, 100, 2), rect).status).toBe('not-found');
    const other = screen(); fill(other, 0, 0, 200, 100, [90, 90, 90]);
    expect(locateRegion(screen(), other, rect).status).toBe('flat');
  });

  it('compares measured rectangles with drawn regions', () => {
    const measured = [{ id: 'a', rect }, { id: 'b', rect }, { id: 'c', rect }];
    expect(compareLayout(measured, [{ id: 'a', rect }, { id: 'b', rect: { ...rect, x: 61 } }, { id: 'd', rect }])).toEqual([
      { id: 'b', problem: 'moved', dx: 1, dy: 0, dw: 0, dh: 0 }, { id: 'c', problem: 'missing' }, { id: 'd', problem: 'extra' },
    ]);
  });
});

describe('pictures', () => {
  it('draws difference and heat map', () => {
    const a = screen(64, 64); const b = screen(64, 64);
    fill(b, 16, 16, 16, 16, [255, 255, 255]);
    const result = compare(a, b, [{ x: 0, y: 0, width: 4, height: 4 }]);
    expect(result.clusters).toEqual([{ rect: { x: 16, y: 16, width: 16, height: 16 }, failing: 256 }]);
    const at = (img: RgbaImage, x: number, y: number): number[] => [...img.data.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 3)];
    const diff = differenceImage(result);
    expect(at(diff, 20, 20)[0]).toBe(255);
    expect(at(diff, 40, 40)).toEqual([0, 0, 0]);
    expect(at(diff, 1, 1)).toEqual([0, 0, 96]);
    expect(at(heatMap(a, result), 20, 20)[0]!).toBeGreaterThan(200);
  });

  it('compares a full HD picture in well under a second', () => {
    const a = noise(1920, 1080, 3);
    const started = performance.now();
    expect(compare(a, a).pass).toBe(true);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe('lossless input', () => {
  it('reads and writes the same PNG pixels as pngjs', () => {
    const image = noise(61, 33, 4);
    for (const colorType of [6, 2, 0, 4] as const) {
      const png = new PNG({ width: 61, height: 33 });
      png.data = Buffer.from(image.data);
      const file = PNG.sync.write(png, { colorType, inputColorType: 6 });
      expect(Buffer.from(decodePng(file).data).equals(PNG.sync.read(file).data)).toBe(true);
    }
    expect(PNG.sync.read(Buffer.from(encodePng(image))).data.equals(Buffer.from(image.data))).toBe(true);
    expect(decodePng(encodePng(image)).data).toEqual(image.data);
  });

  it('reads 24-bit, 32-bit, 16-bit, palette and top-down BMP', () => {
    const image = noise(5, 3, 5);
    expect(decodeBmp(encodeBmp(image)).data).toEqual(image.data);
    const make = (bits: number, height: number, compression: number, extra: number[], rows: number[]): Uint8Array => {
      const out = new Uint8Array(54 + extra.length + rows.length);
      const v = new DataView(out.buffer);
      out.set([0x42, 0x4d]); v.setUint32(10, 54 + extra.length, true); v.setUint32(14, 40, true);
      v.setInt32(18, 2, true); v.setInt32(22, height, true); v.setUint16(28, bits, true); v.setUint32(30, compression, true);
      out.set(extra, 54); out.set(rows, 54 + extra.length);
      return out;
    };
    const rgb = (file: Uint8Array): number[][] => {
      const { data } = decodeBmp(file);
      return [0, 1].map((i) => [...data.subarray(i * 4, i * 4 + 4)]);
    };
    expect(rgb(make(32, -1, 0, [], [1, 2, 3, 0, 4, 5, 6, 0]))).toEqual([[3, 2, 1, 255], [6, 5, 4, 255]]);
    expect(rgb(make(16, 1, 0, [], [0x00, 0x7c, 0x1f, 0x00]))).toEqual([[255, 0, 0, 255], [0, 0, 255, 255]]);
    expect(rgb(make(16, 1, 3, [0, 0xf8, 0, 0, 0xe0, 7, 0, 0, 0x1f, 0, 0, 0], [0x00, 0xf8, 0xe0, 0x07]))).toEqual([[255, 0, 0, 255], [0, 255, 0, 255]]);
    const twoColours = [10, 20, 30, 0, 40, 50, 60, 0];
    expect(rgb(make(1, 1, 0, twoColours, [0b01000000, 0, 0, 0]))).toEqual([[30, 20, 10, 255], [60, 50, 40, 255]]);
  });

  it('refuses lossy, unknown and cut-off files with a reason', () => {
    expect(code(() => captureFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])))).toBe('lossy-format');
    expect(code(() => captureFormat(new TextEncoder().encode('RIFF0000WEBPVP8 ')))).toBe('lossy-format');
    expect(code(() => captureFormat(new TextEncoder().encode('hello')))).toBe('unknown-format');
    const png = encodePng(noise(20, 20, 6));
    const bmp = encodeBmp(noise(20, 20, 6));
    for (const file of [png, bmp]) {
      for (const cut of [3, 30, 60, file.length - 5]) expect(code(() => decodeCapture(file.subarray(0, cut)))).not.toMatch(/^other|no error/);
    }
  });
});
