import { expect, it } from 'vitest';
import { SHEET_ORDER, numbersOfTheme } from '../../src/gigabyte-old/themes.ts';

const sheet = SHEET_ORDER.split(' ').map((x) => { const [n, size] = x.split(':'); const [width, height] = size!.split('x').map(Number); return { number: Number.parseInt(n!, 16), width: width!, height: height! }; });

it('numbers the pictures of a theme driver by their order in the sheet', () => {
  expect([...numbersOfTheme(sheet.map((s, i) => ({ index: i + 1, width: s.width, height: s.height }))).values()]).toEqual(sheet.map((s) => s.number));
  // A driver that leaves some out: every number still has the right size, in rising places of the sheet.
  const own = sheet.filter((_s, i) => i % 9 !== 4).map((s, i) => ({ index: i + 1, width: s.width, height: s.height }));
  const got = numbersOfTheme(own);
  expect(got.size).toBe(own.length);
  let at = -1;
  for (const p of own) {
    const next = sheet.findIndex((s, i) => i > at && s.number === got.get(p.index));
    expect([sheet[next]?.width, sheet[next]?.height]).toEqual([p.width, p.height]);
    at = next;
  }
});

it('gives no numbers to another design', () => {
  expect(numbersOfTheme(Array.from({ length: 200 }, (_x, i) => ({ index: i + 1, width: 3000 + i, height: 7 }))).size).toBe(0);
});
