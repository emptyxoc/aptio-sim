import type { InterfacePack } from '@aptio/contracts';
import { createAmiTextView } from '../ami-text/view.ts';
import { GseView, readGseDesign } from './gse.ts';
import { readDesign } from './profile.ts';
import { Click5View } from './view.ts';

/** One pack for each family of firmware-core. The tables in the image, not the family, decide which design is drawn. */
const pack = (family: string, label: string): InterfacePack => ({
  id: family, family, label,
  sizes: [{ width: 1024, height: 768 }],
  match: (info) => (info.family === family ? 100 : 0),
  // Until a lossless capture of a real board passes the comparison.
  finished: false,
  verifiedBoards: [],
  keyBar: [
    { key: 'F1', label: 'General Help' }, { key: 'F6', label: 'Optimized Defaults' }, { key: 'F7', label: 'Advanced/EZ Mode' },
    { key: 'F10', label: 'Save & Reset' }, { key: 'F12', label: 'Screenshot' }, { key: 'Escape', label: 'Exit' },
  ].filter((k) => family === 'msi-click5' || k.key !== 'F7'),
  // A board of this family without the known tables is shown as text rather than in a wrong design.
  createView: (ctx) => {
    const design = readDesign(ctx.resources);
    if (design) return new Click5View(ctx, design);
    const simple = readGseDesign(ctx.resources);
    return simple ? new GseView(ctx, simple) : createAmiTextView(ctx);
  },
});

export const packs: InterfacePack[] = [
  pack('msi-click5', 'MSI Click BIOS 5, 1024x768'),
  pack('msi-gse', 'MSI Click BIOS and Click BIOS 4, 1024x768'),
];
