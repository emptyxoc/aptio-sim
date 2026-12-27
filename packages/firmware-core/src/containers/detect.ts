import { DEFAULT_LIMITS, FirmwareError } from '@aptio/contracts';
import type { ContainerInfo, DetectResult, Limits, RejectFamily, Warning } from '@aptio/contracts';
import { hexSize, mb, u32 } from './bytes.ts';
import { openCapsule } from './capsule.ts';
import { openFlashTool } from './flash-tool.ts';
import { findPfat, unpackPfat } from './pfat.ts';
import { inspectRaw } from './raw.ts';
import { extractZipEntry, isZip, readZipDirectory } from './zip.ts';
import type { ZipEntry } from './zip.ts';

const MAX_NESTING = 5;
const MAX_INSPECTED = 24;
/** Smaller ZIP entries are tools and text files, never a complete BIOS. */
const MIN_IMAGE = 0x40000;
const SEPARATOR = '!/';

type Inner =
  | { status: 'ok'; score: number; fileName: string; bytes: Uint8Array; containers: ContainerInfo[]; warnings: Warning[] }
  | Exclude<DetectResult, { status: 'ok' }>;

/**
 * Finds out what a file is, by content only, and removes wrappers down to the flash image.
 * `zipEntry` is a path from an earlier `choose` answer.
 */
export function detect(fileName: string, bytes: Uint8Array, zipEntry?: string, limits?: Partial<Limits>): DetectResult {
  const all: Limits = { ...DEFAULT_LIMITS, ...limits };
  let result: Inner;
  try {
    result = open(fileName, bytes, zipEntry, all, { output: 0 }, 0);
  } catch (err) {
    if (!(err instanceof FirmwareError)) throw err;
    result = rejectError(err);
  }
  if (result.status !== 'ok') return result;
  return { status: 'ok', fileName: result.fileName, bytes: result.bytes, containers: result.containers, warnings: result.warnings };
}

function rejectError(err: FirmwareError): Inner {
  const family: RejectFamily = /(size|ratio|entries|depth|output)$/.test(err.code) ? 'too-large'
    : /(encrypted|method|64)$/.test(err.code) ? 'unsupported-container' : 'damaged';
  const title = family === 'too-large' ? 'File exceeds the limits' : family === 'damaged' ? 'Damaged file' : 'File cannot be opened';
  const hint = family === 'damaged' ? ' Download the file again.' : '';
  return { status: 'reject', family, title, explanation: err.message + hint };
}

function open(fileName: string, bytes: Uint8Array, zipEntry: string | undefined, limits: Limits, budget: { output: number }, depth: number): Inner {
  if (bytes.length > limits.maxInputBytes) {
    return {
      status: 'reject', family: 'too-large', title: 'File too large',
      explanation: `The file has ${mb(bytes.length)}. BIOS files are at most 64 MB, and this app stops at ${mb(limits.maxInputBytes)}.`,
    };
  }
  if (depth > Math.min(MAX_NESTING, limits.maxDepth)) {
    throw new FirmwareError('container-depth', 'The file has too many wrappers inside each other.');
  }
  if (isZip(bytes)) return openZip(fileName, bytes, zipEntry, limits, budget, depth);

  const pfat = u32(bytes, 0) <= 0x10000 || bytes.length < 0x4000000 ? findPfat(bytes) : -1;
  if (pfat >= 0) {
    const pack = unpackPfat(bytes, pfat, limits);
    const inner = open(fileName, pack.image, undefined, limits, budget, depth + 1);
    return wrap(inner, {
      kind: 'ami-pfat',
      detail: `AMI BIOS Guard update, ${pack.files.length} files: ${pack.files.slice(0, 12).map((f) => f.name).join(', ')}`,
      payloadOffset: pfat, payloadSize: pack.image.length,
    }, [{
      code: 'pfat-order', severity: 'info',
      message: 'The parts of the AMI BIOS Guard file were joined in file order.',
    }]);
  }

  const capsule = openCapsule(bytes);
  if (capsule) {
    const inner = open(fileName, capsule.payload, undefined, limits, budget, depth + 1);
    return wrap(inner, capsule.container, capsule.warnings);
  }
  const tool = openFlashTool(bytes);
  if (tool) {
    const inner = open(fileName, tool.image, undefined, limits, budget, depth + 1);
    return wrap(inner, { kind: 'unknown', detail: `Windows flash tool with the flash image after the program`, payloadOffset: tool.offset, payloadSize: tool.image.length },
      tool.images > 1 ? [{ code: 'several-images', severity: 'info', message: `The flash tool holds ${tool.images} images. The first one is shown.` }] : []);
  }
  const raw = inspectRaw(bytes);
  return raw.status === 'ok' ? { ...raw, fileName } : raw;
}

