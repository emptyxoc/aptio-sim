import { guidAt, u16, u24, u32, u8 } from './bytes.ts';
import { isStringPackageHeader } from './strings.ts';

/** UEFI 2.x package types used here. Framework packages keep their own numbers (2 = strings, 3 = forms). */
export const PKG_FORMS = 0x02;
export const PKG_STRINGS = 0x04;
export const PKG_END = 0xdf;

export type PackageFormat = 'uefi' | 'framework';

export interface PackageRef {
  format: PackageFormat;
  type: number;
  offset: number;
  length: number;
}

/**
 * Packages that belong together by position: a package list (header with total length, end mark),
 * or a run of loose packages without a gap, which is how the EDK II build writes its arrays.
 */
export interface PackageGroup {
  kind: 'list' | 'run';
  /** Where a list was found: through the PE resource directory or by structure. */
  via: 'resource' | 'scan';
  offset: number;
  listGuid?: string;
  packages: PackageRef[];
}

export interface Discovery {
  groups: PackageGroup[];
  packageCount: number;
  problems: { code: string; offset: number; message: string }[];
}

/** Shared by all modules of one image, so hostile input cannot make the search quadratic. */
export interface Budget {
  opcodes: number;
  packages: number;
  /** Conditions listed at items: items times nesting depth, so it can grow far beyond the opcode count. */
  conditions: number;
}

export function newBudget(): Budget {
  // The largest local images need about 90 000 opcodes and 310 packages.
  return { opcodes: 10_000_000, packages: 4_000, conditions: 5_000_000 };
}

export function discoverPackages(d: Uint8Array, budget: Budget): Discovery {
  const out: Discovery = { groups: [], packageCount: 0, problems: [] };
  const taken: { start: number; end: number }[] = [];
  const addGroup = (g: PackageGroup, end: number): void => {
    out.groups.push(g);
    out.packageCount += g.packages.length;
    budget.packages -= g.packages.length;
    taken.push({ start: g.offset, end });
  };

  for (const o of hiiResourceOffsets(d)) {
    let p = o.start;
    while (p + 24 <= o.end && budget.packages > 0) {
      const list = readPackageList(d, p, Math.min(o.end, d.length), budget);
      if (!list) {
        if (p === o.start) out.problems.push({ code: 'hii-resource-damaged', offset: p, message: 'the HII resource holds no valid package list' });
        break;
      }
      addGroup({ kind: 'list', via: 'resource', offset: p, listGuid: list.guid, packages: list.packages }, list.end);
      p = list.end;
    }
  }
  taken.sort((a, b) => a.start - b.start);
  const known = taken.slice();

  let run: PackageGroup | null = null;
  let runEnd = -1;
  let k = 0;
  let i = 0;
  const last = d.length - 8;
  while (i <= last) {
    while (k < known.length && known[k]!.end <= i) k++;
    if (k < known.length && i >= known[k]!.start) { i = known[k]!.end; continue; }
    const t = d[i + 3]!;
    // Framework headers are {u32 length, u16 type}; packages stay below 16 MB, so byte 3 is 0.
    if (t !== PKG_FORMS && t !== PKG_STRINGS && !(t === 0 && d[i + 5] === 0 && (d[i + 4] === 2 || d[i + 4] === 3))) { i++; continue; }
    const ref = t === 0 ? frameworkPackageAt(d, i, budget, out) : uefiPackageAt(d, i, budget, out);
    if (budget.opcodes < 0) break;
    if (!ref) { i++; continue; }
    if (budget.packages <= 0) {
      out.problems.push({ code: 'hii-package-limit', offset: i, message: 'too many HII packages, the rest is ignored' });
      break;
    }
    if (ref.format === 'uefi' && ref.offset >= 20 && (runEnd !== ref.offset)) {
      const list = readPackageList(d, ref.offset - 20, d.length, budget);
      if (list) {
        addGroup({ kind: 'list', via: 'scan', offset: ref.offset - 20, listGuid: list.guid, packages: list.packages }, list.end);
        i = list.end;
        run = null;
        continue;
      }
    }
    if (run && runEnd === ref.offset && run.packages[0]!.format === ref.format) {
      run.packages.push(ref);
      out.packageCount++;
      budget.packages--;
    } else {
      run = { kind: 'run', via: 'scan', offset: ref.offset, packages: [ref] };
      addGroup(run, ref.offset + ref.length);
    }
    runEnd = ref.offset + ref.length;
    i = runEnd;
  }
  if (budget.opcodes < 0) {
    out.problems.unshift({ code: 'form-opcode-limit', offset: i, message: 'too many form opcodes, the rest is ignored' });
  }
  out.groups.sort((a, b) => a.offset - b.offset);
  return out;
}

