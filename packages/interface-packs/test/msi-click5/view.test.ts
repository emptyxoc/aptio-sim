import type { FirmwareModel, PackView } from '@aptio/contracts';
import { buildDemoModel } from '@aptio/form-engine';
import { loadCanvasKit } from '@aptio/renderer';
import type { SetupController } from '@aptio/renderer';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { choosePack } from '../../src/index.ts';
import { packs } from '../../src/msi-click5/index.ts';
import { hasImage, loadModel } from '../asus/drive.ts';
import { drive as driveAny } from '../shared/drive.ts';

let ck: unknown;
beforeAll(async () => { ck = await loadCanvasKit(); });
const open: { dispose(): void }[] = [];
afterEach(() => { for (const d of open.splice(0)) d.dispose(); });
const drive = (model: FirmwareModel) => { const d = driveAny<PackView & { controller: SetupController }>(model, packs.find((p) => p.family === model.interface.family) ?? packs[0]!, ck); open.push(d); return d; };

it('shows a board without the known tables as text', () => {
  const d = drive(buildDemoModel());
  expect(d.labels('tab:').length).toBeGreaterThan(0);
  expect(d.find('board')).toBeUndefined();
  expect(d.find('path')).toBeUndefined();
});

it('is not declared finished', () => { expect(packs.map((p) => [p.finished, p.verifiedBoards])).toEqual([[false, []], [false, []]]); });

/** Every row, value and button stays on the screen. */
function onScreen(d: ReturnType<typeof drive>): string[] {
  return d.view.regions().filter((r) => r.rect.x < 0 || r.rect.y < 0 || r.rect.x + r.rect.width > d.size.width || r.rect.y + r.rect.height > d.size.height).map((r) => r.id);
}

/** Opens the list of the first item with options and takes the next one. */
function change(d: ReturnType<typeof drive>): void {
  const c = d.view.controller;
  d.key('Home');
  for (let i = 0; i < 60 && (c.focused?.kind !== 'oneOf' || !c.canEdit(c.focused) || /language/i.test(c.focused.prompt)); i++) d.key('ArrowDown');
  const { key, valueText } = c.focused!;
  d.key('Enter');
  expect(d.region('dialog')).toBeDefined();
  expect(onScreen(d)).toEqual([]);
  const at = c.overlay?.kind === 'options' ? c.overlay.popup.list.index : 0;
  d.key(at === 0 ? 'ArrowDown' : 'ArrowUp', 'Enter');
  expect(d.find('dialog')).toBeUndefined();
  expect(c.rows.find((r) => r.key === key)?.valueText).not.toBe(valueText);
}

for (const id of ['msi-z790-a-aj', 'msi-b650-tomahawk-r3', 'msi-z490-edge-f1', 'msi-b450-tomahawk-max-m5']) {
  describe.skipIf(!hasImage(id))(id, () => {
    let model: FirmwareModel;
    beforeAll(async () => { model = await loadModel(id); });

    it('starts with six tiles around the board', () => {
      expect(choosePack(model.interface, model.identity).id).toBe('msi-click5');
      const d = drive(model);
      expect(d.region('board')).toBeDefined();
      expect(d.view.regions().filter((r) => r.role === 'tab').map((r) => r.label).slice(0, 4)).toEqual(['Settings', 'OC', 'M-Flash', 'OC Profile']);
      expect(d.labels('info:').length).toBeGreaterThanOrEqual(8);
      expect(d.region('button:0').label).toBe('Exit');
      expect(onScreen(d)).toEqual([]);
    });

    it('opens a menu, changes an item and goes back to the first page', () => {
      const d = drive(model);
      d.key('ArrowRight', 'ArrowRight', 'ArrowLeft', 'Enter');
      expect(d.find('board')).toBeUndefined();
      expect(d.region('path').label).toMatch(/^Overclocking/i);
      expect(d.labels('legend:').length).toBe(5);
      change(d);
      expect(onScreen(d)).toEqual([]);
      d.key('Escape');
      expect(d.region('board')).toBeDefined();
    });
  });
}

