import type { LayoutNode, LayoutPage } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { TEMPLATE_ROLE, commonProperty, propertyType, readWidgetLayouts } from '../../src/common/widget-tables/index.ts';
import type { WidgetLayouts } from '../../src/common/widget-tables/index.ts';
import { SHEET_END, lea, list, node, pe, u32 } from './synthetic.ts';

const GUID = 'AAAAAAAA-0000-0000-0000-000000000001';
const read = (data: Uint8Array): WidgetLayouts | null => readWidgetLayouts(data, { numbering: 'a', moduleGuid: GUID });
const value = (n: LayoutNode, name: string): unknown => n.styles.find((s) => s.name === name)?.value;
const real = (r: WidgetLayouts): LayoutPage[] => r.pages.filter((p) => p.role !== TEMPLATE_ROLE);

const table = [
  ...node({ cls: 0x7d1, parent: 0, widget: 0x7000, style: 0x7800 }),
  ...node({ cls: 0x3ea, parent: 0x7000, widget: 0x7001, style: 0x7801, string: 12, handler: 0x210 }),
  ...node({ cls: 0x3ed, parent: 0x7001, widget: 0x7002, style: 0x7802 }),
];
const box = (x: number, y: number, w: number, h: number): [number, number][] => [[0x12d, x], [0x12e, y], [0x12f, w], [0x130, h]];
const sheet = (dx: number): number[] => [
  ...list(0x7800, box(0, 0, 1024, 768)),
  ...list(0x7801, [...box(dx, -4 >>> 0, 100, 20), [0x131, 0xff102030], [0x13c, 0xffff0037]]),
  ...list(0x7802, [...box(1, 2, 16, 16), [0x174, 0x30d]]),
  // A second list with the same number: the firmware takes the first.
  ...list(0x7801, box(999, 999, 999, 999)),
  ...list(0x10000, [[0x150, 0x66a20000]]),
  ...SHEET_END,
];