function uefiPackageAt(d: Uint8Array, p: number, budget: Budget, out: Discovery): PackageRef | null {
  const length = u24(d, p);
  if (d[p + 3] === PKG_STRINGS) {
    if (length > 48 && isStringPackageHeader(d, p, d.length)) return { format: 'uefi', type: PKG_STRINGS, offset: p, length };
    // Same header with an end outside the data: a cut-off module.
    if (p + length > d.length && length > 48 && p + 48 <= d.length && u32(d, p + 4) < 174 && u32(d, p + 4) >= 48 && u32(d, p + 4) === u32(d, p + 8)) {
      out.problems.push({ code: 'string-package-truncated', offset: p, message: 'string package ends outside the module' });
    }
    return null;
  }
  if (!looksLikeFormSet(d, p + 4) || length < 4 + 0x16 + 2) return null;
  const truncated = p + length > d.length;
  const bad = truncated ? 'form package ends outside the module' : checkIfrChain(d, p + 4, p + length, budget);
  if (bad) {
    if (startsLikeForms(d, p + 4)) out.problems.push({ code: truncated ? 'form-package-truncated' : 'form-package-damaged', offset: p, message: bad });
    return null;
  }
  return { format: 'uefi', type: PKG_FORMS, offset: p, length };
}

/** FormSet opcode with scope bit and a length that agrees with its class GUID count. */
function looksLikeFormSet(d: Uint8Array, o: number): boolean {
  if (d[o] !== 0x0e || (u8(d, o + 1) & 0x80) === 0) return false;
  const len = u8(d, o + 1) & 0x7f;
  if (len === 0x16) return true;
  return len === 0x17 + 16 * (u8(d, o + 0x16) & 0x03);
}

/** Random data passes the form set test now and then. Real forms go on with stores and a form. */
function startsLikeForms(d: Uint8Array, start: number): boolean {
  let o = start + (u8(d, start + 1) & 0x7f);
  for (let n = 0; n < 6; n++) {
    const op = u8(d, o);
    const len = u8(d, o + 1) & 0x7f;
    if (len < 2 || o + len > d.length || op === 0 || op > 0x64) return false;
    if (op === 0x01) return len === 6;
    o += len;
  }
  return true;
}

/** Walks all opcodes. Null when they end exactly at `end` with every scope closed. */
export function checkIfrChain(d: Uint8Array, start: number, end: number, budget: Budget): string | null {
  let o = start;
  let depth = 0;
  let op = 0;
  while (o < end) {
    if (--budget.opcodes < 0) return 'opcode limit reached';
    if (o + 2 > end) return `opcode cut off at 0x${o.toString(16)}`;
    op = d[o]!;
    const lb = d[o + 1]!;
    const len = lb & 0x7f;
    if (len < 2 || o + len > end) return `opcode 0x${op.toString(16)} at 0x${o.toString(16)} has a bad length`;
    if (op === 0x29) {
      if (--depth < 0) return `end mark without scope at 0x${o.toString(16)}`;
    } else if (lb & 0x80) depth++;
    o += len;
  }
  if (op !== 0x29) return 'form package does not end with an end mark';
  return depth === 0 ? null : `${depth} scopes are still open at the end`;
}

function frameworkPackageAt(d: Uint8Array, p: number, budget: Budget, out: Discovery): PackageRef | null {
  const length = u32(d, p);
  const type = u16(d, p + 4);
  if (p + length > d.length) return null;
  if (type === 3) {
    // FormSet is 36 bytes in this format; the package ends with EndFormSet.
    if (length < 6 + 0x24 + 2 || d[p + 6] !== 0x0e || d[p + 7] !== 0x24) return null;
    if (d[p + length - 2] !== 0x0d || d[p + length - 1] !== 0x02) return null;
    let o = p + 6;
    while (o < p + length) {
      if (--budget.opcodes < 0) return null;
      const len = u8(d, o + 1);
      if (len < 2 || o + len > p + length) {
        out.problems.push({ code: 'form-package-damaged', offset: p, message: `Framework opcode at 0x${o.toString(16)} has a bad length` });
        return null;
      }
      o += len;
    }
    return { format: 'framework', type, offset: p, length };
  }
  const n = u32(d, p + 14);
  if (length < 24 || n < 2 || n > 0xffff || 22 + n * 4 > length) return null;
  if (u32(d, p + 6) >= length || u32(d, p + 10) >= length) return null;
  // Offsets count from the package start; the language name is the first string.
  let prev = 22 + n * 4 - 1;
  budget.opcodes -= Math.min(n, 64);
  if (budget.opcodes < 0) return null;
  for (let k = 0; k < n; k++) {
    const off = u32(d, p + 22 + k * 4);
    if (off <= prev && !(k > 0 && off === prev)) return null;
    if (off + 2 > length) return null;
    prev = off;
  }
  if (u16(d, p + length - 2) !== 0) return null;
  return { format: 'framework', type, offset: p, length };
}

