import type { InterfacePack } from '@aptio/contracts';
import { Amibios8View } from './view.ts';

export const packs: InterfacePack[] = [{
  id: 'amibios8',
  family: 'amibios8',
  label: 'AMIBIOS 8 setup (text)',
  sizes: [{ width: 640, height: 480 }],
  match: (info) => (info.family === 'amibios8' ? 100 : 0),
  finished: false,
  verifiedBoards: [],
  /** Only until the view has read the help text of the image: see PackView.keyBar. */
  keyBar: [
    { key: 'F1', label: 'General Help' },
    { key: 'F5', label: 'Load Defaults' },
    { key: 'F7', label: 'Discard Changes' },
    { key: 'F10', label: 'Save and Exit' },
    { key: 'Escape', label: 'Exit' },
  ],
  createView: (ctx) => new Amibios8View(ctx),
}];