describe('widget tables', () => {
  it('reads nodes, parents, properties and signed positions', () => {
    const r = read(pe([table, sheet(7)]))!;
    const page = real(r)[0]!;
    expect(real(r)).toHaveLength(1);
    expect(page.nodes.map((n) => [n.widgetId, n.parentIndex])).toEqual([[0x7000, null], [0x7001, 0], [0x7002, 1]]);
    const button = page.nodes[1]!;
    expect(button).toMatchObject({ widgetClass: 0x3ea, stringId: 12, handler: 0x210, styleId: 0x7801 });
    expect(['x', 'y', 'width', 'height', 'colour', 'colourHover'].map((k) => value(button, k))).toEqual([7, -4, 100, 20, 0xff102030, 0xffff0037]);
    expect(value(page.nodes[2]!, 'picture')).toBe(0x30d);
    // Without the caller's word there is no proof of the resolution.
    expect(page.native).toBeUndefined();
    expect(button.styles[0]!.raw).toHaveLength(16);
  });

  it('exports styles without a widget as templates, but not the shadowed repeat of a used one twice', () => {
    const r = read(pe([table, sheet(7)]))!;
    const free = r.pages.filter((p) => p.role === TEMPLATE_ROLE).flatMap((p) => p.nodes);
    expect(free.map((n) => n.widgetId)).toEqual([0x7801, 0x10000]);
    expect(free.every((n) => n.widgetClass === 0 && n.parentIndex === null && n.styleId === n.widgetId)).toBe(true);
    expect(value(free[1]!, 'backgroundFocus')).toBe(0x66a20000);
  });

  it('a wide value in a property the firmware skips does not cut the list', () => {
    const guid = Array.from({ length: 16 }, (_, i) => i + 1);
    const own = [...sheet(7).slice(0, -SHEET_END.length), ...list(0x1000a, [...box(5, 5, 250, 28), [0x145, guid], [0x14f, 1]]), ...SHEET_END];
    const r = read(pe([table, own]))!;
    const free = r.pages.filter((p) => p.role === TEMPLATE_ROLE);
    expect(free).toHaveLength(1);
    const n = free[0]!.nodes.find((x) => x.styleId === 0x1000a)!;
    expect(n.styles.map((s) => s.property)).toEqual([0x12d, 0x12e, 0x12f, 0x130, 0x145, 0x14f]);
    expect(n.styles[4]!.value).toBe('04030201-0605-0807-090A-0B0C0D0E0F10');
  });

  it('binds a page to the sheet that the code loads, not to the closest one', () => {
    const parts = [sheet(1), table, sheet(2), sheet(3)];
    const near = real(read(pe(parts))!)[0]!;
    expect(value(near.nodes[1]!, 'x')).toBe(2);
    expect(near.nodes[1]!.origin).toMatchObject({ tag: 'inferred', rule: 'nearest-style-sheet' });
    const r = read(pe(parts, (at, start) => [...lea(start, at[1]!), ...lea(start + 7, at[3]!)]))!;
    const page = real(r)[0]!;
    expect(value(page.nodes[1]!, 'x')).toBe(3);
    expect(page.nodes[1]!.origin.tag).toBe('extracted');
    expect(r.boundByCode).toBe(1);
  });

  it('makes one page per resolution', () => {
    const high = [
      ...list(0x7800, box(0, 0, 1920, 1080)), ...list(0x7801, box(14, 0, 200, 40)), ...list(0x7802, box(2, 4, 32, 32)), ...SHEET_END,
    ];
    const low = [
      ...list(0x7800, box(0, 0, 1024, 768)), ...list(0x7801, box(7, 0, 100, 20)), ...list(0x7802, box(1, 2, 16, 16)), ...SHEET_END,
    ];
    const pages = real(read(pe([low, table, high]))!);
    expect(pages.map((p) => [p.id.split('/')[1], value(p.nodes[0]!, 'width'), value(p.nodes[1]!, 'x')])).toEqual([['1920x1080', 1920, 14], ['1024x768', 1024, 7]]);
    expect(pages.map((p) => p.native)).toEqual([{ width: 1920, height: 1080 }, { width: 1024, height: 768 }]);
  });

  it('shows a missing style as an empty node and warns', () => {
    const extra = [...table, ...node({ cls: 0x3e9, parent: 0x7000, widget: 0x7003, style: 0x7fff })];
    const r = read(pe([extra, sheet(7)]))!;
    expect(real(r)[0]!.nodes[3]!.styles).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toContain('layout-style-missing');
  });

  it('a parent number that never occurred leaves the node without a parent', () => {
    const r = read(pe([[...table, ...node({ cls: 0x3e9, parent: 0x9999, widget: 0x7003, style: 0x7802 })], sheet(7)]))!;
    expect(real(r)[0]!.nodes[3]!.parentIndex).toBeNull();
  });

  it('survives truncation and damaged bytes', () => {
    const data = pe([table, sheet(7)]);
    for (let n = 0; n < data.length; n += 13) expect(() => read(data.slice(0, n))).not.toThrow();
    for (let i = 0; i < data.length; i += 3) {
      const d = data.slice();
      d[i] = 0xff;
      expect(() => read(d)).not.toThrow();
    }
  });

  it('returns null for data without tables', () => {
    expect(read(new Uint8Array(0))).toBeNull();
    expect(read(pe([u32(1)]))).toBeNull();
  });
});

describe('property numbers', () => {
  it('maps the Z890 numbers back to the common ones', () => {
    expect([0x12d, 0x152, 0x153, 0x154, 0x158, 0x161, 0x162, 0x173, 0x178, 0x189, 0x202, 0x3e8].map((p) => commonProperty(p, 'b')))
      .toEqual([0x12d, 0x152, null, 0x153, 0x156, 0x15e, null, 0x16f, 0x174, 0x185, null, 0x3e8]);
  });

  it('never maps two numbers to the same common one', () => {
    const seen = new Set<number>();
    for (let p = 0x12d; p <= 0x25d; p++) {
      const c = commonProperty(p, 'b');
      if (c === null) continue;
      if (propertyType(p, 'b') === 'ignored') continue;
      expect(seen.has(c)).toBe(false);
      seen.add(c);
    }
  });

  it('knows the storage types', () => {
    expect([0x12d, 0x12e, 0x12f, 0x130, 0x131, 0x135, 0x174, 0x133].map((p) => propertyType(p, 'a'))).toEqual(['x', 'y', 'w', 'h', 'u32', 'guid', 'u16', 'ignored']);
    expect([0x173, 0x178, 0x158, 0x159, 0x202].map((p) => propertyType(p, 'b'))).toEqual(['guid', 'u16', 'x', 'y', 'i16']);
    expect(propertyType(0x300, 'a')).toBeNull();
  });
});
