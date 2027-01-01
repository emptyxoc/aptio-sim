import { describe, expect, it } from 'vitest';
import { readFlat } from '../../src/gigabyte/flat.ts';
import { readTabBar } from '../../src/gigabyte/tabs.ts';
import { module } from '../common/synthetic.ts';

const wide = (v: DataView, at: number, text: string): void => { [...text, '\0'].forEach((c, i) => v.setUint16(at + 2 * i, c.charCodeAt(0), true)); };
const words = (v: DataView, at: number, ...n: number[]): void => n.forEach((x, i) => v.setUint32(at + 4 * i, x, true));
const m = module('3B87CD35-0D65-415E-8B35-0DDADA13F30E', []);

function file(write: (v: DataView) => void): Uint8Array {
  const d = new Uint8Array(0x800);
  write(new DataView(d.buffer));
  return d;
}

describe('grey Classic Mode of Gigabyte', () => {
  const data = file((v) => {
    words(v, 0x100, 128, 31, 3, 0, 10, 8, 19);
    for (let i = 0; i < 16; i++) v.setUint8(0x138 + i, i % 2);
    wide(v, 0x400, 'Obsidian');
    words(v, 0x470, 0xff808080, 0xffff8000);
  });
  it('reads the grid and the colours, and brightens greys only', () => {
    const { geometry, colours } = readFlat(m, data);
    expect(Object.fromEntries(geometry.map((g) => [g.property, g.value]))).toEqual({ columns: 128, rows: 31, left: 0, top: 10, cellWidth: 8, cellHeight: 19 });
    expect(colours.slice(0, 2).map((c) => c.argb)).toEqual([0xffa8a8a8, 0xffff8000]);
    expect(colours).toHaveLength(16);
  });
  it('gives nothing without the theme or from a cut file', () => {
    for (let n = 0; n < data.length; n += 13) expect(() => readFlat(m, data.slice(0, n))).not.toThrow();
    expect(readFlat(m, data.slice(0, 0x400))).toEqual({ geometry: [], colours: [] });
  });
});

describe('tab bar of Gigabyte', () => {
  const tab = (n: number): number => 0x50001 + (n << 8);
  const data = file((v) => {
    [[10, 1], [20, 4], [30, 7]].forEach(([text, n], i) => words(v, 0x100 + 20 * i, text!, tab(n!), tab(n! + 1), tab(n! + 2), tab(n! + 2)));
    words(v, 0x140, 0x600, 700, 1, 0x620, 800, 2, 0x7ffffff0, 900, 3);
    wide(v, 0x600, 'English'); wide(v, 0x620, 'Q-Flash');
  });
  it('reads the tabs in order and the buttons after them', () => {
    const got = readTabBar(m, data);
    expect(got.filter((g) => g.property === 'text').map((g) => [g.widget, g.value])).toEqual([[0, 10], [1, 20], [2, 30]]);
    expect(got.find((g) => g.widget === 1 && g.property === 'active')?.value).toBe(0x601);
    expect(got.filter((g) => g.property === 'x').map((g) => [g.widget, g.value])).toEqual([['button:English', 700], ['button:Q-Flash', 800]]);
  });
  it('gives nothing without a table, and survives a cut file', () => {
    expect(readTabBar(m, new Uint8Array(0x400))).toEqual([]);
    for (let n = 0; n < data.length; n += 13) expect(() => readTabBar(m, data.slice(0, n))).not.toThrow();
  });
});
