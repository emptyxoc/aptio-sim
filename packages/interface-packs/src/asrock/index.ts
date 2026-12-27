import type { InterfacePack } from '@aptio/contracts';
import { AsrockView } from './view.ts';

const F7625B66 = 'F7625B66-935F-49C8-9A91-0D655CA90D9F';
const PICTURES = 'ACB93808-5A10-4A79-8446-9E7E5583E17C';

const advanced: InterfacePack = {
  id: 'asrock-advanced',
  family: 'asrock-current',
  label: 'ASRock UEFI setup, Advanced Mode (90 series on)',
  sizes: [{ width: 1920, height: 1080 }, { width: 1024, height: 768 }],
  // The page background of these boards; their style tables start from it.
  match: (info) => (info.vendor === 'asrock' && info.evidence.some((e) => e.moduleGuid === F7625B66) ? 100 : 0),
  // Until a lossless capture of a real board passes the comparison.
  finished: false,
  verifiedBoards: [],
  keyBar: [
    { key: 'F1', label: 'General Help' },
    { key: 'F6', label: 'Easy Mode' },
    { key: 'F7', label: 'Discard Changes' },
    { key: 'F9', label: 'Load Defaults' },
    { key: 'F10', label: 'Save' },
    { key: 'F12', label: 'Screenshot' },
    { key: 'Escape', label: 'Exit' },
  ],
  createView: (ctx) => new AsrockView(ctx),
};

export const packs: InterfacePack[] = [advanced, {
  ...advanced,
  id: 'asrock-advanced-1024',
  label: 'ASRock UEFI setup, boards with one screen size',
  sizes: [{ width: 1024, height: 768 }],
  // Small boards of the 100 series and Apollo Lake have the same style table for this size only, and another background.
  match: (info) => (info.vendor === 'asrock' && !info.evidence.some((e) => e.moduleGuid === F7625B66) && info.evidence.some((e) => e.moduleGuid === PICTURES) ? 100 : 0),
}];
