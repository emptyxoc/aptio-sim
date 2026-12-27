import type { InterfacePack } from '@aptio/contracts';
import type { OldLayout } from './layout.ts';
import { CLASSIC, EDGE, UC } from './layout.ts';
import { GigabyteOldView } from './view.ts';

const make = (family: string, label: string, layout: OldLayout): InterfacePack => ({
  id: family, family, label,
  sizes: [{ width: layout.width, height: layout.height }],
  match: (info) => (info.family === family ? 100 : 0),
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
  createView: (ctx) => new GigabyteOldView(ctx, layout),
});

export const packs: InterfacePack[] = [
  make('gigabyte-uc', 'Gigabyte UC BIOS, Advanced Mode (600 and 700 series)', UC),
  make('gigabyte-classic', 'Gigabyte Advanced Mode, 1920x1080 (400 series)', CLASSIC),
  make('gigabyte-edge', 'Gigabyte Advanced Mode, 1024x768 (100 series)', EDGE),
];
