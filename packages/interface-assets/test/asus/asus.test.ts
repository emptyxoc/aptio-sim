import type { InterfaceResources, LayoutNode } from '@aptio/contracts';
import { hasFixture, loadFixture } from '@aptio/test-corpus';
import { describe, expect, it } from 'vitest';
import { AMITSE_GUID, extractAsus, isResFile, parseResFile } from '../../src/asus/index.ts';
import { TEMPLATE_ROLE, extractResources } from '../../src/index.ts';
import { SHEET_END, bmp, bytes, jpeg, list, module, node, pe, png, resFile, u32 } from '../common/synthetic.ts';

const PACK = 'CC5840D2-D8EA-459E-BAF4-349AC710EBBE';
const PACK_BYTES = [0xd2, 0x40, 0x58, 0xcc, 0xea, 0xd8, 0x9e, 0x45, 0xba, 0xf4, 0x34, 0x9a, 0xc7, 0x10, 0xeb, 0xbe];
const pack = resFile([
  { type: 10, name: 0x4000, data: png(9, 8) }, { type: 'BMP', name: 0x221, data: bmp(3, 3) },
  { type: 10, name: 'LOGO', data: jpeg(20, 10) }, { type: 10, name: 5, data: Uint8Array.from([1, 2, 3]) },
]);

describe('resource file', () => {
  it('reads numbers, names and exact sizes', () => {
    const f = parseResFile(pack)!;
    expect(f.complete).toBe(true);
    expect(f.entries.map((e) => [e.type, e.name, e.language])).toEqual([[10, 0x4000, 0x409], ['BMP', 0x221, 0x409], [10, 'LOGO', 0x409], [10, 5, 0x409]]);
  });

  it('keeps complete entries of a truncated pack and never throws', () => {
    for (let n = 0; n < pack.length; n++) {
      const f = parseResFile(pack.subarray(0, n));
      if (f) for (const e of f.entries) expect(e.dataOffset + e.dataSize).toBeLessThanOrEqual(n);
    }
    // The last entry is 36 bytes with padding: cut inside its data, its header and at its start.
    for (const n of [4, 8, 20, 32, 35]) expect(parseResFile(pack.subarray(0, pack.length - n))).toMatchObject({ complete: false });
    expect(parseResFile(pack.subarray(0, pack.length - 36))).toMatchObject({ complete: true });
    expect(parseResFile(Uint8Array.from([...pack, 0, 0, 0, 0]))).toMatchObject({ complete: true });
  });

  it.each([['data size', 0], ['header size', 4]])('refuses a hostile %s', (_what, at) => {
    for (const v of [0, 1, 31, 0x7fffffff, 0xffffffff]) {
      const d = pack.slice();
      d.set(u32(v), 32 + at);
      expect(() => parseResFile(d)).not.toThrow();
    }
  });

  it('does not take other data for a pack', () => {
    expect(isResFile(png(1, 1))).toBe(false);
    expect(isResFile(new Uint8Array(200))).toBe(false);
  });
});

