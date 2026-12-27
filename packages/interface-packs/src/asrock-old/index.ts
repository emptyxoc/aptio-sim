import type { InterfacePack } from '@aptio/contracts';
import { AsrockOldView } from './view.ts';
import { BACKGROUND } from './profile.ts';

export const packs: InterfacePack[] = [{
  id: 'asrock-old',
  family: 'asrock-classic',
  label: 'ASRock UEFI setup (before the 90 series)',
  sizes: [{ width: 1024, height: 768 }],
  match: (info) => (info.evidence.some((e) => e.moduleGuid === BACKGROUND) ? 100 : 0),
  finished: false,
  verifiedBoards: [],
  keyBar: [
    { key: 'F1', label: 'General Help' },
    { key: 'F7', label: 'Discard Changes' },
    { key: 'F9', label: 'Load Defaults' },
    { key: 'F10', label: 'Save' },
    { key: 'F12', label: 'Screenshot' },
    { key: 'Escape', label: 'Exit' },
  ],
  createView: (ctx) => new AsrockOldView(ctx),
}];
