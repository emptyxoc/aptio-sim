import type { FirmwareModule, GeometryRecord } from '@aptio/contracts';

/** AMITSE, AMI's setup browser. */
const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
export const NUMBER_CONTROL = 'setup/number-control';

/**
 * How the setup browser treats plain numbers, read from its number control. The control keeps minimum, maximum and step in three
 * neighbouring fields; + is action 10 and - is action 11. Compared in the code of 190 images, which fall into clear groups:
 * - `ends` 0: the steps stop at the limits. `cmp act, 10 / jne / cmp value, [max] / je` (most boards).
 *   1: from the highest value to the lowest. `... / cmp value, [max] / jne / mov value, [min]` (Gigabyte from 2018 on).
 *   A step that would pass a limit does nothing in both.
 * - `grid`, what Enter does to a number between two steps: 0 keeps it (Gigabyte, ASRock), 1 down to a multiple of the step
 *   (ASUS to 2013: P8Z77-V 2deb7), 2 down to a step counted from the minimum (ASUS from Z97 on: M12 Apex c0d77, Z97-A 82f08).
 * - `outside` 1: a typed number outside the limits becomes the nearest limit, with a message (ASRock: Z490 Taichi 88ea7, 970 Extreme3 2a3d6);
 *   0: a message, and the old value stays.
 */
export function readNumberControl(modules: FirmwareModule[]): GeometryRecord[] {
  const m = modules.find((x) => x.guid === AMITSE);
  const d = m?.sections.find((x) => x.kind === 'pe32')?.data;
  if (!m || !d) return [];
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const wide = (i: number): boolean => (d[i]! & 0xf0) === 0x40;
  /** `op reg, [reg + field]` with a field of the control. Returns the field. */
  const field = (i: number, op: number): number => {
    if (!wide(i) || d[i + 1] !== op || (d[i + 2]! & 0xc0) !== 0x80) return 0;
    const n = view.getInt32(i + 3, true);
    return n >= 0x80 && n < 0x180 && n % 8 === 0 ? n : 0;
  };
  /** Length of a conditional jump, and whether it is taken when equal. */
  const jump = (i: number): { size: number; equal: boolean } | null => ((d[i]! & 0xfe) === 0x74 ? { size: 2, equal: d[i] === 0x74 }
    : d[i] === 0x0f && (d[i + 1]! & 0xfe) === 0x84 ? { size: 6, equal: d[i + 1] === 0x84 } : null);

  let ends: { value: number; at: number } | null = null;
  let grid: { value: number; at: number } | null = null;
  let outside: { value: number; at: number } | null = null;
  for (let i = 0; i + 64 <= d.length; i++) {
    const b = d[i]!;
    if (b === 0x83 && ends?.value !== 1 && (d[i + 1]! & 0xf8) === 0xf8 && d[i + 2] === 10) {
      const over = jump(i + 3);
      if (!over || over.equal) continue;
      const p = i + 3 + over.size;
      const direct = field(p, 0x3b);
      const loaded = direct === 0 && field(p, 0x8b) !== 0 && wide(p + 7) && d[p + 8] === 0x3b;
      if (direct === 0 && !loaded) continue;
      const to = jump(p + (loaded ? 10 : 7));
      if (!to) continue;
      if (to.equal) ends ??= { value: 0, at: i };
      else if (direct > 0 && field(p + 7 + to.size, 0x8b) === direct - 8) ends = { value: 1, at: i };
    } else if (wide(i) && d[i + 1] === 0xf7 && (d[i + 2]! & 0xf8) === 0xf0 && grid?.value !== 2) {
      // div step / test rdx, rdx / je
      const tested = wide(i + 3) && (d[i + 4] === 0x85 || d[i + 4] === 0x3b) && jump(i + 6)?.equal;
      if (!tested) continue;
      let step = 0;
      let taken = false;
      for (let p = i - 7; p >= Math.max(0, i - 47); p--) {
        const loaded = field(p, 0x8b);
        if (loaded > 0) { step = loaded; break; }
      }
      for (let p = i - 7; p >= Math.max(0, i - 40); p--) { const min = field(p, 0x2b); if (min > 0 && (step - min === 24 || step - min === 16)) taken = true; }
      // The form's own record: sub rax, minimum / test step, step / je / xor edx, edx / div step
      const own = d[i - 2] === 0x33 && d[i - 1] === 0xd2 && wide(i - 13) && d[i - 12] === 0x2b && wide(i - 10) && d[i - 9] === 0x85;
      const near = d[i - 2] === 0x33 && d[i - 1] === 0xd2 && wide(i - 7) && d[i - 6] === 0x85 && wide(i - 10) && d[i - 9] === 0x2b;
      if (taken || own || near) grid = { value: 2, at: i };
      else if (step > 0) grid ??= { value: 1, at: i };
    } else if (!outside && field(i, 0x8b) > 0 && wide(i + 7) && d[i + 8] === 0x3b && (d[i + 10] === 0x7c || d[i + 10] === 0x72)
      && field(i + 12, 0x8b) === field(i, 0x8b) + 8 && wide(i + 19) && d[i + 20] === 0x3b && (d[i + 22] === 0x7e || d[i + 22] === 0x76) && d[i + 31] === 0xba) {
      // The same with jumps: below the minimum or above the maximum, then the number of the message.
      outside = { value: 1, at: i };
    } else if (!outside && b === 0x0f && d[i + 1] === 0x47 && wide(i - 1) && wide(i - 4) && d[i - 3] === 0x3b && i >= 11 && field(i - 11, 0x8b) > 0) outside = { value: 1, at: i };
  }
  const of = (property: string, found: { value: number; at: number } | null): GeometryRecord => ({
    page: NUMBER_CONTROL, widget: 'number', property, value: found?.value ?? 0,
    origin: found ? { tag: 'extracted', moduleGuid: AMITSE, offset: found.at } : { tag: 'inferred', moduleGuid: AMITSE, rule: 'number-control-as-on-other-boards' },
  });
  return [of('ends', ends), of('grid', grid), of('outside', outside)];
}
