import { describe, expect, it } from 'vitest';
import { hasFixture, loadFixture } from '@aptio/test-corpus';
import { applyAmiData, textOf } from '../../src/ami/index.ts';
import type { AmiResult } from '../../src/ami/index.ts';
import { parseFormSets } from '../../src/forms/index.ts';

/** Tabs as extracted from local images. These guard against changes. */
const EXPECTED: Record<string, { tabs: string[]; method: string; vendor: boolean; variants?: string[]; small?: true }> = {
  // Order as in the board's manual
  M7I_3503: { tabs: ['My Favorites', 'Extreme Tweaker', 'Main', 'Advanced', 'Monitor', 'Boot', 'Tool', 'Exit'], method: 'setupdata-order', vendor: false, small: true },
  'gb-x870-tachyon-f10': { tabs: ['Favorites (F11)', 'Tweaker', 'Settings', 'System Info', 'Boot', 'Save & Exit'], method: 'page-list', vendor: true, variants: ['cpu-rpl', 'cpu-phx', 'cpu-stxkrk'] },
  'GB-Z890-TACHYON-F2': { tabs: ['Favorites (F11)', 'Tweaker', 'Settings', 'System Info', 'Boot', 'Save & Exit'], method: 'page-order-list', vendor: true },
  'gb-z790-elite-fp': { tabs: ['Favorites (F11)', 'Tweaker', 'Settings', 'System Info.', 'Boot', 'Save & Exit'], method: 'page-order-list', vendor: true },
  'MAXIMUS-Z890-APEX-3402': { tabs: ['My Favorites', 'Main', 'Extreme Tweaker', 'Advanced', 'Monitor', 'Boot', 'Tool', 'Exit'], method: 'page-list', vendor: false },
  'asrock-x870e-taichi-470': { tabs: ['Main', 'OC Tweaker', 'Advanced', 'Tool', 'H/W Monitor', 'Security', 'Boot', 'Exit'], method: 'page-order-list', vendor: false, variants: ['cpu-rpl', 'cpu-phx', 'cpu-stxkrk'] },
};

for (const [id, want] of Object.entries(EXPECTED)) {
  describe.skipIf(!hasFixture(id))(id, () => {
    let cached: { r: AmiResult; tabs: (string | undefined)[] } | undefined;
    const load = (): NonNullable<typeof cached> => {
      if (cached) return cached;
      const modules = loadFixture(id);
      const p = parseFormSets({ modules });
      const r = applyAmiData({ modules }, p);
      const tabs = r.rootMenu.map((e) => {
        const fs = r.formSets.find((f) => f.id === e.formSetId)!;
        return textOf(fs, p.stringTables, fs.forms.find((f) => f.formId === e.formId)!.titleId);
      });
      return cached = { r, tabs };
    };
    it('finds the tabs', () => {
      const { r, tabs } = load();
      expect(tabs).toEqual(want.tabs);
      expect(r.details.root.method).toBe(want.method);
      expect(r.details.vendorPages !== null).toBe(want.vendor);
      expect(r.level).toBe(3);
    });
    it('pairs every item with its record', () => {
      const { stats } = load().r.details;
      expect(stats.withRecord).toBeGreaterThan(want.small ? 2000 : 5000);
      expect(stats).toMatchObject({ withoutRecord: 0, mismatched: 0 });
    });
    it('gets the same defaults from independent sources', () => {
      const { stats } = load().r.details;
      expect(stats.compared).toBeGreaterThan(want.small ? 1500 : 3000);
      expect(stats.disagree).toBeLessThanOrEqual(3);
      expect(stats.pairs['setupdata/ifr']!.disagree).toBe(0);
    });
    it('finds the processor variants', () => {
      expect(load().r.variants.map((v) => v.id)).toEqual(want.variants ?? []);
    });
  });
}
