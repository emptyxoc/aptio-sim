import type { InterfacePack } from '@aptio/contracts';
import { MsiView } from './view.ts';

export const packs: InterfacePack[] = [{
  id: 'msi-clickx', family: 'msi-clickx', label: 'MSI Click BIOS X, 1920x1080 (800 series)', sizes: [{ width: 1920, height: 1080 }],
  match: (info) => (info.family === 'msi-clickx' ? 100 : 0),
  // Until a lossless capture of a real board passes the comparison.
  finished: false,
  verifiedBoards: [],
  keyBar: [
    { key: 'F1', label: 'Help' }, { key: 'F6', label: 'Optimized Defaults' }, { key: 'F7', label: 'EZ Mode / Advanced' },
    { key: 'F10', label: 'Save & Reset' }, { key: 'F12', label: 'Screenshot' }, { key: 'Escape', label: 'Back' },
  ],
  createView: (ctx) => new MsiView(ctx),
}];
