import type { Rect, SceneRegion } from '@aptio/contracts';
import { LabError, createImage, type RgbaImage } from './image.ts';

/** Plan 4.1: "At least 99 % of all pixels are within 8 steps per colour channel of the capture." */
export const PIXEL_TOLERANCE = 8;
export const REQUIRED_PERCENT = 99;

export interface NamedRect { id: string; rect: Rect }

export interface CompareOptions {
  /** Regions of the reference that must have the same position and size in the candidate. */
  regions?: NamedRect[];
  /** Largest offset, in pixels, that the region search tries in each direction. */
  searchRadius?: number;
  tolerance?: number;
  requiredPercent?: number;
}

export interface CompareResult {
  /** Both parts of plan 4.1 hold: pixel share, and 0 px tolerance for every region given. */
  pass: boolean;
  pixelsPass: boolean;
  regionsPass: boolean;
  width: number;
  height: number;
  comparedPixels: number;
  maskedPixels: number;
  matchingPixels: number;
  /** matchingPixels / comparedPixels, 0..1. */
  share: number;
  /** Largest channel difference outside the masks. */
  maxDelta: number;
  meanDelta: number;
  /** Largest channel difference per pixel, 0 under a mask. */
  delta: Uint8Array;
  /** 1 where a mask excludes the pixel. */
  maskMap: Uint8Array;
  tolerance: number;
  regions: RegionResult[];
  /** Rectangles around connected areas of failing pixels, largest first. */
  clusters: { rect: Rect; failing: number }[];
  warnings: string[];
}

export interface RegionResult {
  id: string;
  rect: Rect;
  pass: boolean;
  /** Share of matching pixels at the place where the region belongs, 0..1. */
  share: number;
  failing: number;
  maxDelta: number;
  location: RegionLocation;
}

export interface RegionLocation {
  /**
   * exact: found with identical pixels. near: found, colours differ slightly. not-found: no similar
   * area within the search radius. flat: one colour without an edge, so a position cannot be measured.
   */
  status: 'exact' | 'near' | 'not-found' | 'flat';
  /** Candidate position minus reference position, in pixels. Positive = too far right or down. */
  dx: number;
  dy: number;
  /** Candidate size minus reference size, in pixels. */
  dw: number;
  dh: number;
  /** Several offsets fit equally well (repeating or line-like content); the smallest one is given. */
  ambiguous: boolean;
}

function assertSameSize(a: RgbaImage, b: RgbaImage): void {
  if (a.width !== b.width || a.height !== b.height) {
    throw new LabError('size-mismatch', `The capture is ${a.width} x ${a.height}, the rendering is ${b.width} x ${b.height}. Render at the native resolution of the capture; pictures are never scaled for the comparison.`);
  }
  for (const image of [a, b]) {
    if (image.data.length !== image.width * image.height * 4) throw new LabError('damaged-file', 'Pixel data does not have the length its size needs.');
  }
}

/** Largest difference of the three colour channels. A see-through pixel never matches: a screen is opaque. */
function pixelDelta(a: RgbaImage['data'], ia: number, b: RgbaImage['data'], ib: number): number {
  const d0 = Math.abs(a[ia]! - b[ib]!);
  const d1 = Math.abs(a[ia + 1]! - b[ib + 1]!);
  const d2 = Math.abs(a[ia + 2]! - b[ib + 2]!);
  const d = d0 > d1 ? (d0 > d2 ? d0 : d2) : d1 > d2 ? d1 : d2;
  return b[ib + 3] === 255 && a[ia + 3] === 255 ? d : 255;
}

export function maskMap(width: number, height: number, masks: readonly Rect[]): Uint8Array {
  const map = new Uint8Array(width * height);
  for (const mask of masks) {
    const x0 = Math.max(0, Math.floor(mask.x));
    const x1 = Math.min(width, Math.ceil(mask.x + mask.width));
    const y1 = Math.min(height, Math.ceil(mask.y + mask.height));
    for (let y = Math.max(0, Math.floor(mask.y)); y < y1; y++) if (x1 > x0) map.fill(1, y * width + x0, y * width + x1);
  }
  return map;
}

