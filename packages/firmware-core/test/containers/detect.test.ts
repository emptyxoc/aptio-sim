import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { DetectResult } from '@aptio/contracts';
import { detect, findPfat, sha256, unpackPfat } from '../../src/index.ts';
import { sha256Plain } from '../../src/containers/sha256.ts';
import { findVolumes } from '../../src/containers/raw.ts';
import { aptioCapsule, intelFlash, join, noise, pfat, put16, put32, putText, random, volume, zip } from './builder.ts';

const MB = 0x100000;
const kinds = (r: DetectResult): string => (r.status === 'ok' ? r.containers.map((c) => c.kind).join('>') : r.status === 'reject' ? `reject:${r.family}` : 'choose');
const codes = (r: DetectResult): string[] => (r.status === 'ok' ? r.warnings.map((w) => w.code) : []);
const withText = (text: string, size = 0x80000): Uint8Array => { const b = new Uint8Array(size).fill(0x20); putText(b, size >> 2, text); return b; };

describe('detect: wrappers', () => {
  const image = volume();

  it('goes by content, not by name', () => {
    expect(kinds(detect('holiday.txt', image))).toBe('raw');
    expect(kinds(detect('BIOS.CAP', image))).toBe('raw');
  });
  it('opens Aptio capsules at the offset the header gives', () => {
    for (const offset of [0x800, 0x1000]) {
      const r = detect('x', aptioCapsule(image, offset));
      expect(kinds(r)).toBe('ami-aptio-capsule>raw');
      expect(r.status === 'ok' && r.bytes).toEqual(image);
    }
  });
  it('reads the Intel flash descriptor', () => {
    const r = detect('x', intelFlash());
    expect(kinds(r)).toBe('spi-descriptor');
    expect(r.status === 'ok' && r.containers[0]!.detail).toContain('BIOS 80000h-FFFFFh');
    expect(codes(r)).toEqual([]);
  });
  it('recognises AMD images by the firmware table', () => {
    const b = join(volume(0x20000), new Uint8Array(0x20000).fill(0xff));
    put32(b, 0x20000, 0x55aa55aa);
    put32(b, 0x20014, 0x30000);
    putText(b, 0x30000, '$PSP');
    const r = detect('x', b);
    expect(r.status === 'ok' && r.containers[0]!.detail).toMatch(/^AMD flash image/);
  });
  it('warns about cut and padded dumps, and skips a small unknown header', () => {
    expect(codes(detect('x', intelFlash().subarray(0, 0xd0000)))).toEqual(['image-cut']);
    expect(codes(detect('x', join(intelFlash(), intelFlash())))).toEqual(['image-padded']);
    const shifted = detect('x', join(noise(0x200), intelFlash()));
    expect(kinds(shifted)).toBe('unknown>spi-descriptor');
    expect(codes(shifted)).toEqual(['unknown-header']);
  });
  it('says so when no AMI mark is there', () => {
    expect(codes(detect('x', volume(0x20000, false)))).toEqual(['no-ami-marks']);
  });
});

describe('detect: files that are not AMI Aptio', () => {
  const exe = new Uint8Array(0x1000);
  put16(exe, 0, 0x5a4d); put32(exe, 0x3c, 0x80); put32(exe, 0x80, 0x4550);
  const cases: [string, Uint8Array, string][] = [
    ['empty file', new Uint8Array(0), 'not-firmware'],
    ['small text file', withText('hello', 500), 'not-firmware'],
    ['only FFh', new Uint8Array(MB).fill(0xff), 'damaged'],
    ['only zeros', new Uint8Array(MB), 'damaged'],
    ['random data', noise(MB), 'encrypted'],
    ['Windows program', exe, 'unsupported-container'],
    ['RAR archive', join(Uint8Array.of(0x52, 0x61, 0x72, 0x21, 0x1a, 7), noise(0x20000)), 'unsupported-container'],
    ['web page', join(new TextEncoder().encode('<!DOCTYPE html><html>'), new Uint8Array(0x20000).fill(0x20)), 'not-firmware'],
    ['PDF', join(new TextEncoder().encode('%PDF-1.7'), noise(0x20000)), 'not-firmware'],
    ['AMIBIOS 8', withText('AMIBIOSC0800'), 'amibios8'],
    ['Award', withText('Award BootBlock BIOS'), 'award'],
    ['Phoenix', withText('PhoenixBIOS 4.0'), 'phoenix'],
    ['Insyde', join(volume(0x20000, false), withText('InsydeH2O')), 'insyde'],
    ['flash image without volumes', intelFlash().fill(0xff, 0x80000), 'damaged'],
    ['data without volumes', withText('nothing here'), 'not-firmware'],
  ];
  it.each(cases)('%s', (_name, bytes, family) => {
    const r = detect('BIOS.CAP', bytes);
    expect(kinds(r)).toBe(`reject:${family}`);
    if (r.status === 'reject') { expect(r.title).not.toBe(''); expect(r.explanation).toMatch(/\.$/); }
  });
  it('stops at the size limit', () => {
    expect(kinds(detect('x', volume(), undefined, { maxInputBytes: 0x10000 }))).toBe('reject:too-large');
  });
});

