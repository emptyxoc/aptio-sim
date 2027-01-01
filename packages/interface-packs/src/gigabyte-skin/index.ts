import type { InterfacePack } from '@aptio/contracts';
import { createAmiTextView } from '../ami-text/view.ts';
import { GigabyteFlatView, readFlatSkin } from './flat.ts';
import { readSkin } from './skin.ts';
import { GigabyteSkinView } from './view.ts';

const make = (family: string, label: string): InterfacePack => ({
  id: family, family, label,
  sizes: [{ width: 1024, height: 768 }],
  match: (info) => (info.family === family ? 100 : 0),
  // Until a lossless capture of a real board passes the comparison.
  finished: false,
  verifiedBoards: [],
  keyBar: [
    { key: 'F1', label: 'General Help' },
    { key: 'F5', label: 'Previous Values' },
    { key: 'F7', label: 'Optimized Defaults' },
    { key: 'F8', label: 'Q-Flash' },
    { key: 'F10', label: 'Save & Exit' },
    { key: 'F12', label: 'Print Screen' },
    { key: 'Escape', label: 'Exit' },
  ],
  // A board of this family without the skin is shown as text rather than in a wrong design.
  createView: (ctx) => {
    const flat = family === 'gigabyte-flat' ? readFlatSkin(ctx.resources) : null;
    if (flat) return new GigabyteFlatView(ctx, flat);
    const skin = readSkin(ctx.resources);
    return skin ? new GigabyteSkinView(ctx, skin) : createAmiTextView(ctx);
  },
});

export const packs: InterfacePack[] = [
  make('gigabyte-z77', 'Gigabyte Advanced Mode with picture skin (6 and 7 series)'),
  make('gigabyte-z97', 'Gigabyte Classic Mode with picture skin (8 and 9 series)'),
  make('gigabyte-flat', 'Gigabyte Classic Mode, grey design (100 series)'),
];