function readPackageList(d: Uint8Array, p: number, limit: number, budget: Budget): { guid: string; packages: PackageRef[]; end: number } | null {
  if (p < 0 || p + 24 > limit) return null;
  const total = u32(d, p + 16);
  const end = p + total;
  if (total < 24 || end > limit) return null;
  const packages: PackageRef[] = [];
  let o = p + 20;
  while (o + 4 <= end) {
    if (--budget.opcodes < 0 || packages.length >= budget.packages) return null;
    const length = u24(d, o);
    const type = d[o + 3]!;
    if (length < 4 || o + length > end) return null;
    if (type === PKG_END) {
      if (length !== 4 || o + 4 !== end) return null;
      return packages.length ? { guid: guidAt(d, p), packages, end } : null;
    }
    if (!((type >= 1 && type <= 9) || type >= 0xe0)) return null;
    if (type === PKG_FORMS && checkIfrChain(d, o + 4, o + length, budget)) return null;
    if (type === PKG_STRINGS && !isStringPackageHeader(d, o, end)) return null;
    packages.push({ format: 'uefi', type, offset: o, length });
    o += length;
  }
  return null;
}

/** File ranges of 'HII' resources in a PE image. Empty for TE images, which have no resource directory. */
export function hiiResourceOffsets(d: Uint8Array): { start: number; end: number }[] {
  if (d.length < 0x100 || u16(d, 0) !== 0x5a4d) return [];
  const pe = u32(d, 0x3c);
  if (pe + 0x80 > d.length || u32(d, pe) !== 0x4550) return [];
  const sectionCount = Math.min(u16(d, pe + 6), 96);
  const optSize = u16(d, pe + 20);
  const opt = pe + 24;
  const magic = u16(d, opt);
  const dirs = opt + (magic === 0x20b ? 112 : magic === 0x10b ? 96 : -1);
  if (dirs < opt || u32(d, dirs - 4) < 3) return [];
  const rsrcRva = u32(d, dirs + 16);
  if (rsrcRva === 0) return [];
  const table = opt + optSize;
  const toFile = (rva: number): number => {
    for (let i = 0; i < sectionCount; i++) {
      const s = table + i * 40;
      if (s + 40 > d.length) break;
      const va = u32(d, s + 12);
      const size = Math.max(u32(d, s + 8), u32(d, s + 16));
      if (rva >= va && rva < va + size) return rva - va + u32(d, s + 20);
    }
    return -1;
  };
  const root = toFile(rsrcRva);
  if (root < 0 || root + 16 > d.length) return [];
  const found: { start: number; end: number }[] = [];
  const named = Math.min(u16(d, root + 12), 64);
  for (let i = 0; i < named; i++) {
    const e = root + 16 + i * 8;
    const nameOff = root + (u32(d, e) & 0x7fffffff);
    if (u16(d, nameOff) !== 3 || u16(d, nameOff + 2) !== 0x48 || u16(d, nameOff + 4) !== 0x49 || u16(d, nameOff + 6) !== 0x49) continue;
    collectLeaves(d, root, u32(d, e + 4), 0, toFile, found);
  }
  return found;
}

function collectLeaves(
  d: Uint8Array, root: number, entry: number, depth: number, toFile: (rva: number) => number,
  found: { start: number; end: number }[],
): void {
  const at = root + (entry & 0x7fffffff);
  if (at + 16 > d.length || depth > 3 || found.length >= 64) return;
  if ((entry & 0x80000000) === 0) {
    const start = toFile(u32(d, at));
    const end = start + u32(d, at + 4);
    if (start >= 0 && end <= d.length && end > start) found.push({ start, end });
    return;
  }
  const n = Math.min(u16(d, at + 12) + u16(d, at + 14), 64);
  for (let i = 0; i < n; i++) collectLeaves(d, root, u32(d, at + 16 + i * 8 + 4), depth + 1, toFile, found);
}
