import { loadCanvasKit } from '@aptio/renderer';
import type { FirmwareModel } from '@aptio/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { choosePack } from '../../src/index.ts';
import { hasImage, loadModel } from '../asus/drive.ts';
import { checkBoards } from '../boards/check.ts';
import { drive } from '../shared/drive.ts';

const R3E = 'asus-r3e-1502-legacy';
const M5A = 'asus-m5a78l-m-lx3-1401';
const RX = 'asus-rampage-extreme-1301';

checkBoards([
  [R3E, 'amibios8', 'Extreme Tweaker|Main|Advanced|Power|Boot|Tools|Exit'],
  [M5A, 'amibios8', 'Main|Advanced|Power|Boot|Tools|Exit'],
  [RX, 'amibios8', 'Extreme Tweaker|Main|Advanced|Power|Boot|Tools|Exit'],
]);

describe.skipIf(!hasImage(R3E))('setup of a Rampage III Extreme', () => {
  let model: FirmwareModel;
  let ck: unknown;
  beforeAll(async () => { [model, ck] = await Promise.all([loadModel(R3E), loadCanvasKit()]); }, 60_000);
  const start = () => drive(model, choosePack(model.interface, model.identity), ck);
  type Setup = ReturnType<typeof start>;
  const rows = (d: Setup): string[] => d.labels('row:').map((l) => l!.trim());
  /** The bracket or text beside a row. */
  const value = (d: Setup, name: string): string | undefined => {
    const row = d.view.regions().find((r) => r.id.startsWith('row:') && r.label!.trim().startsWith(name));
    return d.find(`value:${row?.rowKey}`)?.label;
  };
  const goTo = (d: Setup, name: string): void => {
    d.key('Home');
    for (let i = 0; i < 80; i++) {
      if (d.view.regions().find((r) => r.id.startsWith('row:') && r.focused)?.label?.trim().startsWith(name)) return;
      d.key('ArrowDown');
    }
    throw new Error(`No row "${name}".`);
  };

  it('fills the lines that the setup makes at start-up', () => {
    const d = start();
    expect(value(d, 'Target CPU Frequency')).toBe('3333MHz');
    expect(value(d, 'Target DRAM Frequency')).toBe('1600MHz');
    expect(value(d, 'CPU Ratio Status')).toBe('(Min:12, Max:25)');
    d.key('ArrowRight');
    expect(value(d, 'Language')).toBe('[English]');
    expect(value(d, 'SATA 1')).toMatch(/^\[Samsung SSD 840/);
    expect(value(d, 'SATA 6')).toBe('[Not Detected]');
    expect(rows(d).filter((l) => l.startsWith('SATA 5'))).toHaveLength(1);
    d.dispose();
  });
  it('shows the memory profile only with X.M.P.', () => {
    const d = start();
    expect(rows(d)).not.toContain('eXtreme Memory Profile');
    goTo(d, 'Ai Overclock Tuner');
    d.key('Enter');
    expect(d.labels('option:')).toEqual(['Manual', 'Auto', 'X.M.P.', 'CPU Level Up', 'ROG Memory Profile']);
    d.key('ArrowDown', 'Enter');
    expect(value(d, 'Ai Overclock Tuner')).toBe('[X.M.P.]');
    expect(rows(d)).toContain('eXtreme Memory Profile');
    d.dispose();
  });
  it('stands where the real board draws it', () => {
    // Read off a photo of this board (version 0238), in cells of 8x19.
    const d = start();
    const x0 = d.region('screen').rect.x;
    const y0 = d.region('screen').rect.y;
    const cell = (id: string): number[] => { const r = d.region(id).rect; return [(r.x - x0) / 8, (r.y - y0) / 19]; };
    expect(cell('tab:1')).toEqual([19, 1]);
    expect(cell('help')).toEqual([56, 3]);
    expect(cell('legend:0')).toEqual([55, 15]);
    d.key('F10');
    const box = d.region('dialog').rect;
    expect([box.width / 8, box.height / 19, (box.y - y0) / 19]).toEqual([46, 7, 9]);
    d.dispose();
  });
  it('swaps two drives of the boot order', () => {
    const d = start();
    d.key('ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter');
    expect(value(d, '1st Boot Device')).toMatch(/^\[SATA:PM-/);
    d.key('Enter');
    expect(d.labels('option:')).toHaveLength(3);
    d.key('ArrowDown', 'Enter');
    expect(value(d, '1st Boot Device')).toMatch(/^\[CDROM:/);
    expect(value(d, '2nd Boot Device')).toMatch(/^\[SATA:PM-/);
    d.dispose();
  });
  it('asks in the words of the file before it saves', () => {
    const d = start();
    d.key('F10');
    expect(d.labels('button:')).toEqual(['[Ok]', '[Cancel]']);
    d.key('ArrowRight', 'Enter');
    expect(d.requests).toEqual([]);
    d.key('F1');
    expect(d.region('dialog').label).toBe('General Help');
    d.key('Escape');
    expect(d.find('dialog')).toBeUndefined();
    d.dispose();
  });
  it('goes through every page without a leftover code or an empty bracket', () => {
    const d = start();
    const seen = new Set<string>();
    const bad: string[] = [];
    const walk = (depth: number): void => {
      const look = (): void => { for (const r of d.view.regions()) if (/^(?:row|value):/.test(r.id) && /\$[AE]\w\w|\[\s*\]|\[\?\]|undefined|NaN/.test(r.label ?? '')) bad.push(`${d.find(`row:${r.rowKey}`)?.label?.trim()} ${r.label}`); };
      d.key('Home');
      look();
      for (let i = 0; i < 90; i++) {
        const at = d.view.regions().find((r) => r.id.startsWith('row:') && r.focused);
        if (!at?.rowKey || seen.has(`${depth}:${at.rowKey}`)) break;
        seen.add(`${depth}:${at.rowKey}`);
        const target = model.formSets[0]!.forms.flatMap((f) => f.items).find((x) => x.key === at.rowKey);
        if (target?.kind === 'ref' && depth < 4) { d.key('Enter'); walk(depth + 1); d.key('Escape'); }
        d.key('ArrowDown');
        look();
      }
    };
    for (let tab = 0; tab < model.rootMenu.length; tab++) { walk(0); d.key('ArrowRight'); }
    // The name of a profile starts empty.
    expect([...new Set(bad)]).toEqual(['Name : []']);
    expect(seen.size).toBeGreaterThan(280);
    d.dispose();
  }, 60_000);
});

describe.skipIf(!hasImage(RX))('setup of a Rampage Extreme', () => {
  it('shows the lines of a board with a front side bus', async () => {
    const [model, ck] = await Promise.all([loadModel(RX), loadCanvasKit()]);
    const d = drive(model, choosePack(model.interface, model.identity), ck);
    const row = (name: string) => d.view.regions().find((r) => r.id.startsWith('row:') && r.label!.trim().startsWith(name));
    const value = (name: string): string | undefined => d.find(`value:${row(name)?.rowKey}`)?.label;
    const goTo = (name: string): void => {
      d.key('Home');
      for (let i = 0; i < 80 && !row(name)?.focused; i++) d.key('ArrowDown');
      expect(row(name)?.focused).toBe(true);
    };
    expect(value('2nd Information')).toBe('8-3-5-4-6-4-6');
    expect(row('FSB Frequency')).toBeUndefined();
    goTo('Ai Overclock Tuner');
    d.key('Enter', 'Home', 'Enter');
    expect(value('Ai Overclock Tuner')).toBe('[Manual]');
    expect(value('FSB Frequency')).toBe('[333]');
    expect(row('You can OC based on')).toBeDefined();
    goTo('Ai Transaction Booster');
    expect(row('Pull-In of CHA PH1')).toBeUndefined();
    d.key('Home', 'ArrowRight');
    goTo('System Information');
    d.key('Enter');
    expect(value('Type')).toBe('Intel(R) Core(TM)2 Quad CPU Q9650 @');
    d.dispose();
  }, 60_000);
});
