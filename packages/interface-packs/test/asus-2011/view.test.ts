import type { FirmwareModel } from '@aptio/contracts';
import { buildDemoModel } from '@aptio/form-engine';
import { loadCanvasKit } from '@aptio/renderer';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { packs } from '../../src/asus-2011/index.ts';
import type { Asus2011View } from '../../src/asus-2011/view.ts';
import { choosePack } from '../../src/index.ts';
import { hasImage, loadModel } from '../asus/drive.ts';
import { drive as driveAny } from '../shared/drive.ts';

let ck: unknown;
beforeAll(async () => { ck = await loadCanvasKit(); });
const open: { dispose(): void }[] = [];
afterEach(() => { for (const d of open.splice(0)) d.dispose(); });
const drive = (model: FirmwareModel) => { const d = driveAny<Asus2011View>(model, packs[0]!, ck); open.push(d); return d; };

it('shows a board without the known pictures as text', () => {
  const d = drive(buildDemoModel());
  expect(d.find('exit')).toBeUndefined();
  expect(d.labels('tab:').length).toBeGreaterThan(0);
});

it('is not declared finished', () => { expect([packs[0]!.finished, packs[0]!.verifiedBoards]).toEqual([false, []]); });

const ROG = ['My Favorites', 'Extreme Tweaker', 'Main', 'Advanced', 'Monitor', 'Boot'];
const BOARDS = [
  { id: 'asus-r4be-0801', first: ROG, second: ['Tool'], open: 1, last: 'F12: Print Screen', year: 2013 },
  { id: 'asus-r4e-4901', first: ROG, second: ['Tool'], open: 1, last: 'F12: Print Screen', year: 2013 },
  { id: 'asus-p8z68v-3603', first: ['Main', 'Ai Tweaker', 'Advanced', 'Monitor', 'Boot', 'Tool'], second: null, open: 0, last: 'F12: Print Screen', year: 2011 },
] as const;

for (const board of BOARDS) {
  describe.skipIf(!hasImage(board.id))(board.id, () => {
    let model: FirmwareModel;
    beforeAll(async () => { model = await loadModel(board.id); });

    it('is chosen, and shows the texts of the file', () => {
      expect(choosePack(model.interface, model.identity).id).toBe('asus-ezsetup');
      const d = drive(model);
      expect(d.labels('tab:')).toEqual(board.first);
      expect(d.region(`tab:${board.open}`).focused).toBe(true);
      expect(d.region('exit').label).toBe('Exit');
      expect(d.region('version').label).toBe(`Version 2.10.1208. Copyright (C) ${board.year} American Megatrends, Inc.`);
      expect(d.labels('legend:').at(-1)).toBe(board.last);
    });

    it('has a second page of tabs only where they do not fit', () => {
      const d = drive(model);
      for (let i = board.open; i < 6; i++) d.key('ArrowRight');
      expect(d.labels('tab:')).toEqual(board.second ?? board.first);
      expect(d.labels('tab-page:').length).toBe(board.second ? 2 : 0);
    });

    it('opens a list, takes an option and marks nothing outside the page', () => {
      const d = drive(model);
      const c = d.view.controller;
      c.selectTab(c.tabs.findIndex((t) => t.formId === 0x405));
      d.key('Home');
      while (c.focused?.kind !== 'oneOf') d.key('ArrowDown');
      const { key, valueText } = c.focused;
      d.click(`value:${key}`);
      expect(c.overlay?.kind).toBe('options');
      d.key('ArrowDown', 'Enter');
      expect(c.overlay).toBeNull();
      expect(c.rows.find((r) => r.key === key)!.valueText).not.toBe(valueText);
      for (const r of d.view.regions()) expect(r.rect.x >= 0 && r.rect.y >= 0 && r.rect.x + r.rect.width <= 1024 && r.rect.y + r.rect.height <= 768, r.id).toBe(true);
    });

    it('shows the Exit menu as a window with the rows of its page', () => {
      const d = drive(model);
      d.key('Escape');
      const names = d.labels('exit:');
      expect(names).toEqual(['Load Optimized Defaults', 'Save Changes & Reset', 'Discard Changes & Exit', 'ASUS EZ Mode', 'Launch EFI Shell from filesystem device']);
      d.key('ArrowUp');
      expect(d.region('exit:5').focused).toBe(true);
      d.key('Escape');
      expect(d.labels('exit:')).toEqual([]);
      d.click('exit');
      d.key('ArrowDown', 'Enter');
      expect(d.view.controller.overlay?.kind).toBe('save');
    });

    it('opens a submenu and comes back', () => {
      const d = drive(model);
      const c = d.view.controller;
      c.selectTab(c.tabs.findIndex((t) => t.formId === 0x405));
      c.focus(c.rows.findIndex((r) => r.prompt.trim() === 'DRAM Timing Control'));
      d.key('Enter');
      expect(d.region('path').label).toMatch(/Tweaker\\ DRAM Timing Control >$/);
      d.click('back');
      expect(c.depth).toBe(0);
      expect(d.find('path')).toBeUndefined();
    });
  });
}
