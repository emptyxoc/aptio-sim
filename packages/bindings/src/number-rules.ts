import type { FirmwareModel, NumberRules } from '@aptio/contracts';

/** Page name of the records interface-assets reads from the number control of the setup browser (number-control.ts there). */
const NUMBER_CONTROL = 'setup/number-control';
const GRID = ['keep', 'from-zero', 'from-minimum'] as const;

/** Null without AMITSE, as in AMIBIOS 8. */
export function readNumberRules(model: FirmwareModel): NumberRules | null {
  const found = new Map(model.resources.geometry.filter((g) => g.page === NUMBER_CONTROL).map((g) => [g.property, g.value]));
  if (found.size === 0) return null;
  return { wraps: found.get('ends') === 1, grid: GRID[found.get('grid') ?? 0] ?? 'keep', outside: found.get('outside') === 1 ? 'nearest' : 'refuse' };
}
