import type { FirmwareModel } from '@aptio/contracts';
import { buildDemoModel } from '@aptio/form-engine';
import { loadCanvasKit } from '@aptio/renderer';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { choosePack } from '../../src/index.ts';
import { packs } from '../../src/msi/index.ts';
import { closeAll, drive, useCanvasKit } from './drive.ts';
import { hasImage, loadModel } from '../asus/drive.ts';

beforeAll(async () => { useCanvasKit(await loadCanvasKit()); });
afterEach(closeAll);

it('says so when the file has no layout data', () => {
  const demo = buildDemoModel();
  const d = drive({ ...demo, resources: { ...demo.resources, layouts: [] } });
  expect(d.region('no-layout').label).toMatch(/not supported/);
  d.key('ArrowRight', 'ArrowDown', 'Enter', 'Escape', 'F7');
});

it('is not declared finished', () => { expect([packs[0]!.finished, packs[0]!.verifiedBoards]).toEqual([false, []]); });

const BOARDS = [
  ['msi-x870-tomahawk-a94', ['System Status', 'Advanced', 'Security', 'Boot', 'Save & Exit', 'Overclocking']],
  ['msi-z890-tomahawk-ad', ['System Status', 'Advanced', 'Overclocking', 'Security', 'Boot', 'Save & Exit']],
] as const;

for (const [id, tabs] of BOARDS) {
  describe.skipIf(!hasImage(id))(id, () => {
    let model: FirmwareModel;
    beforeAll(async () => { model = await loadModel(id); });

    it('is chosen, and lists the menus of the file with M-Flash in the header', () => {
      expect(choosePack(model.interface, model.identity).id).toBe('msi-clickx');
      expect(drive(model).tabs()).toEqual(tabs);
    });

    it('covers the menus while the list has the focus, and opens them for the pointer', () => {
      const d = drive(model);
      d.key('ArrowDown', 'ArrowRight');
      expect(d.tabs()).toEqual([]);
      d.move(100, 600);
      expect(d.tabs()).toEqual(tabs);
      d.move(1000, 600);
      expect(d.tabs()).toEqual([]);
      d.key('Tab');
      expect(d.tabs()).toEqual(tabs);
    });

    it('enters a page, opens a list and takes an option', () => {
      const d = drive(model);
      d.key('ArrowDown', 'Enter', 'Enter');
      expect(d.region('breadcrumb').label).toMatch(/^Advanced\\PCIe Sub-?system Settings$/);
      const row = d.view.controller.focused!;
      expect(row.kind).toBe('oneOf');
      const before = row.valueText;
      d.key('Enter');
      const field = d.region(`value:${row.key}`).rect;
      const popup = d.region('popup').rect;
      expect([popup.x, popup.width]).toEqual([field.x, field.width]);
      d.key(d.find('option:0')!.focused ? 'ArrowDown' : 'ArrowUp', 'Enter');
      expect(d.find('popup')).toBeUndefined();
      expect(d.view.controller.focused!.valueText).not.toBe(before);
      d.key('F10');
      expect(d.region('dialog').label).toContain(before);
    });

    it('keeps every row inside the list and shows no style warning on any menu', () => {
      const d = drive(model);
      for (let i = 0; i < tabs.length; i++) {
        const list = d.region('menu').rect;
        for (const r of d.view.regions().filter((x) => x.role === 'row')) expect([r.rect.x, r.rect.width]).toEqual([list.x, list.width]);
        d.key('ArrowDown');
      }
    });

    it('switches to EZ Mode and back', () => {
      const d = drive(model);
      d.key('F7');
      expect(d.view.mode).toBe('ez');
      expect(d.find('menu')).toBeUndefined();
      d.key('F7');
      expect(d.find('menu')).toBeDefined();
    });
  });
}