export function compare(
  reference: RgbaImage, candidate: RgbaImage, masks: readonly Rect[] = [], options: CompareOptions = {},
): CompareResult {
  assertSameSize(reference, candidate);
  const { width, height } = reference;
  const tolerance = options.tolerance ?? PIXEL_TOLERANCE;
  const requiredPercent = options.requiredPercent ?? REQUIRED_PERCENT;
  const map = maskMap(width, height, masks);
  const delta = new Uint8Array(width * height);
  let compared = 0; let matching = 0; let maxDelta = 0; let sum = 0;
  for (let i = 0; i < delta.length; i++) {
    if (map[i]) continue;
    const d = pixelDelta(reference.data, i * 4, candidate.data, i * 4);
    delta[i] = d;
    compared++;
    sum += d;
    if (d <= tolerance) matching++;
    if (d > maxDelta) maxDelta = d;
  }
  if (compared === 0) throw new LabError('nothing-to-compare', 'The masks cover the whole picture, so nothing was compared.');

  const warnings: string[] = [];
  const maskedPixels = delta.length - compared;
  const maskedPercent = (maskedPixels / delta.length) * 100;
  // Plan 4.1 allows masks only for the clock, animations and the mouse pointer.
  if (maskedPercent > 5) warnings.push(`Masks hide ${maskedPercent.toFixed(1)} % of the picture. Only clock, animations and mouse pointer may be masked.`);

  const regions = (options.regions ?? []).map(({ id, rect }): RegionResult => {
    checkRegion(rect, width, height, id);
    let regionCompared = 0; let failing = 0; let regionMax = 0;
    for (let y = rect.y; y < rect.y + rect.height; y++) {
      for (let x = rect.x; x < rect.x + rect.width; x++) {
        const i = y * width + x;
        if (map[i]) continue;
        regionCompared++;
        if (delta[i]! > tolerance) failing++;
        if (delta[i]! > regionMax) regionMax = delta[i]!;
      }
    }
    if (regionCompared === 0) warnings.push(`Region ${id} lies completely under a mask and was not checked.`);
    const location = locateRegion(reference, candidate, rect, { map, tolerance, radius: options.searchRadius ?? 16 });
    if (location.status === 'flat') warnings.push(`Region ${id} has one colour and no edge, so its position cannot be measured.`);
    const share = regionCompared ? (regionCompared - failing) / regionCompared : 1;
    const placed = location.dx === 0 && location.dy === 0 && location.dw === 0 && location.dh === 0;
    const pass = location.status === 'flat' ? failing === 0 : location.status !== 'not-found' && placed;
    return { id, rect, pass, share, failing, maxDelta: regionMax, location };
  });

  const pixelsPass = matching * 100 >= compared * requiredPercent;
  const regionsPass = regions.every((r) => r.pass);
  return {
    pass: pixelsPass && regionsPass, pixelsPass, regionsPass, width, height,
    comparedPixels: compared, maskedPixels, matchingPixels: matching, share: matching / compared,
    maxDelta, meanDelta: sum / compared, delta, maskMap: map, tolerance, regions,
    clusters: findClusters(delta, width, height, tolerance), warnings,
  };
}

function checkRegion(rect: Rect, width: number, height: number, id: string): void {
  const ok = [rect.x, rect.y, rect.width, rect.height].every(Number.isInteger)
    && rect.x >= 0 && rect.y >= 0 && rect.width > 0 && rect.height > 0
    && rect.x + rect.width <= width && rect.y + rect.height <= height;
  if (!ok) throw new LabError('bad-region', `Region ${id} (${rect.x}, ${rect.y}, ${rect.width} x ${rect.height}) needs whole numbers inside the picture.`);
}

export interface LocateOptions { map?: Uint8Array; tolerance?: number; radius?: number }

/** One corner of the region plus a rim of 2 px, so the edge of a one-colour region is part of the search. */
const RIM = 2;

/**
 * Finds where the content of `rect` sits in the candidate. The top-left and the bottom-right corner are
 * searched separately: their common offset is the position error, their difference the size error.
 */
