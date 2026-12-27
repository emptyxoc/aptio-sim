import type { InterfacePack } from '@aptio/contracts';
import { createAmiTextView } from './view.ts';

/** Any image without a better match is shown in the stock look, so this score is small but never 0. */
const FALLBACK_SCORE = 1;

export const amiTextPack: InterfacePack = {
  id: 'ami-text',
  family: 'ami-text',
  label: 'AMI Aptio setup (text)',
  sizes: [{ width: 800, height: 600 }, { width: 640, height: 480 }],
  match: (info) => (info.family === 'ami-text' ? 100 : FALLBACK_SCORE),
  finished: false,
  verifiedBoards: [],
  /** Only until the view has read the legend of the image: see PackView.keyBar. */
  keyBar: [
    { key: 'F1', label: 'General Help' },
    { key: 'F2', label: 'Previous Values' },
    { key: 'F3', label: 'Optimized Defaults' },
    { key: 'F4', label: 'Save & Exit' },
    { key: 'Escape', label: 'Exit' },
  ],
  createView: createAmiTextView,
};

export const packs: InterfacePack[] = [amiTextPack];