describe.skipIf(!hasImage('msi-z87-g45-gaming-19'))('msi-z87-g45-gaming-19', () => {
  let model: FirmwareModel;
  beforeAll(async () => { model = await loadModel('msi-z87-g45-gaming-19'); });

  it('has the header of Click BIOS 4', () => {
    expect(choosePack(model.interface, model.identity).id).toBe('msi-gse');
    const d = drive(model);
    expect(d.region('board-name').label).toBe('Z87-G45 GAMING');
    expect(d.region('clock').label).toMatch(/^\d\d:\d\d$/);
    expect(d.labels('temperature:')).toEqual([expect.stringMatching(/^\d+ ℃$/), expect.stringMatching(/^\d+ ℃$/)]);
    expect(d.labels('info:')).toContainEqual(expect.stringMatching(/^Current CPU Frequency \d\.\d\d GHz \(\d+ x 100\.00 MHz\)$/));
    expect(d.labels('info:')).toContain('Version E7821IMS V1.9');
    expect(onScreen(d)).toEqual([]);
  });

  it('shows the boot order that the file keeps hidden, as icons and as a list', () => {
    const d = drive(model);
    expect(d.view.regions().filter((r) => /^boot:\d+$/.test(r.id))).toHaveLength(13);
    const c = d.view.controller;
    const goTo = (prompt: string): void => { for (let i = 0; i < 60 && c.focused?.prompt !== prompt; i++) d.key('ArrowDown'); };
    d.key('Enter');
    goTo('Boot');
    d.key('Enter');
    const rows = c.rows.filter((r) => /^Boot Option #\d+$/.test(r.prompt));
    expect(rows.map((r) => r.prompt)).toEqual(Array.from({ length: 13 }, (_, i) => `Boot Option #${i + 1}`));
    expect(rows.every((r) => r.origin.tag === 'inferred')).toBe(true);
    expect(rows[0]!.valueText).toBe('UEFI Hard Disk');
    expect(d.labels('legend:')).toHaveLength(5);
    // An option of a prepared row can be taken too.
    goTo('Boot Option #1');
    d.key('Enter', 'ArrowDown', 'Enter');
    expect(c.rows.find((r) => r.prompt === 'Boot Option #1')!.valueText).not.toBe('UEFI Hard Disk');
  });

  it('changes an item', () => { const d = drive(model); d.key('ArrowDown', 'Enter'); change(d); });
});

describe.skipIf(!hasImage('msi-b450-tomahawk-jb'))('msi-b450-tomahawk-jb', () => {
  let model: FirmwareModel;
  beforeAll(async () => { model = await loadModel('msi-b450-tomahawk-jb'); });

  it('names the seven tabs as the program does, and starts on the first', () => {
    const d = drive(model);
    expect(d.labels('tab:')).toEqual(['System Status', 'Advanced', 'Overclocking', 'M-Flash', 'Security', 'Boot', 'Save & Exit']);
    expect(d.region('path').label).toBe('System Status');
    expect(d.region('tab:6').rect).toEqual({ x: 47, y: 52, width: 114, height: 88 });
    expect(d.region('version').label).toBe('Ver. 2.22.1282 Copyright (C) 2026 American Megatrends International, LLC.');
    expect(d.labels('legend:')[1]).toBe('Enter: Select');
    expect(onScreen(d)).toEqual([]);
  });

  it('moves over the tabs in both directions, by key and by mouse', () => {
    const d = drive(model);
    d.key('ArrowLeft');
    expect(d.region('path').label).toBe('Save & Exit');
    d.key('ArrowRight', 'ArrowRight');
    expect(d.region('path').label).toBe('Advanced');
    d.click('tab:2');
    expect(d.region('path').label).toBe('Overclocking');
  });

  it('has a Back button in submenus only', () => {
    const d = drive(model);
    d.key('ArrowRight');
    expect(d.find('back')).toBeUndefined();
    d.key('Enter');
    expect(d.region('path').label).toBe('Advanced\\PCIe/PCI Subsystem Settings');
    d.click('back');
    expect(d.region('path').label).toBe('Advanced');
  });

  it('changes an item and asks before it closes', () => {
    const d = drive(model);
    d.key('ArrowRight', 'ArrowRight');
    change(d);
    d.click('close');
    expect(d.region('dialog')).toBeDefined();
  });
});