describe('extractAsus', () => {
  const table = [...node({ cls: 0x7d1, parent: 0, widget: 0x7000, style: 0x7800 }), ...node({ cls: 0x3ed, parent: 0x7000, widget: 0x7001, style: 0x7801 })];
  const styles = [
    ...list(0x7800, [[0x12d, 0], [0x12e, 0], [0x12f, 1024], [0x130, 768]]),
    ...list(0x7801, [[0x12f, 9], [0x130, 8], [0x16f, PACK_BYTES], [0x174, 0x4000], [0x131, 0xffb6b5b5]]), ...SHEET_END,
  ];
  const image = [module(PACK, [{ kind: 'raw', data: pack }]), module(AMITSE_GUID, [{ kind: 'pe32', data: pe([table, styles]) }])];

  it('keeps the original picture numbers and unknown entries as vendor data', () => {
    const r = extractAsus(image);
    expect(r.packs).toMatchObject([{ type: 'asus-setup', count: 4 }]);
    expect(r.pictures.map((p) => [p.index, p.format, p.width])).toEqual([[0x4000, 'png', 9], [0x221, 'bmp', 3], [0x10002, 'jpeg', 20], [5, 'vendor', 0]]);
    expect(r.pictures[2]!.name).toBe('LOGO');
  });

  it('links pages, pictures and colours', () => {
    const r = extractAsus(image);
    const page = r.layouts!.find((p) => p.role === 'advanced')!;
    const number = page.nodes[1]!.styles.find((s) => s.name === 'picture')!.value;
    expect(r.pictures.find((p) => p.index === number)).toMatchObject({ width: 9, height: 8 });
    expect(page.nodes[1]!.styles.find((s) => s.name === 'picturePack')!.value).toBe(PACK);
    expect(page.native).toEqual({ width: 1024, height: 768 });
    expect(r.colours).toMatchObject([{ widget: 0x7801, property: 'colour', argb: 0xffb6b5b5 }]);
    expect(r.geometry).toHaveLength(6);
  });

  it('names a picture that the pack lacks and leaves the gap', () => {
    const short = resFile([{ type: 10, name: 1, data: png(1, 1) }]);
    const r = extractAsus([module(PACK, [{ kind: 'raw', data: short }]), image[1]!]);
    expect(r.warnings.filter((w) => w.code === 'layout-picture-missing').map((w) => w.message)).toEqual([expect.stringContaining('Picture 16384')]);
    expect(extractAsus(image).warnings).toEqual([]);
  });

  it('gives two copies of the setup module different page ids', () => {
    const second = { ...image[1]!, id: `${AMITSE_GUID}#1` };
    const ids = extractAsus([...image, second]).layouts!.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('extractResources', () => {
  it('never throws and lists a packed picture once', () => {
    const r = extractResources({ modules: [module(PACK, [{ kind: 'raw', data: pack }]), module(AMITSE_GUID, [{ kind: 'pe32', data: Uint8Array.from(bytes(0x4d, 0x5a)) }])] });
    expect(r.pictures.filter((p) => p.format !== 'vendor')).toHaveLength(3);
    expect(extractResources({ modules: [] })).toMatchObject({ packs: [], pictures: [], warnings: [] });
  });
});

/**
 * Fixture, pictures in the main packs, nodes in pages, native sizes, picture numbers that the layout
 * names although no pack of that image holds them. Read from the images on 24 Dec 2026.
 */
const REAL: { id: string; pictures: number; nodes: number; sizes: string[]; absent?: number[] }[] = [
  { id: 'M7I_3503', pictures: 226, nodes: 585, sizes: ['1024x768'] },
  { id: 'MAXIMUS-VIII-IMPACT-3801', pictures: 266, nodes: 760, sizes: ['1024x768'], absent: [0xa16] },
  { id: 'MAXIMUS-X-APEX-2701', pictures: 267, nodes: 770, sizes: ['1024x768'], absent: [0x951, 0x96f] },
  { id: 'MAXIMUS-Z690-APEX-4601', pictures: 273, nodes: 570, sizes: ['1024x768'] },
  { id: 'MAXIMUS-Z890-APEX-3402', pictures: 412, nodes: 1230, sizes: ['1024x768', '1920x1080'] },
];

describe.each(REAL)('$id', ({ id, pictures, nodes, sizes, absent = [] }) => {
  describe.skipIf(!hasFixture(id))('real image', () => {
    let cached: InterfaceResources | undefined;
    const res = (): InterfaceResources => (cached ??= extractAsus(loadFixture(id)));
    const pages = () => res().layouts!.filter((p) => p.role !== TEMPLATE_ROLE);
    const prop = (n: LayoutNode, name: string): number | string | undefined => n.styles.find((s) => s.name === name)?.value;

    it('unpacks every picture', () => {
      expect(res().pictures).toHaveLength(pictures);
      expect(res().pictures.filter((p) => p.format === 'vendor')).toEqual([]);
      expect(res().warnings.filter((w) => w.severity !== 'info')).toEqual([]);
    });

    it('reads all nodes, with parents before their children', () => {
      expect(pages().reduce((n, p) => n + p.nodes.length, 0)).toBe(nodes);
      for (const p of pages()) for (const n of p.nodes) if (n.parentIndex !== null) expect(n.parentIndex).toBeLessThan(n.index);
    });

    it('names both main screens in the native sizes', () => {
      for (const role of ['advanced', 'ez']) {
        const found = pages().filter((p) => p.role === role && Number(prop(p.nodes[0]!, 'width')) >= 1024);
        expect(new Set(found.map((p) => `${prop(p.nodes[0]!, 'width')}x${prop(p.nodes[0]!, 'height')}`))).toEqual(new Set(sizes));
        for (const p of found) expect(p.native).toEqual({ width: prop(p.nodes[0]!, 'width'), height: prop(p.nodes[0]!, 'height') });
      }
    });

    it('refers only to pictures in the pack, apart from the known gaps, which are reported', () => {
      const have = new Set(res().pictures.map((p) => p.index));
      const used = res().layouts!.flatMap((p) => p.nodes.flatMap((n) => n.styles)).filter((s) => /^(picture|icon|switchPicture)(Focus|Hover|FocusHover|Disabled|\d+)?$/.test(s.name ?? '') && Number(s.value) !== 0);
      expect(used.length).toBeGreaterThan(100);
      expect([...new Set(used.filter((s) => !have.has(Number(s.value))).map((s) => Number(s.value)))]).toEqual(absent);
      expect(res().warnings.filter((w) => w.code === 'layout-picture-missing')).toHaveLength(absent.length);
    });

    it('keeps lists whole that hold the skipped property 0x145', () => {
      const lists = res().layouts!.flatMap((p) => p.nodes).filter((n) => n.styleId === 0x1000a && n.styles.some((x) => x.property === 0x145));
      expect(lists.length).toBeGreaterThan(0);
      for (const n of lists) {
        for (const name of ['x', 'width', 'height', 'font', 'colour']) expect(prop(n, name)).toBeDefined();
        expect(n.styles.at(-1)!.property).toBe(0x14f);
      }
      // The drop-down of the menu rows. Other windows use the same number for a plainer one.
      expect(lists.some((n) => prop(n, 'fieldBorderFocus') === 0xffff0037)).toBe(true);
    });
  });
});
