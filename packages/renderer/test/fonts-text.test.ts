import { FirmwareError } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { cutText, parseFontPackage, parseSimpleFontPackage, plainText, simpleFontData, splitMarkup, uefiFontData, wrapText } from '../src/index.ts';

const cells = { width: (s: string): number => [...s].length };

/** Simple font package as in the UEFI specification: header, counts, 22-byte narrow and 44-byte wide glyphs. */
function simplePackage(narrow: number[], wide: number[], header = true): Uint8Array {
  const body = 4 + narrow.length * 22 + wide.length * 44;
  const out = new Uint8Array((header ? 4 : 0) + body);
  const v = new DataView(out.buffer);
  let p = 0;
  if (header) { v.setUint32(0, (out.length & 0xffffff) | (0x07 << 24), true); p = 4; }
  v.setUint16(p, narrow.length, true);
  v.setUint16(p + 2, wide.length, true);
  p += 4;
  for (const code of narrow) { v.setUint16(p, code, true); out.fill(code & 0xff, p + 3, p + 22); p += 22; }
  for (const code of wide) { v.setUint16(p, code, true); out.fill(0xf0, p + 3, p + 22); out.fill(0x0f, p + 22, p + 41); p += 44; }
  return out;
}

describe('UEFI fonts', () => {
  it('reads wide glyphs of 44 bytes, so that the second one is found too', () => {
    const bytes = simplePackage([0x41], [0x4e00, 0x4e01, 0x4e02]);
    expect(bytes.length).toBe(8 + 1 * 22 + 3 * 44);
    const font = parseSimpleFontPackage(bytes);
    expect([...font.wide.keys()]).toEqual([0x4e00, 0x4e01, 0x4e02]);
    const glyph = simpleFontData('t', font).glyphs.get(0x4e02)!;
    expect([glyph.width, glyph.height, glyph.bits[0], glyph.bits[1], glyph.bits[36], glyph.bits[37]]).toEqual([16, 19, 0xf0, 0x0f, 0xf0, 0x0f]);
  });

  it('agrees with a real package: Z890 Tachyon has 790 narrow and 1583 wide glyphs in 87,040 bytes', () => {
    expect(8 + 790 * 22 + 1583 * 44).toBe(87_040);
  });

  it('reads a package without its header', () => {
    expect(parseSimpleFontPackage(simplePackage([0x41, 0x42], [], false)).narrow.size).toBe(2);
  });

  it('refuses a package that is shorter than its counts', () => {
    const bytes = simplePackage([0x41], [0x4e00]);
    for (const length of [0, 3, 7, 8, 29, bytes.length - 1]) expect(() => parseSimpleFontPackage(bytes.subarray(0, length))).toThrow(FirmwareError);
  });

  it('never leaves the package on random bytes', () => {
    let seed = 7;
    const next = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8;
    for (let n = 0; n < 400; n++) {
      const bytes = Uint8Array.from({ length: next() % 200 }, () => next() & 255);
      if (bytes.length > 3) bytes[3] = n % 2 ? 7 : 8;
      for (const read of [() => parseSimpleFontPackage(bytes), () => parseFontPackage('x', bytes)]) {
        try { read(); } catch (e) { expect(e).toBeInstanceOf(FirmwareError); }
      }
    }
  });

  it('gives no bitmap data for font files', () => {
    expect(uefiFontData({ id: 'x', kind: 'ttf', bytes: new Uint8Array(4) } as never)).toBeNull();
  });
});

describe('wrapping', () => {
  const lines = (s: string, w: number, o = {}): string[] => wrapText(s, cells, w, o).map((l) => l.text);

  it('breaks at spaces and at line breaks', () => {
    expect(lines('one two three\r\nfour', 8)).toEqual(['one two', 'three', 'four']);
    expect(lines('', 8)).toEqual(['']);
  });

  it('cuts a word that is too long', () => {
    expect(lines('abcdefghij kl', 4)).toEqual(['abcd', 'efgh', 'ij', 'kl']);
  });

  it('can ask for room for the space at the line end', () => {
    // From the MB10-DS1 manual: 27 cells, but "Security Device. TCG EFI protocol" breaks as if 26.
    expect(lines('aaa bbb', 3)).toEqual(['aaa', 'bbb']);
    expect(lines('aaa bbb ccc', 7)).toEqual(['aaa bbb', 'ccc']);
    expect(lines('aaa bbb ccc', 7, { spaceMustFit: true })).toEqual(['aaa', 'bbb ccc']);
  });

  it('always ends, also when nothing fits', () => {
    expect(lines('abc', 0)).toEqual(['a', 'b', 'c']);
  });

  it('cuts with three dots', () => {
    expect(cutText('Dynamic-Obtained by BMC Static', cells, 26)).toBe('Dynamic-Obtained by BMC...');
    expect(cutText('short', cells, 26)).toBe('short');
  });
});

describe('codes in firmware strings', () => {
  const colour = '\u001b[1;37;m';
  it('hands the codes over with the text that follows', () => {
    expect(splitMarkup(`tCL\u001b{p165#${colour}16\u001b[;;m`)).toEqual([
      { codes: [], text: 'tCL' }, { codes: ['{p165#', '[1;37;m'], text: '16' }, { codes: ['[;;m'], text: '' },
    ]);
  });

  it('removes them, and every other control character', () => {
    expect(plainText(`UEFI Version\u001b{p90#: ${colour}1.0\u001b[;;m`)).toBe('UEFI Version: 1.0');
    expect(plainText('\u001b{a1#Centre')).toBe('Centre');
    expect(plainText('a\u0007b\tc\u001bd\ufff1e')).toBe('ab cde');
    expect(plainText('line\r\nnext')).toBe('line\r\nnext');
    expect(plainText('plain')).toBe('plain');
  });

  it('knows the ESC that ASUS stores as text', () => {
    expect(splitMarkup('\\x1b[;36;mBIOS Information')).toEqual([{ codes: ['[;36;m'], text: 'BIOS Information' }]);
    expect(plainText('Set \\x1b[1;31;m130%\\x1b[;;m')).toBe('Set 130%');
    expect(plainText('C:\\x1b\\file {p90#}')).toBe('C:\\x1b\\file {p90#}');
  });

  it('does not swallow text after a damaged code', () => {
    expect(plainText('\u001b{p90 no end here and much more text')).not.toContain('\u001b');
    expect(plainText('\u001b[;;')).toBe('[;;');
    expect(plainText('end\u001b')).toBe('end');
  });
});
