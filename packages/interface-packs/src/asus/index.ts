import type { InterfacePack } from '@aptio/contracts';
import { AsusView } from './view.ts';

const keyBar = [
  { key: 'F1', label: 'General Help' },
  { key: 'F5', label: 'Optimized Defaults' },
  { key: 'F10', label: 'Save & Reset' },
  { key: 'F12', label: 'Screenshot' },
  { key: 'Escape', label: 'Back' },
];

/** Family ids as given by firmware-core. One interpreter draws both; only the size differs. */
function pack(family: string, label: string, sizes: InterfacePack['sizes']): InterfacePack {
  return {
    id: family, family, label, sizes,
    match: (info) => (info.family === family ? 100 : 0),
    // Until a lossless capture of a real board passes the comparison.
    finished: false,
    verifiedBoards: [],
    keyBar,
    createView: (ctx) => new AsusView(ctx),
  };
}

export const packs: InterfacePack[] = [
  pack('asus-z97', 'ASUS Advanced Mode, 1024x768 (Z97 to Z790)', [{ width: 1024, height: 768 }]),
  pack('asus-z890', 'ASUS Advanced Mode, 1920x1080 (800 series)', [{ width: 1920, height: 1080 }, { width: 1024, height: 768 }]),
];