export function locateRegion(reference: RgbaImage, candidate: RgbaImage, rect: Rect, options: LocateOptions = {}): RegionLocation {
  assertSameSize(reference, candidate);
  checkRegion(rect, reference.width, reference.height, 'to locate');
  const { width, height } = reference;
  const tolerance = options.tolerance ?? PIXEL_TOLERANCE;
  const radius = options.radius ?? 16;
  const map = options.map ?? new Uint8Array(width * height);
  const x0 = Math.max(0, rect.x - RIM);
  const y0 = Math.max(0, rect.y - RIM);
  const outer: Rect = {
    x: x0, y: y0,
    width: Math.min(width, rect.x + rect.width + RIM) - x0,
    height: Math.min(height, rect.y + rect.height + RIM) - y0,
  };
  if (identical(reference, candidate, outer, map)) {
    return { status: 'exact', dx: 0, dy: 0, dw: 0, dh: 0, ambiguous: false };
  }
  const first = cornerPatch(reference, outer, map, 'top-left');
  const last = cornerPatch(reference, outer, map, 'bottom-right');
  if (!first || !last) return { status: 'flat', dx: 0, dy: 0, dw: 0, dh: 0, ambiguous: true };
  const a = search(reference, candidate, first, map, radius, tolerance);
  const b = search(reference, candidate, last, map, radius, tolerance);
  if (!a || !b) return { status: 'not-found', dx: 0, dy: 0, dw: 0, dh: 0, ambiguous: false };
  return {
    status: a.cost === 0 && b.cost === 0 ? 'exact' : 'near',
    dx: a.dx, dy: a.dy, dw: b.dx - a.dx, dh: b.dy - a.dy, ambiguous: a.ambiguous || b.ambiguous,
  };
}

function identical(reference: RgbaImage, candidate: RgbaImage, rect: Rect, map: Uint8Array): boolean {
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const i = y * reference.width + x;
      if (!map[i] && pixelDelta(reference.data, i * 4, candidate.data, i * 4) !== 0) return false;
    }
  }
  return true;
}

/**
 * Grows from the corner until the patch has contrast both along x and along y. It stops at half the
 * region while it can, because a patch with both opposite edges cannot tell a move from a resize.
 */
function cornerPatch(image: RgbaImage, outer: Rect, map: Uint8Array, corner: 'top-left' | 'bottom-right'): Rect | undefined {
  let found: Rect | undefined;
  let whole = false;
  for (let size = 24; ; size *= 2) {
    const w = Math.min(size, whole ? outer.width : Math.ceil(outer.width / 2));
    const h = Math.min(size, whole ? outer.height : Math.ceil(outer.height / 2));
    const patch: Rect = corner === 'top-left'
      ? { x: outer.x, y: outer.y, width: w, height: h }
      : { x: outer.x + outer.width - w, y: outer.y + outer.height - h, width: w, height: h };
    const contrast = patchContrast(image, patch, map);
    if (contrast.x || contrast.y) found = patch;
    const done = (w < size && h < size) || size >= 384;
    if ((contrast.x && contrast.y) || (done && (found || whole))) return found;
    if (done) { whole = true; size = 12; }
  }
}

function patchContrast(image: RgbaImage, patch: Rect, map: Uint8Array): { x: boolean; y: boolean } {
  let alongX = 0; let alongY = 0;
  for (let y = patch.y; y < patch.y + patch.height; y++) {
    for (let x = patch.x; x < patch.x + patch.width; x++) {
      const i = y * image.width + x;
      if (map[i]) continue;
      if (x > patch.x && pixelDelta(image.data, i * 4, image.data, (i - 1) * 4) > PIXEL_TOLERANCE) alongX++;
      if (y > patch.y && pixelDelta(image.data, i * 4, image.data, (i - image.width) * 4) > PIXEL_TOLERANCE) alongY++;
    }
  }
  return { x: alongX > 2, y: alongY > 2 };
}

interface Hit { dx: number; dy: number; cost: number; ambiguous: boolean }

