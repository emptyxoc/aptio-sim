import type { FirmwareModule, GeometryRecord } from '@aptio/contracts';

/** AMI's Setup driver, which draws and stores the fan profiles of ASUS boards. */
const SETUP = '899407D7-99FE-43D8-9A21-79EC328CAC21';
export const ASUS_FAN_CURVES = 'asus/fan-curves';
/** Bytes of the temperatures, and again of the duties: 8 or 4 points and the critical temperature. */
const SIZES = [9, 5];
const CRITICAL = 125;
const MAX_TABLES = 64;

/**
 * Curves behind the names Silent, Turbo and Standard. The driver holds one table for each, in this order. A table has two lines per fan,
 * for PWM and for DC. A line has the temperatures from cold to hot with 125 at the end, then the duties. Z890 Apex 78f60, 79060 and
 * 79140 (8 points), Z690 Apex 6fcd0, 70420 and 704a0, B760-F 5e4c0 on (4 points). Tables may follow each other without a gap (B850I 415f0).
 *
 * One record per run of lines, text = "t,duty t,duty ...;..." with one part per line, without the critical temperature.
 */
export function readAsusFanCurves(modules: FirmwareModule[]): GeometryRecord[] {
  const out: GeometryRecord[] = [];
  for (const m of modules) {
    if (m.guid !== SETUP) continue;
    for (const s of m.sections) {
      if (s.kind !== 'pe32') continue;
      const d = s.data;
      const line = (at: number, n: number): boolean => {
        if (at + 2 * n > d.length || d[at + n - 1] !== CRITICAL || d[at + 2 * n - 1] !== 100 || d[at] === 0 || d[at + n - 2]! > 100) return false;
        for (let i = 1; i < n; i++) if (d[at + i]! < d[at + i - 1]! || d[at + n + i]! < d[at + n + i - 1]!) return false;
        return true;
      };
      for (let at = 0; at < d.length && out.length < MAX_TABLES;) {
        const n = SIZES.find((size) => line(at, size) && line(at + 2 * size, size));
        if (n === undefined) { at++; continue; }
        const start = at;
        const lines: string[] = [];
        for (; line(at, n) && lines.length < 64; at += 2 * n) lines.push(Array.from({ length: n - 1 }, (_, i) => `${d[at + i]},${d[at + n + i]}`).join(' '));
        out.push({ page: ASUS_FAN_CURVES, widget: String(out.length), property: 'table', value: n - 1, text: lines.join(';'), origin: { tag: 'extracted', moduleGuid: m.guid, offset: start } });
      }
    }
  }
  return out;
}
