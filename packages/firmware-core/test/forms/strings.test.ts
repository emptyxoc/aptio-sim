import { describe, expect, it } from 'vitest';
import { isStringPackageHeader, parseStringPackage } from '../../src/forms/strings.ts';
import { ascii, dw, stringPackage, ucs2, w } from './builder.ts';
import type { Bytes } from './builder.ts';

const parse = (blocks: Bytes[], end = true, language = 'en-US'): ReturnType<typeof parseStringPackage> =>
  parseStringPackage(Uint8Array.from(stringPackage(language, blocks, end)), 0);

describe('string packages', () => {
  it('reads single UCS-2 and SCSU strings, with and without font', () => {
    const r = parse([[0x14, ...ucs2('Größe')], [0x15, 3, ...ucs2('Font')], [0x10, ...ascii('Plain'), 0], [0x11, 3, ...ascii('Small'), 0]]);
    expect(r.strings).toEqual({ 1: 'Größe', 2: 'Font', 3: 'Plain', 4: 'Small' });
    expect(r.problem).toBeUndefined();
    expect(r.language).toBe('en-US');
  });

  it('reads string arrays of all four kinds', () => {
    const r = parse([
      [0x16, ...w(2), ...ucs2('a'), ...ucs2('')], [0x17, 1, ...w(1), ...ucs2('b')],
      [0x12, ...w(2), ...ascii('c'), 0, ...ascii('d'), 0], [0x13, 1, ...w(1), ...ascii('e'), 0],
    ]);
    expect(r.strings).toEqual({ 1: 'a', 2: '', 3: 'b', 4: 'c', 5: 'd', 6: 'e' });
  });

  it('skips ids and copies duplicates', () => {
    const r = parse([[0x14, ...ucs2('one')], [0x22, 3], [0x14, ...ucs2('five')], [0x21, ...w(300)], [0x20, ...w(1)], [0x14, ...ucs2('last')]]);
    expect(r.strings).toEqual({ 1: 'one', 5: 'five', 306: 'one', 307: 'last' });
  });

  it('steps over extension blocks and reads font blocks', () => {
    const name = ucs2('Mono');
    const r = parse([
      [0x30, 0x99, 5, 1, 2], [0x31, 0x40, ...w(11 + name.length), 7, ...w(19), ...dw(1), ...name],
      [0x32, 0x99, ...dw(8), 1, 2], [0x14, ...ucs2('after')],
    ]);
    expect(r.strings).toEqual({ 1: 'after' });
    expect(r.fonts).toEqual([{ fontId: 7, size: 19, style: 1, name: 'Mono' }]);
  });

  it('decodes SCSU windows, quotes and Unicode mode', () => {
    // UTS #6, section 9: examples for German, Russian and Japanese text.
    const german = [0xd6, 0x6c, 0x20, 0x66, 0x6c, 0x69, 0x65, 0xdf, 0x74];
    const russian = [0x12, 0x9c, 0xbe, 0xc1, 0xba, 0xb2, 0xb0];
    const quoted = [0x01, 0xa9, 0x0e, 0x20, 0xac];
    const unicodeMode = [0x0f, 0x30, 0x42, 0x30, 0x44, 0xe0, 0x41];
    const r = parse([[0x10, ...german, 0], [0x10, ...russian, 0], [0x10, ...quoted, 0], [0x10, ...unicodeMode, 0]]);
    expect(r.strings).toEqual({ 1: 'Öl fließt', 2: 'Москва', 3: '\u00a9\u20ac', 4: 'あいA' });
  });

  it('keeps what came before a bad block and names the problem', () => {
    const r = parse([[0x14, ...ucs2('good')], [0x77]]);
    expect(r.strings).toEqual({ 1: 'good' });
    expect(r.problem).toMatch(/0x77/);
    expect(parse([[0x14, ...ucs2('x')]], false).problem).toMatch(/no end mark/);
    expect(parse([[0x14, 0x41, 0x00, 0x42]], false).problem).toBeDefined();
    expect(parse([[0x31, 0x40, 1, 0]]).problem).toBeDefined();
  });

  it('accepts language codes of any length and rejects headers that do not add up', () => {
    for (const lang of ['en', 'zh-Hans', 'x-UEFI-AMI']) {
      const d = Uint8Array.from(stringPackage(lang, []));
      expect(isStringPackageHeader(d, 0, d.length)).toBe(true);
      expect(parseStringPackage(d, 0).language).toBe(lang);
    }
    const d = Uint8Array.from(stringPackage('en-US', []));
    expect(isStringPackageHeader(d, 0, d.length - 1)).toBe(false);
    d[8] = 0x30;
    expect(isStringPackageHeader(d, 0, d.length)).toBe(false);
  });
});