function search(reference: RgbaImage, candidate: RgbaImage, patch: Rect, map: Uint8Array, radius: number, tolerance: number): Hit | undefined {
  const { width, height } = reference;
  const offsets: [number, number][] = [];
  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) offsets.push([dx, dy]);
  offsets.sort((p, q) => Math.abs(p[0]) + Math.abs(p[1]) - Math.abs(q[0]) - Math.abs(q[1]));
  let best: Hit | undefined;
  for (const [dx, dy] of offsets) {
    if (patch.x + dx < 0 || patch.y + dy < 0 || patch.x + dx + patch.width > width || patch.y + dy + patch.height > height) continue;
    const limit = best ? best.cost : Infinity;
    let cost = 0;
    for (let y = patch.y; y < patch.y + patch.height && cost <= limit; y++) {
      for (let x = patch.x; x < patch.x + patch.width; x++) {
        const i = y * width + x;
        if (map[i]) continue;
        // Capped, so that one bright wrong pixel does not outweigh a whole edge.
        cost += Math.min(64, pixelDelta(reference.data, i * 4, candidate.data, ((y + dy) * width + x + dx) * 4));
      }
    }
    if (!best || cost < best.cost) best = { dx, dy, cost, ambiguous: false };
    else if (cost === best.cost) best.ambiguous = true;
  }
  if (!best) return undefined;
  let compared = 0; let matching = 0;
  for (let y = patch.y; y < patch.y + patch.height; y++) {
    for (let x = patch.x; x < patch.x + patch.width; x++) {
      const i = y * width + x;
      if (map[i]) continue;
      compared++;
      if (pixelDelta(reference.data, i * 4, candidate.data, ((y + best.dy) * width + x + best.dx) * 4) <= tolerance) matching++;
    }
  }
  return compared > 0 && matching >= compared * 0.8 ? best : undefined;
}

const CELL = 8;

function findClusters(delta: Uint8Array, width: number, height: number, tolerance: number): { rect: Rect; failing: number }[] {
  const cols = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const counts = new Uint32Array(cols * rows);
  for (let i = 0; i < delta.length; i++) {
    if (delta[i]! > tolerance) counts[Math.floor(Math.floor(i / width) / CELL) * cols + Math.floor((i % width) / CELL)]!++;
  }
  const seen = new Uint8Array(counts.length);
  const out: { rect: Rect; failing: number }[] = [];
  for (let start = 0; start < counts.length; start++) {
    if (!counts[start] || seen[start]) continue;
    seen[start] = 1;
    const queue = [start];
    let failing = 0; let left = cols; let right = 0; let top = rows; let bottom = 0;
    while (queue.length > 0) {
      const cell = queue.pop()!;
      const cx = cell % cols; const cy = Math.floor(cell / cols);
      failing += counts[cell]!;
      left = Math.min(left, cx); right = Math.max(right, cx); top = Math.min(top, cy); bottom = Math.max(bottom, cy);
      for (let ny = Math.max(0, cy - 1); ny <= Math.min(rows - 1, cy + 1); ny++) {
        for (let nx = Math.max(0, cx - 1); nx <= Math.min(cols - 1, cx + 1); nx++) {
          const next = ny * cols + nx;
          if (counts[next] && !seen[next]) { seen[next] = 1; queue.push(next); }
        }
      }
    }
    out.push({
      failing,
      rect: {
        x: left * CELL, y: top * CELL,
        width: Math.min(width, (right + 1) * CELL) - left * CELL, height: Math.min(height, (bottom + 1) * CELL) - top * CELL,
      },
    });
  }
  return out.sort((a, b) => b.failing - a.failing);
}

/** Black where equal, grey up to the tolerance, red to white above it, dark blue under a mask. */
export function differenceImage(result: CompareResult): RgbaImage {
  const image = createImage(result.width, result.height);
  for (let i = 0, at = 0; i < result.delta.length; i++, at += 4) {
    const d = result.delta[i]!;
    let r = 0; let g = 0; let b = 0;
    if (result.maskMap[i]) b = 96;
    else if (d > result.tolerance) { r = 255; g = b = Math.min(255, d); }
    else r = g = b = Math.round((d / Math.max(1, result.tolerance)) * 96);
    image.data[at] = r; image.data[at + 1] = g; image.data[at + 2] = b; image.data[at + 3] = 255;
  }
  return image;
}