function wrap(inner: Inner, container: ContainerInfo, warnings: Warning[]): Inner {
  if (inner.status !== 'ok') return inner;
  return { ...inner, containers: [container, ...inner.containers], warnings: [...warnings, ...inner.warnings] };
}

function openZip(fileName: string, bytes: Uint8Array, zipEntry: string | undefined, limits: Limits, budget: { output: number }, depth: number): Inner {
  const entries = readZipDirectory(bytes);
  const files = entries.filter((e) => !e.path.endsWith('/') && e.size > 0);
  const [wanted, rest] = splitPath(zipEntry);
  if (wanted !== undefined) {
    const entry = files.find((e) => e.path === wanted);
    if (!entry) return { status: 'reject', family: 'damaged', title: 'File not found in the ZIP', explanation: `The ZIP file has no "${wanted}".` };
    return openEntry(fileName, bytes, entry, rest, limits, budget, depth);
  }

  const large = files.filter((e) => e.size >= MIN_IMAGE).sort((a, b) => b.size - a.size).slice(0, MAX_INSPECTED);
  const found: { path: string; size: number; score: number; result: Inner }[] = [];
  let firstReject: Inner | null = null;
  for (const entry of large) {
    let result: Inner;
    try {
      result = openEntry(fileName, bytes, entry, undefined, limits, budget, depth);
    } catch (err) {
      if (!(err instanceof FirmwareError)) throw err;
      if (err.code === 'zip-output') throw err;
      result = rejectError(err);
    }
    if (result.status === 'ok') found.push({ path: entry.path, size: entry.size, score: result.score, result });
    else if (result.status === 'choose') {
      for (const c of result.candidates) {
        found.push({ path: `${entry.path}${SEPARATOR}${c.path}`, size: c.size, score: c.score, result });
      }
    } else if (!firstReject || rank(result) > rank(firstReject)) firstReject = result;
  }
  // Files without any AMI mark only count when nothing better is there.
  const best = Math.max(0, ...found.map((f) => f.score));
  const plausible = found.filter((f) => f.score >= 0.8 || f.score === best).sort((a, b) => b.score - a.score || b.size - a.size);
  const only = plausible.length === 1 ? plausible[0]! : null;
  if (only && only.result.status === 'ok') return only.result;
  if (plausible.length > 0) {
    return { status: 'choose', candidates: plausible.map(({ path, size, score }) => ({ path, size, score })) };
  }
  if (firstReject) return firstReject;
  return {
    status: 'reject', family: 'not-firmware', title: 'No BIOS file in this ZIP',
    explanation: files.length === 0 ? 'The ZIP file is empty.' : 'The ZIP file holds no file that is large enough to be a BIOS. It may be a driver or tool download.',
  };
}

function rank(r: Inner): number {
  if (r.status !== 'reject') return 9;
  if (r.family === 'not-firmware') return 0;
  return r.family === 'unsupported-container' ? 1 : r.family === 'encrypted' ? 2 : 3;
}

function splitPath(path: string | undefined): [string | undefined, string | undefined] {
  if (path === undefined) return [undefined, undefined];
  const cut = path.indexOf(SEPARATOR);
  return cut < 0 ? [path, undefined] : [path.slice(0, cut), path.slice(cut + SEPARATOR.length)];
}

function openEntry(zipName: string, bytes: Uint8Array, entry: ZipEntry, rest: string | undefined, limits: Limits, budget: { output: number }, depth: number): Inner {
  budget.output += entry.size;
  if (budget.output > limits.maxTotalOutputBytes) throw new FirmwareError('zip-output', 'The ZIP file expands to too much data.');
  const extracted = extractZipEntry(bytes, entry, limits);
  const name = entry.path.split(/[\\/]/).pop() ?? entry.path;
  const inner = open(name, extracted.bytes, rest, limits, budget, depth + 1);
  const warnings: Warning[] = extracted.crcOk ? [] : [{
    code: 'zip-crc', severity: 'warn', message: `"${entry.path}" does not match its checksum in the ZIP. The download may be damaged.`,
  }];
  return wrap(inner, {
    kind: 'zip', detail: `ZIP "${zipName}", file "${entry.path}" (${hexSize(entry.size)} bytes)`,
    payloadOffset: extracted.dataOffset, payloadSize: entry.size,
  }, warnings);
}
