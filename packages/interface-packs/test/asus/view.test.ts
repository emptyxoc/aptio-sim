import type { FirmwareModel, LayoutPage } from '@aptio/contracts';
import { buildDemoModel } from '@aptio/form-engine';
import { loadCanvasKit } from '@aptio/renderer';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { choosePack } from '../../src/index.ts';
import { packs } from '../../src/asus/index.ts';
import { colourCode } from '../../src/asus/sheets.ts';
import { Driver, hasImage, loadModel } from './drive.ts';

let ck: unknown;
beforeAll(async () => { ck = await loadCanvasKit(); });
const open: Driver[] = [];
afterEach(() => { for (const d of open.splice(0)) d.dispose(); });
function drive(m: FirmwareModel): Driver {
  const d = new Driver(m, ck);
  open.push(d);
  return d;
}

const GENE = 'asus-m11-gene-1602';
const IMPACT = 'asus-m7-impact-3503';
const B550 = 'asus-b550-plus-3645';
const NEO = 'asus-b850i-neo-1804';
const R6E = 'asus-r6e-4401';

describe('without an ASUS image', () => {
  it('says so when the file has no layout data', () => {
    const d = drive({ ...buildDemoModel(), resources: { ...buildDemoModel().resources, layouts: [] } });
    expect(d.region('no-layout').label).toMatch(/No layout data/);
    d.key('ArrowRight', 'ArrowDown', 'Enter', 'Escape');
  });

  it('reads colour codes in both spellings', () => {
    expect(colourCode('\\x1b[1;33;mNote')).toEqual({ text: 'Note', colour: 0xffffff00 });
    expect(colourCode('\u001b[;44;mNote \u001b[1;45;mmore')).toEqual({ text: 'Note more', colour: 0xffffff00 });
    expect(colourCode('\\x1b[1;33;mNote:\\x1b[0m $SubtitleIcon$more').text).toBe('Note: more');
    expect(colourCode('Plain')).toEqual({ text: 'Plain', colour: null });
  });

  it('is not declared finished', () => {
    for (const p of packs) expect([p.finished, p.verifiedBoards]).toEqual([false, []]);
  });
});

