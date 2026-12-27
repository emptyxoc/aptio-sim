import type { FirmwareModel } from '@aptio/contracts';
import { buildDemoModel } from '@aptio/form-engine';
import { loadCanvasKit } from '@aptio/renderer';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { packs } from '../../src/asrock/index.ts';
import { textParts } from '../../src/asrock/profile.ts';
import type { AsrockView } from '../../src/asrock/view.ts';
import { choosePack } from '../../src/index.ts';
import { hasImage, loadModel } from '../asus/drive.ts';
import { drive as driveAny } from '../shared/drive.ts';

let ck: unknown;
beforeAll(async () => { ck = await loadCanvasKit(); });
const open: { dispose(): void }[] = [];
afterEach(() => { for (const d of open.splice(0)) d.dispose(); });
const drive = (model: FirmwareModel, size = 0) => { const d = driveAny<AsrockView>(model, packs[0]!, ck, size); open.push(d); return d; };

it('says so when the file has no style table', () => {
  const d = drive(buildDemoModel());
  expect(d.region('no-layout').label).toMatch(/No page layout/);
  d.key('ArrowRight', 'ArrowDown', 'Enter', 'Escape', 'F5');
});

it('splits a name at the position codes', () => {
  expect(textParts('CPU Voltage\x1b{p200#1.100V').map((p) => [p.text, p.x])).toEqual([['CPU Voltage', null], ['1.100V', 200]]);
});

it('is not declared finished', () => { expect([packs[0]!.finished, packs[0]!.verifiedBoards]).toEqual([false, []]); });

for (const id of ['asrock-z97-ocf-112d', 'asrock-z270-extreme4-270', 'asrock-z790-prors-1903', 'asrock-z890-taichi-340', 'asrock-b650m-prors-460', 'asrock-x870e-taichi-470']) {
  describe.skipIf(!hasImage(id))(id, () => {
    let model: FirmwareModel;
    beforeAll(async () => { model = await loadModel(id); });

    it('is chosen and has its layout in the file, in both sizes', () => {
      expect(choosePack(model.interface, model.identity).id).toBe('asrock-advanced');
      for (const size of [0, 1]) {
        const d = drive(model, size);
        expect(d.find('no-layout')).toBeUndefined();
        const tabs = d.view.regions().filter((r) => r.id.startsWith('tab:'));
        expect(tabs[0]!.label).toBe('Main');
        expect(tabs.length).toBeLessThanOrEqual(8);
        expect(tabs.at(-1)!.rect.x + tabs.at(-1)!.rect.width).toBeLessThanOrEqual(d.size.width);
      }
    });

    it('draws no unread code of the texts, opens a submenu and takes an option', () => {
      const d = drive(model);
      const c = d.view.controller;
      for (let i = 0; i < c.tabs.length; i++) {
        for (const r of d.view.regions()) expect(r.label ?? '', r.id).not.toMatch(/\x1b|ASRGUID/);
        d.key('ArrowRight');
      }
      c.selectTab(1);
      const link = c.rows.findIndex((r) => r.kind === 'ref' && r.selectable && !r.grayed && r.target && !c.opensNothing(r));
      c.focus(link);
      d.key('Enter');
      expect(c.depth).toBe(1);
      d.click('back');
      expect(c.depth).toBe(0);
    });
  });
}

describe.skipIf(!hasImage('asrock-z97-ocf-112d'))('Z97 menus', () => {
  it('leaves out the ninth menu, which the style table has no picture for', async () => {
    const model = await loadModel('asrock-z97-ocf-112d');
    const d = drive(model);
    expect(d.session.tabs().map((t) => t.title.trim())).toContain('Chipset');
    expect(d.labels('tab:')).not.toContain('Chipset');
  });
});
