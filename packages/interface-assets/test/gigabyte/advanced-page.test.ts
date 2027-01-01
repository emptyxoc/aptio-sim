import { describe, expect, it } from 'vitest';
import { hasFixture, loadFixture } from '@aptio/test-corpus';
import type { FirmwareModule, InterfaceResources } from '@aptio/contracts';
import { advancedPage, extractGigabyte, NUMBER_TEXT_PAGE, PANEL_PAGE } from '../../src/gigabyte/index.ts';
import { looksLikeWindowLibrary } from '../../src/gigabyte/page-layout.ts';
import { module, pe, u32 } from '../common/synthetic.ts';

const LIBRARY = '3B87CD35-0D65-415E-8B35-0DDADA13F30E';
const AORUS = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';
const AORUS_BR = '7A2C9F5E-3B4A-4D8E-B1C6-2F9D0A7E5C3B';

const pageRecords = (r: InterfaceResources, theme: string): Map<string, number> => new Map([
  ...r.geometry.filter((g) => g.page === advancedPage(theme)).map((g): [string, number] => [`${g.widget}.${g.property}`, Number(g.value)]),
  ...r.colours.filter((c) => c.theme === theme && c.widget !== 'theme').map((c): [string, number] => [`${c.widget}.${c.property}`, c.argb]),
]);
const hasPage = (r: InterfaceResources): boolean => r.geometry.some((g) => g.page?.endsWith('/advanced'));

describe('Gigabyte page layout, artificial data', () => {
  it('is silent without themes and without a window library', () => {
    const r = extractGigabyte([module('A', [{ kind: 'pe32', data: pe([[1, 2, 3]]) }])]);
    expect(r.warnings).toEqual([]);
    expect(r.geometry).toEqual([]);
  });

  it('gives a warning and no numbers for a library of another build', () => {
    const data = pe([[...u32(0xa100c900), ...u32(0xa100cd00)]]);
    expect(looksLikeWindowLibrary(data)).toBe(true);
    const r = extractGigabyte([module('A', [{ kind: 'pe32', data }])]);
    expect(r.warnings.map((w) => w.code)).toEqual(['gigabyte-layout']);
    expect(r.geometry).toEqual([]);
    expect(r.colours).toEqual([]);
  });
});

for (const [id, themes, preferred] of [
  ['gb-x870-tachyon-f10', 3, AORUS_BR], ['gb-x870-elite-f13g', 3, AORUS], ['GB-Z890-TACHYON-F2', 2, AORUS_BR],
] as const) {
  describe.skipIf(!hasFixture(id))(`Gigabyte page layout, ${id}`, () => {
    const load = (): InterfaceResources => extractGigabyte(loadFixture(id));

    it('reads a complete page for every theme', () => {
      const r = load();
      expect(r.warnings).toEqual([]);
      expect(r.themes).toHaveLength(themes);
      for (const t of r.themes) {
        const page = pageRecords(r, t.id);
        expect(page.size).toBe(107);
        expect(page.get('page.earlierTheme')).toBe(0);
        expect(page.get('page.defaultTheme')).toBe(t.id === preferred ? 1 : 0);
        expect(Object.fromEntries(page)).toMatchObject({
          'item-list.x': 45, 'item-list.y': 202, 'item-list.width': 1355, 'item-list.height': 708,
          'info-panel.x': 1402, 'info-panel.width': 472, 'help.y': 910, 'help.height': 140,
          'tab-bar.x': 40, 'tab-bar.y': 120, 'row.height': 32, 'row.labelX': 36, 'row.valueX': 720, 'clock.right': 1752,
        });
      }
      const light = pageRecords(r, AORUS_BR);
      expect(light.get('row.text')).toBe(0xff27272a);
      expect(light.get('row.state:5:fill')).toBe(0x2e000000);
      expect(light.get('tab.state:6:text')).toBe(0xff27272a);
    });

    it('leaves theme code alone when told to, and says what is missing', () => {
      const r = extractGigabyte(loadFixture(id), { interpretThemeCode: false });
      expect(r.warnings.map((w) => w.code)).toEqual(['gigabyte-theme-code']);
      const page = pageRecords(r, AORUS_BR);
      expect(page.get('row.height')).toBe(32);
      expect([...page.keys()].filter((k) => k.includes('state:'))).toEqual([]);
    });

    it('refers only to pictures the theme has', () => {
      const r = load();
      for (const t of r.themes) {
        const meta = r.packs.find((p) => p.meta?.['theme'] === t.id)!.meta!;
        const used = r.geometry.filter((g) => g.page === advancedPage(t.id) && /picture$/i.test(String(g.property)));
        expect(used.map((g) => g.widget)).toEqual(expect.arrayContaining(['background', 'logo', 'row', 'icon:A0001001']));
        for (const g of used) expect(meta[`res:${Number(g.value).toString(16).toUpperCase().padStart(4, '0')}`], `${g.widget}.${g.property}`).toBeGreaterThan(0);
      }
    });

    it('reads the form of the information panel and how numbers are written', () => {
      const { geometry } = load();
      expect(geometry.filter((g) => g.page === PANEL_PAGE).map((g) => g.value)).toEqual([id.includes('X870') || id.includes('x870') ? 0x2a27 : 0x2cc4]);
      const texts = geometry.filter((g) => g.page === NUMBER_TEXT_PAGE);
      const count = (property: string): number => new Set(texts.filter((g) => g.property === property).map((g) => g.widget)).size;
      expect(count('zeroIsAuto')).toBeGreaterThan(20);
      expect(count('zeroIsAuto')).toBeGreaterThan(count('oneIsNormal'));
      expect(count('listed')).toBeGreaterThan(70);
      expect(count('steps')).toBeGreaterThan(20);
      expect(texts.find((g) => g.widget === 'graphics-clock')?.text).toBe(/x870/i.test(id) ? '400,4500' : undefined);
      expect(texts.length).toBeLessThan(1200);
    });

    it('gives every record a place in a module of the image', () => {
      const modules = new Map(loadFixture(id).map((m) => [m.guid, m]));
      const r = load();
      for (const g of [...r.geometry, ...r.colours]) {
        const size = Math.max(...modules.get(g.origin.moduleGuid!)!.sections.map((s) => s.data.length));
        expect(g.origin.offset).toBeLessThan(size);
      }
      const guessed = r.geometry.filter((g) => g.origin.tag === 'inferred');
      expect(new Set(guessed.map((g) => `${g.widget}.${g.property}`))).toEqual(new Set(['row.textY']));
    });
  });
}

