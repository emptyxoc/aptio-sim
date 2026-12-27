import { describe, expect, it } from 'vitest';
import { hasImage, loadModel } from '../asus/drive.ts';
import { drive, testWindows } from './windows.ts';

testWindows([
  { id: 'gb-z390-xtreme-f10', fan: 'CPU', spd: true },
  { id: 'gb-z490-elite-f25a', fan: 'CPU', spd: true },
  { id: 'gb-z170x-soc-force-f20k', fan: 'CPU', spd: false },
  { id: 'gb-z790-elite-fp', fan: 'CPU_FAN', spd: true },
]);

for (const id of ['gb-z77x-up7-f5', 'gb-soc-force-x04']) {
  describe.skipIf(!hasImage(id))(`Q-Flash Utility of ${id}`, () => {
    it('leads from the menu to the restart, and No leads back', async () => {
      const d = drive(await loadModel(id));
      d.key('F8');
      expect(d.find('flash-window')?.label).toContain('Q-Flash Utility v1.05');
      d.key('Enter', 'Enter', 'Enter');
      expect(d.find('flash-line:4')?.label).toBe('Are you sure to update BIOS?');
      d.key('ArrowRight', 'Enter');
      expect(d.find('flash-exit')).toBeDefined();
      d.key('Enter', 'Enter', 'Enter', 'Enter');
      for (let t = 0; t < 12_000; t += 250) d.frame(t);
      expect(d.outside()).toEqual([]);
      d.key('Enter');
      expect(d.requests).toEqual([{ type: 'reset', saved: false }]);
      d.key('Escape');
    }, 60_000);
  });
}