describe('ZIP files', () => {
  const image = intelFlash();
  const tool = { path: 'AFUDOS/AFUDOS.EXE', data: noise(0x50000) };

  it('takes the only BIOS among tools', () => {
    const r = detect('download.zip', zip([{ path: 'readme.txt', data: withText('hi', 100) }, tool, { path: 'dir/BOARD.F1', data: image }]));
    expect(kinds(r)).toBe('zip>spi-descriptor');
    expect(r.status === 'ok' && r.fileName).toBe('BOARD.F1');
    expect(r.status === 'ok' && r.bytes).toEqual(image);
  });
  it('asks when there are several, and opens the chosen one', () => {
    const file = zip([{ path: 'a.rom', data: volume(0x80000) }, { path: 'spi/b.bin', data: image, store: true }, tool]);
    const r = detect('x.zip', file);
    expect(r.status === 'choose' && r.candidates.map((c) => c.path).sort()).toEqual(['a.rom', 'spi/b.bin']);
    const chosen = detect('x.zip', file, 'spi/b.bin');
    expect(chosen.status === 'ok' && chosen.bytes).toEqual(image);
    expect(kinds(detect('x.zip', file, 'other'))).toBe('reject:damaged');
  });
  it('opens a ZIP inside a ZIP, and stops at endless nesting', () => {
    const full = image.slice();
    full.set(noise(0x60000), 0x10000);
    expect(kinds(detect('x', zip([{ path: 'inner.zip', data: zip([{ path: 'a.rom', data: full }]), store: true }])))).toBe('zip>zip>spi-descriptor');
    let file = zip([{ path: 'a.rom', data: noise(0x50000) }]);
    for (let i = 0; i < 8; i++) file = zip([{ path: 'n.zip', data: file, store: true }]);
    expect(kinds(detect('x', file))).toBe('reject:too-large');
  });
  it('reports a wrong checksum but goes on', () => {
    expect(codes(detect('x', zip([{ path: 'a.rom', data: image, crc: 1 }])))).toEqual(['zip-crc']);
  });
  it('rejects passwords, unknown methods, ZIP64 and lies about the size', () => {
    expect(kinds(detect('x', zip([{ path: 'a.rom', data: image, flags: 1 }])))).toBe('reject:unsupported-container');
    expect(kinds(detect('x', zip([{ path: 'a.rom', data: image, method: 14 }])))).toBe('reject:unsupported-container');
    expect(kinds(detect('x', zip([{ path: 'a.rom', data: image, size: image.length / 2 }])))).toBe('reject:too-large');
    expect(kinds(detect('x', zip([{ path: 'a.rom', data: image, size: image.length * 2 }])))).toBe('reject:damaged');
    const zip64 = zip([{ path: 'a.rom', data: image }]);
    put16(zip64, zip64.length - 12, 0xffff);
    expect(kinds(detect('x', zip64))).toBe('reject:unsupported-container');
  });
  it('refuses bombs without unpacking them', () => {
    const bomb = zip([{ path: 'a.rom', data: new Uint8Array(16 * MB) }]);
    const from = performance.now();
    expect(kinds(detect('x', bomb))).toBe('reject:too-large');
    expect(performance.now() - from).toBeLessThan(500);
    const many = zip([{ path: 'a.rom', data: image }]);
    put16(many, many.length - 12, 5000);
    expect(kinds(detect('x', many))).toBe('reject:too-large');
    expect(kinds(detect('x', zip([{ path: 'a.rom', data: image }, { path: 'b.rom', data: image }]), undefined, { maxTotalOutputBytes: 1.5 * MB }))).toBe('reject:too-large');
  });
});

