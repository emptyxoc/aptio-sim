import type { FirmwareModel } from '@aptio/contracts';
import { loadCanvasKit } from '@aptio/renderer';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { hasImage, loadModel } from '../asus/drive.ts';
import { closeAll, drive, useCanvasKit } from './drive.ts';

beforeAll(async () => { useCanvasKit(await loadCanvasKit()); });
afterEach(closeAll);

for (const id of ['msi-x870-tomahawk-a94', 'msi-z890-tomahawk-ad']) {
  describe.skipIf(!hasImage(id))(`${id}: windows`, () => {
    let model: FirmwareModel;
    beforeAll(async () => { model = await loadModel(id); });

    it('Hardware Monitor changes a fan point, and C takes it back', () => {
      const d = drive(model);
      d.click('button:500016:600016');
      expect(d.region('window').label).toBe('monitor');
      expect(d.region('win:duty:1').label).toBe('35 %');
      const { rect } = d.region('win:point:1');
      const from = { x: rect.x + 14, y: rect.y + 14 };
      d.view.pointer({ type: 'move', ...from, button: 0 });
      d.view.pointer({ type: 'down', ...from, button: 0 });
      d.view.pointer({ type: 'move', x: from.x, y: from.y - 40, button: 0 });
      d.view.pointer({ type: 'up', x: from.x, y: from.y - 40, button: 0 });
      d.move(5, 5);
      expect(d.region('win:duty:1').label).toBe('45 %');
      d.key('c');
      expect(d.region('win:duty:1').label).toBe('35 %');
      d.key('f');
      expect(d.region('win:duty:0').label).toBe('100 %');
      d.key('d', 'Escape');
      expect(d.find('window')).toBeUndefined();
    });

    it('fills every value of Core Center', () => {
      const d = drive(model);
      d.key('F4');
      const values = d.view.regions().filter((r) => r.id.startsWith('win:cpu:')).map((r) => r.label);
      expect(values.length).toBeGreaterThan(15);
      expect(values).not.toContain('N/A');
      d.key('ArrowRight');
      expect(d.find('win:spd')).toBeDefined();
    });

    it('M-Flash asks before it plays the update', () => {
      const d = drive(model);
      d.click('button:500010:600010');
      expect(d.region('win:file:507013:0').label).toMatch(/^E7E(51AMS|32IMS)\.1A/);
      d.key('ArrowDown', 'Enter');
      expect(d.find('dialog')).toBeDefined();
      d.key('Escape');
      expect(d.region('window').label).toBe('flash');
    });

    it('keeps profiles and favourites', () => {
      const d = drive(model);
      d.key('F9', '1', 'Enter');
      expect(d.find('dialog')).toBeUndefined();
      d.key('Escape', 'ArrowRight', 'F2', 'Enter', 'F3');
      expect(d.region('win:entry:0').label).toBe('System Date');
      d.key('F2');
      expect(d.find('win:entry:0')).toBeUndefined();
    });
  });
}