describe.skipIf(!hasImage(GENE))('positions on XI GENE, measured in screenshots', () => {
  let d: Driver;
  let model: FirmwareModel;
  beforeAll(async () => { model = await loadModel(GENE); });

  it('is chosen for the image', () => { expect(choosePack(model.interface, model.identity).id).toBe('asus-z97'); });

  it('places tabs, header, bottom bar, rows and monitor', () => {
    d = drive(model);
    d.tab('Extreme Tweaker');
    const at = (id: string): number[] => { const { x, y, width, height } = d.region(id).rect; return [x, y, width, height]; };
    // hwj-13: tab texts start at 45, 179, 251, 421, 533, 628, 694, 759.
    expect(Array.from({ length: 8 }, (_, i) => at(`tab:${i}`)[0])).toEqual([44, 178, 250, 421, 532, 627, 694, 758]);
    // hwj-13: header icons start at 211, 295, 422, 563, 704, 808.
    const header = d.view.regions().filter((r) => r.id.startsWith('button:') && r.rect.y < 80).map((r) => r.rect.x);
    expect(header).toEqual([208, 293, 420, 560, 702, 806]);
    // hwj-16: 40 pixels from one drop-down to the next.
    const boxes = ['ASUS MultiCore Enhancement', 'SVID Behavior', 'CPU Core Ratio'].map((p) => at(`value:${d.row(p).key}`));
    expect(boxes.map((b) => [b[0], b[2], b[3]])).toEqual(boxes.map(() => [550, 250, 28]));
    expect([boxes[1]![1]! - boxes[0]![1]!, boxes[2]![1]! - boxes[1]![1]!]).toEqual([40, 40]);
    expect(at('monitor:0:0')).toEqual([852, 155, 78, 40]);
  });

  it('places the Boot page line for line', () => {
    d = drive(model);
    d.tab('Boot');
    // hwj-63: boxes at 304-327 and 420-444.
    expect(d.region(`value:${d.row('Boot Option #1').key}`).rect.y + 2).toBe(304);
    expect(d.region(`value:${d.row('AMI Native NVMe Driver Support').key}`).rect.y).toBe(420);
  });

  it('gives the same picture for the same state', () => {
    // System Time on the Main page follows the clock of the PC.
    const main = (at: number): Buffer => {
      vi.useFakeTimers({ toFake: ['Date'], now: at });
      const x = new Driver(model, ck);
      x.tab('Main');
      const png = Buffer.from(x.host.png());
      x.dispose();
      return png;
    };
    try {
      const noon = Date.UTC(2026, 0, 1, 12);
      for (let i = 0; i < 3; i++) expect(main(noon).equals(main(noon))).toBe(true);
      expect(main(noon).equals(main(noon + 1000))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('survives damaged layout data', () => {
    let seed = 7;
    const random = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 12) % n; };
    let menus = 0;
    for (let round = 0; round < 25; round++) {
      // From a few wrong numbers to a third of all.
      const often = 3 + 4 * (25 - round);
      const layouts: LayoutPage[] = model.resources.layouts!.map((p) => (p.role === 'ez' ? p : { ...p, nodes: p.nodes.map((n, i) => (i === 0 || random(4) ? n : {
        ...n, ...(random(often) ? {} : { parent: random(p.nodes.length) }),
        styles: n.styles.map((s) => (random(often) || typeof s.value !== 'number' ? s : { ...s, value: [0, 1, 0xffffffff, 0x7fffffff, -5, Number.NaN][random(6)]! })),
      })) }));
      const x = new Driver({ ...model, resources: { ...model.resources, layouts } }, ck);
      if (x.view.regions().some((r) => r.id === 'menu')) menus++;
      x.key('ArrowDown', 'Enter', 'Escape', 'F10');
      x.dispose();
    }
    // The damage must not simply hide the page.
    expect(menus).toBeGreaterThan(10);
  });
});

describe.skipIf(!hasImage(B550))('the hardware monitor of a B550 board', () => {
  it('shows processor, memory and voltages, without a prediction', async () => {
    const d = drive(await loadModel(B550));
    d.tab('Ai Tweaker');
    const labels = d.view.regions().filter((r) => r.id.startsWith('monitor:')).map((r) => r.label!.split(':')[0]);
    expect(labels).toEqual(['Frequency', 'Temperature', 'BCLK Freq', 'Core Voltage', 'Ratio', 'Frequency', 'Capacity', '+12V', '+5V', '+3.3V']);
  });
});

describe.skipIf(!hasImage(NEO))('the newer design of B850-I Neo', () => {
  it('draws the page of its own three-size layout data', async () => {
    const d = drive(await loadModel(NEO));
    d.tab('Main');
    expect(d.view.regions().find((r) => r.id === 'no-layout')).toBeUndefined();
    // Style 7813 and 7864 in the 1920x1080 sheet: list panel 1472 wide, list at x 40.
    expect(d.region('menu').rect).toMatchObject({ x: 40, y: 112, width: 1432 });
    const tabs = d.view.regions().filter((r) => r.role === 'tab');
    expect(tabs).toHaveLength(8);
    expect(tabs.at(-1)!.rect.x + tabs.at(-1)!.rect.width).toBeLessThan(1472);
    expect(d.view.regions().filter((r) => r.id.startsWith('monitor:')).length).toBeGreaterThan(8);
    for (const r of d.view.regions()) expect(r.label).not.toContain('SubtitleIcon');
    // The scroll bar belongs to the list, not to the monitor beside it.
    d.tab('Ai Tweaker');
    expect(d.region('scroll-bar').rect.x + d.region('scroll-bar').rect.width).toBeLessThanOrEqual(1472);
  }, 60_000);
});

describe.skipIf(!hasImage(R6E))('RAMPAGE VI EXTREME', () => {
  it('takes the tab style of Advanced Mode, not that of EZ Flash', async () => {
    const d = drive(await loadModel(R6E));
    for (const t of d.view.regions().filter((r) => r.role === 'tab')) expect(t.rect.height).toBe(29);
  }, 60_000);
});

describe.each([GENE, IMPACT])('navigation on %s', (id) => {
  const have = hasImage(id);
  let model: FirmwareModel;
  beforeAll(async () => { if (have) model = await loadModel(id); });

  it.skipIf(!have)('keyboard: tabs, option list, value, window', () => {
    const d = drive(model);
    const c = d.view.controller;
    const first = c.tabBar.index;
    d.key('ArrowRight');
    expect(c.tabBar.index).toBe(first + 1);
    d.tab('Extreme Tweaker');
    while (c.focused?.prompt.trim() !== 'ASUS MultiCore Enhancement') d.key('ArrowDown');
    const before = d.row('ASUS MultiCore Enhancement').valueText;
    d.key('Enter');
    expect(d.region('popup').label).toBe('ASUS MultiCore Enhancement');
    d.key('ArrowDown', 'Enter');
    expect(c.overlay).toBeNull();
    const after = d.row('ASUS MultiCore Enhancement').valueText;
    expect(after).not.toBe(before);
    d.key('F10');
    expect(d.region('dialog').label).toMatch(/Save configuration and reset\?/);
    expect(d.region('entry:0').label).toBe(`ASUS MultiCore Enhancement  [${before}]->[${after}]`);
    d.key('ArrowRight', 'Escape');
    expect(c.overlay).toBeNull();
    d.key('F1');
    expect(d.region('dialog').label).toMatch(/F12: Print Screen/);
  });

  it.skipIf(!have)('keyboard: sub page opens on the way back', () => {
    const d = drive(model);
    const c = d.view.controller;
    d.tab('Advanced');
    d.key('Enter');
    expect(c.depth).toBe(1);
    expect(d.region('breadcrumb')).toMatchObject({ focused: true });
    expect(d.region('breadcrumb').label).toMatch(/^Advanced\\/);
    d.key('ArrowDown');
    expect(d.view.crumbFocus).toBe(false);
    d.key('ArrowUp');
    expect(d.view.crumbFocus).toBe(true);
    d.key('Enter');
    expect(c.depth).toBe(0);
    d.key('Enter', 'Escape');
    expect(c.depth).toBe(0);
  });

  it.skipIf(!have)('mouse: tab, option list, sub page, way back', () => {
    const d = drive(model);
    const c = d.view.controller;
    d.click(`tab:${c.tabs.findIndex((t) => t.title === 'Extreme Tweaker')}`);
    const row = d.row('ASUS MultiCore Enhancement');
    d.click(`value:${row.key}`);
    d.click('option:1');
    expect(d.row('ASUS MultiCore Enhancement').valueText).toBe(row.options![1]!.text);
    d.click(`tab:${c.tabs.findIndex((t) => t.title === 'Advanced')}`);
    d.click(`row:${c.rows.find((r) => r.kind === 'ref' && r.prompt)!.key}`);
    expect(c.depth).toBe(1);
    d.click('breadcrumb');
    expect(c.depth).toBe(0);
  });

  it.skipIf(!have)('opens EZ Mode with F7 and the favourites with F3', () => {
    const d = drive(model);
    const page = () => d.view.regions().map((r) => r.id).join();
    const menus = page();
    d.key('F7');
    expect(page()).not.toBe(menus);
    d.key('F7');
    d.key('F3');
    expect(page()).not.toBe(menus);
    expect(d.requests).toEqual([]);
  });

  it.skipIf(!have)('draws every page that the menus reach', () => {
    const d = drive(model);
    const c = d.view.controller;
    const seen = new Set<string>();
    const visit = (depth: number): void => {
      d.frame();
      d.key('End');
      const count = c.rows.length;
      for (let i = 0; i < count && depth < 6; i++) {
        const r = c.rows[i];
        if (r?.kind !== 'ref' || !r.target || !r.selectable || r.grayed) continue;
        const key = JSON.stringify(r.target);
        if (seen.has(key)) continue;
        seen.add(key);
        const from = c.depth;
        c.activate(r);
        if (c.overlay) c.cancel();
        if (c.depth > from) {
          visit(depth + 1);
          while (c.depth > from) c.back();
        }
      }
    };
    c.tabs.forEach((_t, i) => { c.selectTab(i); visit(0); });
    expect(seen.size).toBeGreaterThan(20);
  });
});
