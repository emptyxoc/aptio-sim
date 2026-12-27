import { LabError } from './image.ts';
import type { NamedRect } from './compare.ts';

/**
 * TypeScript source for a layout file of an interface pack. Every rectangle carries the origin
 * `measured` with the capture it was read from, so the overlay can show it (plan R1).
 */
export function exportLayout(captureId: string, rects: readonly NamedRect[], constantName = 'MEASURED_LAYOUT'): string {
  if (!/^[A-Za-z_$][\w$]*$/.test(constantName)) throw new LabError('bad-region', `"${constantName}" is not a usable constant name.`);
  const seen = new Set<string>();
  const lines = rects.map(({ id, rect }) => {
    if (seen.has(id)) throw new LabError('bad-region', `Two rectangles are named "${id}".`);
    seen.add(id);
    if (![rect.x, rect.y, rect.width, rect.height].every(Number.isInteger)) throw new LabError('bad-region', `"${id}" is not on whole pixels.`);
    return `  ${JSON.stringify(id)}: { rect: { x: ${rect.x}, y: ${rect.y}, width: ${rect.width}, height: ${rect.height} }, origin: measured },`;
  });
  return [
    "import type { Origin, Rect } from '@aptio/contracts';",
    '',
    `const measured: Origin = { tag: 'measured', rule: ${JSON.stringify(captureId)} };`,
    '',
    `export const ${constantName} = {`,
    ...lines,
    '} satisfies Record<string, { rect: Rect; origin: Origin }>;',
    '',
  ].join('\n');
}