describe('AMI BIOS Guard (synthetic: no real file is available)', () => {
  const image = intelFlash();
  const cut = (from: number, to: number): { data: Uint8Array } => ({ data: image.subarray(from, to) });

  it('joins blocks with and without signatures', () => {
    const file = pfat([
      { name: 'BIOS_FV_MAIN.bin', blocks: [{ ...cut(0, 0x40000), signature: '2k' }, { ...cut(0x40000, 0x80000), signature: '3k' }] },
      { name: 'BIOS_FV_BB.bin', blocks: [{ ...cut(0x80000, 0x100000), script: 0x100 }] },
    ]);
    const pack = unpackPfat(file, findPfat(file));
    expect(pack.files.map((f) => [f.name, f.blocks, f.data.length])).toEqual([['BIOS_FV_MAIN.bin', 2, 0x80000], ['BIOS_FV_BB.bin', 1, 0x80000]]);
    expect(pack.image).toEqual(image);
    const r = detect('x', file);
    expect(kinds(r)).toBe('ami-pfat>spi-descriptor');
    expect(codes(r)).toEqual(['pfat-order']);
  });
  it('keeps data after the last block', () => {
    const file = pfat([{ name: 'a', blocks: [cut(0, 0x80000)] }], image.subarray(0x80000));
    const pack = unpackPfat(file, findPfat(file));
    expect(pack.outOfBand.length).toBe(0x80000);
    expect(pack.image).toEqual(image);
  });
  it('works inside a capsule and a ZIP', () => {
    const file = pfat([{ name: 'a', blocks: [{ data: image }] }]);
    expect(kinds(detect('x', zip([{ path: 'a.cap', data: aptioCapsule(file) }])))).toMatch(/ami-pfat>spi-descriptor$/);
  });
  it('rejects impossible headers and blocks', () => {
    const file = pfat([{ name: 'a', blocks: [{ data: image }] }]);
    const broken = (change: (b: Uint8Array) => void): string => { const b = file.slice(); change(b); return kinds(detect('x', b)); };
    const block = file.length - image.length - 0x20 - 0x30;
    expect(broken((b) => put32(b, 0, 0xffffff))).toBe('reject:damaged');
    expect(broken((b) => put32(b, 0, 4))).toBe('reject:damaged');
    expect(broken((b) => put32(b, block + 0x20, 0x7fffffff))).toBe('reject:damaged');
    expect(broken((b) => put32(b, block + 0x1c, 0xffffffff))).toBe('reject:damaged');
    expect(kinds(detect('x', file.subarray(0, file.length - 100)))).toBe('reject:damaged');
    const counts = new TextDecoder('latin1').decode(file.subarray(0, block)).indexOf('/B 1;') + 3;
    expect(broken((b) => { b[counts] = 0x39; })).toBe('reject:damaged');
    expect(broken((b) => { b[counts] = 0x2d; })).toBe('reject:damaged');
  });
});

describe('hostile input', () => {
  const samples: [string, Uint8Array<ArrayBufferLike>][] = [
    ['volume', volume()], ['Intel flash image', intelFlash(0xc0000)], ['capsule', aptioCapsule(volume())],
    ['ZIP', zip([{ path: 'a.rom', data: volume(0x40000) }, { path: 'b.txt', data: noise(300) }])],
    ['BIOS Guard file', pfat([{ name: 'a', blocks: [{ data: volume(), signature: '2k' }, { data: volume() }] }])],
  ];
  const answer = (b: Uint8Array): void => {
    const r = detect('x', b);
    expect(['ok', 'choose', 'reject']).toContain(r.status);
  };
  it.each(samples)('%s: cut anywhere', (_n, b) => {
    const next = random(7);
    for (const n of [0, 1, 4, 0x10, 0x1c, 0x20, 0x30, 0x48, 0x800, b.length - 1]) answer(b.subarray(0, n));
    for (let i = 0; i < 40; i++) answer(b.subarray(0, Math.floor(next() * b.length)));
  });
  it.each(samples)('%s: flipped bits and garbage in the headers', (_n, b) => {
    const next = random(11);
    const headers = b.length > 0x900 ? [0, 0x800, b.length - 200] : [0];
    for (let i = 0; i < 150; i++) {
      const c = b.slice();
      for (let k = 0; k < 1 + (i % 8); k++) {
        const base = headers[Math.floor(next() * headers.length)]!;
        c[base + Math.floor(next() * 0xc0)] = Math.floor(next() * 256);
      }
      answer(c);
    }
  });
  it('a signature every 16 bytes does not cost minutes', () => {
    const b = new Uint8Array(32 * MB);
    for (let o = 0x20; o + 16 <= b.length; o += 16) { putText(b, o + 8, '_FVH'); put16(b, o, 0x1000); put16(b, o + 4, 0x1000); b[o + 1] = 0x10; }
    const from = performance.now();
    findVolumes(b);
    answer(b);
    expect(performance.now() - from).toBeLessThan(5000);
  });
});

describe('sha256', () => {
  it('gives the same as Node, also without Web Crypto', async () => {
    for (const size of [0, 1, 55, 56, 64, 1000]) {
      const b = noise(size, size);
      const expected = createHash('sha256').update(b).digest('hex').toUpperCase();
      expect(await sha256(b)).toBe(expected);
      expect(Buffer.from(sha256Plain(b)).toString('hex').toUpperCase()).toBe(expected);
    }
  });
});
