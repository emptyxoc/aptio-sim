import type { InterfacePack } from '@aptio/contracts';
import { EvgaView } from './view.ts';

export const packs: InterfacePack[] = [{
  id: 'evga',
  family: 'evga',
  label: 'EVGA graphical setup',
  sizes: [{ width: 1024, height: 768 }],
  match: (info) => (info.family === 'evga' ? 100 : 0),
  finished: false,
  verifiedBoards: [],
  keyBar: [
    { key: 'F1', label: 'General Help' },
    { key: 'F5', label: 'Optimized Defaults' },
    { key: 'F7', label: 'Save Profile' },
    { key: 'F8', label: 'Load Profile' },
    { key: 'F9', label: 'Last Saved Settings' },
    { key: 'F10', label: 'Save & Exit' },
    { key: 'F12', label: 'Screenshot' },
    { key: 'Escape', label: 'Exit' },
  ],
  createView: (ctx) => new EvgaView(ctx),
}];
