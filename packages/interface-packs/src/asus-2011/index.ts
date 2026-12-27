import type { InterfacePack } from '@aptio/contracts';
import { createAmiTextView } from '../ami-text/view.ts';
import { readDesign } from './profile.ts';
import { Asus2011View } from './view.ts';

export const packs: InterfacePack[] = [{
  id: 'asus-ezsetup',
  family: 'asus-ezsetup',
  label: 'ASUS Advanced Mode, first graphical setups (Z68, X79)',
  sizes: [{ width: 1024, height: 768 }],
  match: (info) => (info.family === 'asus-ezsetup' ? 100 : 0),
  // Until a lossless capture of a real board passes the comparison.
  finished: false,
  verifiedBoards: [],
  keyBar: [
    { key: 'F1', label: 'General Help' },
    { key: 'F2', label: 'Previous Values' },
    { key: 'F5', label: 'Optimized Defaults' },
    { key: 'F10', label: 'Save' },
    { key: 'F12', label: 'Print Screen' },
    { key: 'Escape', label: 'Exit' },
  ],
  // A board of this family with other pictures is shown as text rather than in a wrong design.
  createView: (ctx) => {
    const design = readDesign(ctx.resources);
    return design ? new Asus2011View(ctx, design) : createAmiTextView(ctx);
  },
}];
