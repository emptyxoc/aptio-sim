import type { FirmwareModule, FontRef } from '@aptio/contracts';
import { ByteReader } from '../common/index.ts';
import { HII_FONTS, readPackageList } from './hii.ts';
import type { HiiPackage } from './hii.ts';
import { isScalerStart, readSfnt } from './sfnt.ts';
import { readNarrowGlyphTable, readSimpleFontPackage, SIMPLE_FONT_HEIGHT } from './simple.ts';

export { readSfnt } from './sfnt.ts';
export type { SfntFont } from './sfnt.ts';
export { HII_FONTS, HII_IMAGES, HII_SIMPLE_FONTS, readPackageList } from './hii.ts';
export type { HiiPackage, HiiPackageList } from './hii.ts';
export { readNarrowGlyphTable, readSimpleFontPackage } from './simple.ts';

const MAX_FONTS = 4096;

/** AMI's setup font, a bare simple font package in every Aptio image looked at. */
export const AMI_SETUP_FONT_GUID = 'DAC2B117-B5FB-4964-A312-0DCC77061B9B';

/** Font style bits of EFI_HII_FONT_STYLE. */
function styleName(bits: number): string {
  const s: string[] = [];
  if (bits & 1) s.push('Bold');
  if (bits & 2) s.push('Italic');
  return s.join(' ') || 'Regular';
}

/**
 * Font files, UEFI font packages and UEFI simple fonts of all modules.
 * Ids: `uefi:<first 8 digits of the module GUID>` for simple fonts, with the offset added from the second
 * one on; `font:<module>:<section>:<offset>` for everything else.
 */
export function extractFonts(modules: FirmwareModule[]): FontRef[] {
  const out: FontRef[] = [];
  const ids = new Set<string>();
  for (const m of modules) {
    m.sections.forEach((s, si) => {
      if (s.kind === 'volume' || out.length >= MAX_FONTS) return;
      const r = new ByteReader(s.data);
      const d = s.data;
      const add = (offset: number, f: Omit<FontRef, 'id' | 'origin'>): void => {
        let id = f.kind === 'uefi-simple' ? `uefi:${m.guid.slice(0, 8)}` : `font:${m.id}:${si}:${offset.toString(16)}`;
        if (ids.has(id)) id += `:${m.id.slice(m.id.indexOf('#') + 1)}:${si}:${offset.toString(16)}`;
        if (ids.has(id) || out.length >= MAX_FONTS) return;
        ids.add(id);
        out.push({ id, ...f, origin: { tag: 'extracted', moduleGuid: m.guid, offset } });
      };
      for (let o = 0; o + 24 < d.length && out.length < MAX_FONTS; o++) {
        if (isScalerStart(d, o)) {
          const f = readSfnt(r, o);
          if (f) {
            add(o, {
              kind: f.kind, ...(f.family ? { family: f.family } : {}), ...(f.style ? { style: f.style } : {}), bytes: r.slice(o, f.size),
            });
            o += f.size - 1;
            continue;
          }
        }
        if (d[o + 3] === 0x07) {
          const f = readSimpleFontPackage(r, o);
          if (f) {
            add(o, { kind: 'uefi-simple', pixelHeight: SIMPLE_FONT_HEIGHT, bytes: r.slice(o, f.size) });
            o += f.size - 1;
            continue;
          }
        }
        if (d[o] === 0x20 && d[o + 22] === 0x21) {
          const f = readNarrowGlyphTable(r, o);
          if (f) {
            add(o, { kind: 'uefi-simple', pixelHeight: SIMPLE_FONT_HEIGHT, bytes: f.bytes });
            o += f.size - 1;
            continue;
          }
        }
        // A package list is GUID + u32 length + packages; the type byte of the first package is at +23.
        const type = d[o + 23]!;
        if (type < 0x01 || type > 0x0b || d[o + 19] !== 0 || (d[o + 16]! | d[o + 17]! | d[o + 18]!) === 0) continue;
        const list = readPackageList(r, o);
        for (const p of list?.packages ?? []) {
          const f = p.type === HII_FONTS ? readFontPackage(r, p) : null;
          if (f) add(p.offset, f);
        }
      }
    });
  }
  return out;
}

/** EFI_HII_FONT_PACKAGE_HDR: header, u32 header size, u32 glyph block offset, cell (5 x u16), u32 style, UTF-16 family. */
function readFontPackage(r: ByteReader, p: HiiPackage): Omit<FontRef, 'id' | 'origin'> | null {
  if (p.length < 28) return null;
  const headerSize = r.u32(p.offset + 4);
  if (headerSize < 28 || headerSize > p.length) return null;
  const height = r.u16(p.offset + 14);
  let family = '';
  for (let o = p.offset + 26; o + 2 <= p.offset + headerSize; o += 2) {
    const c = r.u16(o);
    if (c === 0) break;
    family += String.fromCharCode(c);
  }
  return { kind: 'uefi-font', family, style: styleName(r.u32(p.offset + 22)), pixelHeight: height, bytes: r.slice(p.offset, p.length) };
}
