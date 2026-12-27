import type { InterfacePack } from '@aptio/contracts';
import { EcsView } from './view.ts';

export const packs: InterfacePack[] = [{
  id: 'ecs',
  family: 'ecs',
  label: 'ECS graphical setup',
  sizes: [{ width: 1024, height: 768 }],
  match: (info) => (info.family === 'ecs' ? 100 : 0),
  finished: false,
  verifiedBoards: [],
  keyBar: [
    { key: 'F1', label: 'General Help' },
    { key: 'F2', label: 'Previous Values' },
    { key: 'F3', label: 'Optimized Defaults' },
    { key: 'F4', label: 'Save & Exit' },
    { key: 'Escape', label: 'Exit' },
  ],
  createView: (ctx) => new EcsView(ctx),
}];