const HOSTILE = 'gb-x870-tachyon-f10';
describe.skipIf(!hasFixture(HOSTILE))('Gigabyte page layout, damaged files', () => {
  /** The library, damaged by `change`, with one intact theme. */
  const run = (change: (d: Uint8Array) => Uint8Array, guid = LIBRARY): InterfaceResources => {
    const pick = loadFixture(HOSTILE).filter((m) => m.guid === LIBRARY || m.guid === AORUS_BR);
    return extractGigabyte(pick.map((m): FirmwareModule => (m.guid === guid
      ? { ...m, sections: m.sections.map((s) => (s.kind === 'pe32' ? { ...s, data: change(s.data) } : s)) } : m)));
  };

  it('takes no layout from a cut library', () => {
    for (const share of [0.01, 0.2, 0.5, 0.8]) {
      const r = run((d) => d.slice(0, Math.floor(d.length * share)));
      expect(hasPage(r)).toBe(false);
      expect(r.warnings.some((w) => w.code === 'gigabyte-layout')).toBe(true);
    }
  });

  it('takes no layout when the theme lost its style function', () => {
    const r = run((d) => {
      const out = d.slice();
      const name = [0x54, 0x48, 0x4d, 0x45];
      const at = out.findIndex((_, i) => name.every((b, k) => out[i + k] === b) && out[i - 1] === 0 && out[i + 0x1c] !== 0);
      out.fill(0, at - 0x44 + 0x98, at - 0x44 + 0xa0);
      return out;
    }, AORUS_BR);
    expect(hasPage(r)).toBe(false);
    expect(r.warnings.map((w) => w.message).join()).toContain('theme style');
  });

  it.each([1, 2, 3])('survives random damage, run %i', (seed) => {
    let x = seed * 7919;
    const random = (n: number): number => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return Math.floor((x / 2 ** 32) * n); };
    for (let round = 0; round < 8; round++) {
      for (const guid of [LIBRARY, AORUS_BR]) {
        const t0 = performance.now();
        const r = run((d) => {
          const out = d.slice();
          // Code and tables sit in front of the pictures.
          const span = Math.min(out.length, 0x80000);
          for (let i = 0; i < 40 * 4 ** (round % 4); i++) out[random(span)] = random(256);
          return out;
        }, guid);
        expect(performance.now() - t0).toBeLessThan(5000);
        // Either the full set or nothing.
        const n = pageRecords(r, AORUS_BR).size;
        if (n !== 0) expect(n).toBeGreaterThan(80);
      }
    }
  });
});