/** The capture in dim grey, with cells coloured by their share of failing pixels: yellow = few, red = many. */
export function heatMap(reference: RgbaImage, result: CompareResult, cell = 16): RgbaImage {
  const { width, height } = result;
  const image = createImage(width, height);
  for (let cy = 0; cy < height; cy += cell) {
    for (let cx = 0; cx < width; cx += cell) {
      const x1 = Math.min(width, cx + cell); const y1 = Math.min(height, cy + cell);
      let failing = 0; let compared = 0;
      for (let y = cy; y < y1; y++) for (let x = cx; x < x1; x++) {
        if (result.maskMap[y * width + x]) continue;
        compared++;
        if (result.delta[y * width + x]! > result.tolerance) failing++;
      }
      const heat = compared ? failing / compared : 0;
      for (let y = cy; y < y1; y++) for (let x = cx; x < x1; x++) {
        const at = (y * width + x) * 4;
        const grey = (reference.data[at]! * 0.3 + reference.data[at + 1]! * 0.59 + reference.data[at + 2]! * 0.11) * 0.4;
        const mix = heat > 0 ? 0.45 + 0.4 * heat : 0;
        image.data[at] = grey * (1 - mix) + 255 * mix;
        image.data[at + 1] = grey * (1 - mix) + 220 * (1 - heat) * mix;
        image.data[at + 2] = result.maskMap[y * width + x] ? 120 : grey * (1 - mix);
        image.data[at + 3] = 255;
      }
    }
  }
  return image;
}

export interface LayoutDifference {
  id: string;
  problem: 'missing' | 'extra' | 'moved';
  dx?: number; dy?: number; dw?: number; dh?: number;
}

/** Compares measured rectangles with what a pack says it drew (`PackView.regions()`). 0 px tolerance. */
export function compareLayout(measured: readonly NamedRect[], drawn: readonly Pick<SceneRegion, 'id' | 'rect'>[]): LayoutDifference[] {
  const byId = new Map(drawn.map((r) => [r.id, r.rect]));
  const known = new Set(measured.map((r) => r.id));
  const out: LayoutDifference[] = [];
  for (const { id, rect } of measured) {
    const other = byId.get(id);
    if (!other) { out.push({ id, problem: 'missing' }); continue; }
    const dx = other.x - rect.x; const dy = other.y - rect.y;
    const dw = other.width - rect.width; const dh = other.height - rect.height;
    if (dx || dy || dw || dh) out.push({ id, problem: 'moved', dx, dy, dw, dh });
  }
  for (const { id } of drawn) if (!known.has(id)) out.push({ id, problem: 'extra' });
  return out;
}

/** Plain text summary for the command line and test output. */
export function formatResult(result: CompareResult): string {
  const lines = [
    `${result.pass ? 'PASS' : 'FAIL'}  ${(result.share * 100).toFixed(3)} % of ${result.comparedPixels} pixels within ${result.tolerance} steps (99 % needed), ${result.maskedPixels} masked, largest difference ${result.maxDelta}`,
  ];
  for (const r of result.regions) {
    const l = r.location;
    const place = l.status === 'not-found' ? 'not found within the search radius'
      : l.status === 'flat' ? 'position cannot be measured'
      : `${l.status}, offset ${l.dx},${l.dy} px, size ${l.dw},${l.dh} px${l.ambiguous ? ' (several places fit)' : ''}`;
    lines.push(`  ${r.pass ? 'pass' : 'FAIL'}  ${r.id}: ${place}; ${(r.share * 100).toFixed(2)} % of its pixels match`);
  }
  for (const c of result.clusters.slice(0, 10)) lines.push(`  differs at ${c.rect.x},${c.rect.y} ${c.rect.width} x ${c.rect.height}: ${c.failing} pixels`);
  if (result.clusters.length > 10) lines.push(`  and ${result.clusters.length - 10} smaller areas`);
  for (const w of result.warnings) lines.push(`  note: ${w}`);
  return lines.join('\n');
}
