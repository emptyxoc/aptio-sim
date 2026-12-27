import type { AnalysisResult } from '@aptio/contracts';
import { loadCanvasKit } from '@aptio/renderer';
import { beforeAll, describe, expect, it } from 'vitest';
import { Driver, keyboard, mouse, reachable, walk } from './drive.ts';
import { SCREENS, compareScreen, glyphNames, hasMb10, openMb10 } from './mb10.ts';

describe.skipIf(!hasMb10)('GIGABYTE MB10-DS1', () => {
  let ck: unknown;
  let image: AnalysisResult;
  let glyphs: Map<string, string>;
  beforeAll(async () => {
    ck = await loadCanvasKit();
    image = await openMb10();
    glyphs = glyphNames(image.model);
  });

  it.each(['mask', 'from-picture'] as const)('has the same characters as all 53 manual pictures (run-time values: %s)', (values) => {
    let compared = 0;
    const wrong: string[] = [];
    for (const screen of SCREENS) {
      const r = compareScreen(image, glyphs, ck, screen, values);
      compared += r.cells.compared;
      if (r.cells.sameCharacter !== r.cells.compared) wrong.push(`${r.file}: ${r.cells.differences.join('; ')}`);
      // Measured: 79.8 to 92.8 %, because the capture is lossy. Every differing pixel is at most 16 pixels
      // from a letter or a line, or in the outermost pixel row where the picture was cut beside a line.
      if (r.pixels.share < 0.79) wrong.push(`${r.file}: ${(r.pixels.share * 100).toFixed(1)} % of the pixels`);
    }
    expect(wrong).toEqual([]);
    expect(compared).toBeGreaterThan(140_000);
  });

  it.each([['keyboard', keyboard], ['mouse', mouse]] as const)('reaches and opens every row with the %s alone', (_n, hands) => {
    const d = new Driver(image.model, ck);
    const result = walk(d, hands(d));
    expect(result.problems).toEqual([]);
    const all = reachable(d.session);
    expect([...all].filter((r) => !result.rows.has(r))).toEqual([]);
    // 203 rows when this was written; the check only makes sure that the walk was not empty.
    expect(all.size).toBeGreaterThan(150);
    d.dispose();
  });

  it('names its own keys', () => {
    const d = new Driver(image.model, ck);
    expect(d.view.keyBar().map((k) => `${k.key} ${k.label}`)).toEqual(['F1 General Help', 'F3 Previous Values', 'F9 Optimized Defaults', 'F10 Save & Exit', 'Escape Exit']);
    d.dispose();
  });
});
