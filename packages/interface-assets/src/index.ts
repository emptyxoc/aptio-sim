import type { FirmwareModule, InterfaceInfo, InterfaceResources, Warning } from '@aptio/contracts';
import { FirmwareError } from '@aptio/contracts';
import { extractAsrock } from './asrock/index.ts';
import { extractAsus } from './asus/index.ts';
import { emptyResources, extractPlainPictures } from './common/index.ts';
import { readGtseTabs } from './common/gtse-tabs.ts';
import { readNumberControl } from './common/number-control.ts';
import { readTseCode } from './common/tse-code.ts';
import { extractFonts } from './fonts/index.ts';
import { extractGigabyte } from './gigabyte/index.ts';
import { extractMsi } from './msi/index.ts';

export { extractAsrock } from './asrock/index.ts';
export { extractAsus } from './asus/index.ts';
export { extractGigabyte } from './gigabyte/index.ts';
export { extractMsi } from './msi/index.ts';
export { extractFonts } from './fonts/index.ts';
export { emptyResources, scanPictures, sniffPicture } from './common/index.ts';
export { TEMPLATE_ROLE } from './common/widget-tables/index.ts';

type Extractor = (modules: FirmwareModule[]) => InterfaceResources;

const EXTRACTORS: Record<'asus' | 'gigabyte' | 'asrock' | 'msi', Extractor> = {
  asus: extractAsus, gigabyte: extractGigabyte, asrock: extractAsrock, msi: extractMsi,
};

const key = (moduleGuid: string | undefined, offset: number | undefined): string => `${moduleGuid}@${offset}`;

/**
 * Collects everything the interface is drawn with. Runs the unpacker of the vendor, or all of them
 * when the vendor is unknown, then adds fonts and plain pictures from all other sections.
 * Never throws: an unpacker that fails becomes a warning, and the rest stays usable.
 */
export function extractResources(image: { modules: FirmwareModule[] }, info?: InterfaceInfo): InterfaceResources {
  const out = emptyResources();
  const attempt = (what: string, run: () => void): void => {
    try {
      run();
    } catch (e) {
      const warning: Warning = {
        code: e instanceof FirmwareError ? e.code : 'extractor-failed', severity: 'error',
        message: `Reading ${what} failed: ${e instanceof Error ? e.message : 'unknown error'}`,
      };
      out.warnings.push(warning);
    }
  };
  const vendor = info?.vendor;
  const names = vendor !== undefined && vendor in EXTRACTORS
    ? [vendor as keyof typeof EXTRACTORS]
    : (Object.keys(EXTRACTORS) as (keyof typeof EXTRACTORS)[]);
  for (const name of names) {
    attempt(`${name} pictures`, () => { merge(out, EXTRACTORS[name](image.modules)); });
  }
  attempt('setup version', () => { for (const g of readTseCode(image.modules)) out.geometry.push(g); });
  attempt('number control', () => { out.geometry.push(...readNumberControl(image.modules)); });
  if (info?.family === 'evga') attempt('tab table', () => { const page = readGtseTabs(image.modules); if (page) (out.layouts ??= []).push(page); });
  attempt('fonts', () => {
    const known = new Set(out.fonts.map((f) => key(f.origin.moduleGuid, f.origin.offset)));
    for (const f of extractFonts(image.modules)) if (!known.has(key(f.origin.moduleGuid, f.origin.offset))) out.fonts.push(f);
  });
  attempt('plain pictures', () => {
    // Pictures inside a pack that was read are not listed a second time.
    const known = new Set(out.pictures.map((p) => key(p.origin.moduleGuid, p.origin.offset)));
    const plain = extractPlainPictures(image.modules);
    for (const pack of plain.packs) {
      const own = plain.pictures.filter((p) => p.packId === pack.id && !known.has(key(p.origin.moduleGuid, p.origin.offset)));
      if (own.length === 0) continue;
      out.packs.push({ ...pack, count: own.length });
      for (const p of own) out.pictures.push(p);
    }
    out.warnings.push(...plain.warnings);
  });
  return out;
}

function merge(into: InterfaceResources, from: InterfaceResources): void {
  // Loops instead of push(...array): layouts can hold more records than a call accepts arguments.
  const add = <T>(a: T[], b: readonly T[]): void => { for (const x of b) a.push(x); };
  add(into.packs, from.packs);
  add(into.pictures, from.pictures);
  add(into.fonts, from.fonts);
  add(into.colours, from.colours);
  add(into.geometry, from.geometry);
  add(into.themes, from.themes);
  add(into.warnings, from.warnings);
  if (from.layouts?.length) add(into.layouts ??= [], from.layouts);
}
