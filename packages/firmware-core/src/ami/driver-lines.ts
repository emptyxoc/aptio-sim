import type { FirmwareModule } from '@aptio/contracts';

const SETUP_GUID = '899407D7-99FE-43D8-9A21-79EC328CAC21';
/** The last four write the SPD page of MSI boards. */
const HEADS = ['Target ', 'Profile%d: DDR', 'DDR3-%d(', '%s-%d(', '%d.%04dns(', '%3d.%03dns(', 'DDR', 'XMP DDR', '  XMP DDR', 'X.M.P. DDR', 'D.O.C.P DDR'].map((t) => [...t].flatMap((c) => [c.charCodeAt(0), 0]));
const LINE = /^(?:(?: {2})?(?:(?:XMP|X\.M\.P\.|D\.O\.C\.P) )?DDR\d-%4d %d-%d-%d-%d|Target [\w/@ -]+ ?: ?%dMHz(?: \/ %dMHz)?|Profile%d: DDR\d %d(?:MHz|MT\/s)(?: %d-%d-%d-%d)(?: %d\.%02dV)?(?: ULL)?|(?:DDR3|%s)-%d\(%d(?:MHz|MT\/s)\)|%\d?d\.%0[34]dns\(%\d?dCLK\))\s*$/i;
const FIRST = new Set(HEADS.map((h) => h[0]!));
const MAX_LINES = 32;
const MAX_CHARACTERS = 64;

/**
 * ASUS setups write speeds over lines of the forms, and the driver has its own words for them: the form says
 * "Target DRAM Speed : N/A", the driver prints "Target DRAM Frequency : %dMHz". MSI setups write the memory profiles into
 * empty lines, and timings as "%d.%04dns(%dCLK)". Returns those templates.
 */
export function findDriverLines(modules: readonly FirmwareModule[]): string[] {
  const out = new Set<string>();
  for (const m of modules) {
    if (m.guid !== SETUP_GUID) continue;
    for (const s of m.sections) {
      if (s.kind !== 'pe32' && s.kind !== 'te') continue;
      const d = s.data;
      for (let o = 0; o + 2 < d.length && out.size < MAX_LINES; o++) {
        if (d[o + 1] !== 0 || !FIRST.has(d[o]!) || !HEADS.some((h) => h.every((b, i) => d[o + i] === b))) continue;
        let text = '';
        for (let p = o; p + 1 < d.length && text.length < MAX_CHARACTERS && d[p + 1] === 0 && d[p]! >= 0x20 && d[p]! < 0x7f; p += 2) text += String.fromCharCode(d[p]!);
        if (LINE.test(text)) out.add(text.trimEnd());
      }
    }
  }
  return [...out];
}
