import { loadCanvasKit } from '@aptio/renderer';
import { expect, it } from 'vitest';
import { choosePack } from '../../src/index.ts';
import { hasImage, loadModel } from '../asus/drive.ts';
import { drive } from '../shared/drive.ts';
import { checkBoards } from './check.ts';

checkBoards([
  // Begins on its start screen, which has no tabs.
  ['evga-z590-dark-207t00', 'evga', ''],
  ['evga-xoc-x004', 'evga', 'Main|Memory|Advanced|Boot|Save & Exit'],
  ['user-1301101', 'ecs', 'Main|Advanced|Chipset|M.I.B X|Boot|Security|Exit'],
  ['asrock-a75-pro4-250', 'asrock-old', 'Main|OC Tweaker|Advanced|H/W Monitor|Boot|Security|Exit'],
]);

it.skipIf(!hasImage('evga-z590-dark-207t00'))('goes through the tabs of a Z590 Dark from left to right', async () => {
  const model = await loadModel('evga-z590-dark-207t00');
  const d = drive(model, choosePack(model.interface, model.identity), await loadCanvasKit());
  d.key('Enter');
  expect(d.labels('tab:')).toEqual(['Main', 'Memory', 'Advanced', 'Boot', 'Save & Exit']);
  d.key('ArrowRight');
  expect(d.region('tab:1').focused).toBe(true);
  d.dispose();
}, 60_000);
