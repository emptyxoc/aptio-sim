import type { FirmwareModule, InterfaceResources, PicturePack, PictureRef, Warning } from '@aptio/contracts';
import { ByteReader } from './reader.ts';
import { sniffPicture } from './sniff.ts';
import type { PictureHeader } from './sniff.ts';

export interface AssetLimits {
  /** Pictures per pack and per plain scan. */
  maxPictures: number;
  /** Sum of all picture bytes that may be returned. */
  maxTotalBytes: number;
  /** Pixels of one decoded picture. */
  maxPixels: number;
}

export const DEFAULT_ASSET_LIMITS: AssetLimits = {
  maxPictures: 20_000,
  maxTotalBytes: 256 * 1024 * 1024,
  maxPixels: 64 * 1024 * 1024,
};

export interface FoundPicture extends PictureHeader {
  offset: number;
  bytes: Uint8Array;
}

/**
 * Finds complete PNG, JPEG, BMP and GIF files inside `data`. Continues behind each hit, so pictures
 * embedded in a found picture (a JPEG thumbnail) are not listed twice. Bytes are views, not copies.
 */
export function scanPictures(
  data: Uint8Array,
  limits: AssetLimits = DEFAULT_ASSET_LIMITS,
  onLimit?: () => void,
): FoundPicture[] {
  const r = new ByteReader(data);
  const out: FoundPicture[] = [];
  let total = 0;
  const end = data.length - 4;
  for (let i = 0; i < end; i++) {
    const c = data[i];
    // Two signature bytes are checked here to keep the common case fast.
    if (!((c === 0x89 && data[i + 1] === 0x50) || (c === 0xff && data[i + 1] === 0xd8)
      || (c === 0x42 && data[i + 1] === 0x4d) || (c === 0x47 && data[i + 1] === 0x49))) continue;
    const h = sniffPicture(r, i);
    if (!h) continue;
    if (out.length >= limits.maxPictures || total + h.size > limits.maxTotalBytes) { onLimit?.(); break; }
    out.push({ ...h, offset: i, bytes: data.subarray(i, i + h.size) });
    total += h.size;
    i += h.size - 1;
  }
  return out;
}

/** A new, empty result. Never hand out the shared EMPTY_RESOURCES object: its arrays are mutable. */
export function emptyResources(): InterfaceResources {
  return { packs: [], pictures: [], fonts: [], colours: [], geometry: [], themes: [], warnings: [] };
}

/** Stable, collision-free pack id. */
export function packIdFor(type: string, module: FirmwareModule, sectionIndex: number, offset = 0): string {
  return `${type}:${module.id}:${sectionIndex}${offset ? `:${offset.toString(16)}` : ''}`;
}

/**
 * Plain pictures in every section of the given modules, one pack per section with at least one hit.
 * `skip` leaves out sections that a vendor unpacker already read.
 */
export function extractPlainPictures(
  modules: readonly FirmwareModule[],
  skip: (module: FirmwareModule, sectionIndex: number) => boolean = () => false,
  limits: AssetLimits = DEFAULT_ASSET_LIMITS,
): { packs: PicturePack[]; pictures: PictureRef[]; warnings: Warning[] } {
  const packs: PicturePack[] = [];
  const pictures: PictureRef[] = [];
  const warnings: Warning[] = [];
  let left = limits.maxPictures;
  let bytesLeft = limits.maxTotalBytes;
  for (const m of modules) {
    m.sections.forEach((s, si) => {
      if (s.kind === 'volume' || left <= 0 || bytesLeft <= 0 || skip(m, si)) return;
      const found = scanPictures(s.data, { ...limits, maxPictures: left, maxTotalBytes: bytesLeft }, () => {
        warnings.push({
          code: 'picture-limit', severity: 'warn',
          message: 'The limit for pictures was reached; the rest was skipped.',
          origin: { tag: 'extracted', moduleGuid: m.guid },
        });
      });
      if (found.length === 0) return;
      const id = packIdFor('plain', m, si);
      packs.push({ id, type: 'plain', count: found.length, origin: { tag: 'extracted', moduleGuid: m.guid, offset: found[0]!.offset } });
      found.forEach((p, index) => {
        pictures.push({
          id: `${id}:${index}`, packId: id, index, format: p.format, width: p.width, height: p.height,
          bytes: p.bytes, origin: { tag: 'extracted', moduleGuid: m.guid, offset: p.offset },
        });
        bytesLeft -= p.size;
      });
      left -= found.length;
    });
  }
  return { packs, pictures, warnings };
}
