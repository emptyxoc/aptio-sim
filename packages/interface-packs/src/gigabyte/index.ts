import type { InterfacePack } from '@aptio/contracts';
import { GigabyteView } from './view.ts';

export const packs: InterfacePack[] = [{
  id: 'gigabyte-uc2',
  family: 'gigabyte-uc2',
  label: 'Gigabyte UC BIOS 2.0, Advanced Mode (800 series)',
  sizes: [{ width: 1920, height: 1080 }],
  match: (info) => (info.family === 'gigabyte-uc2' ? 100 : 0),
  // Until a lossless capture of a real board passes the comparison.
  finished: false,
  verifiedBoards: [],
  keyBar: [
    { key: 'F1', label: 'Help' },
    { key: 'F5', label: 'Previous Values' },
    { key: 'F7', label: 'Optimized Defaults' },
    { key: 'F10', label: 'Save & Exit' },
    { key: 'F12', label: 'Screenshot' },
    { key: 'Escape', label: 'Back' },
  ],
  createView: (ctx) => new GigabyteView(ctx),
}];
