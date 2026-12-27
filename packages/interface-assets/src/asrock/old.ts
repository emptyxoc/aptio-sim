import type { GeometryRecord } from '@aptio/contracts';
import { ByteReader } from '../common/index.ts';

export const ASROCK_OLD = 'asrock-old';
const FOLDER = 0x755b767f;

/**
 * ASRock's setup before the 90 series (Z68 to Z87, FM1 to FM2+, Bay Trail) has no table of positions. Each picture is
 * drawn by a function that builds the picture's GUID from constants; the place or the colour follows as another constant.
 * Read as data: the first fitting constants behind the first four bytes of the GUID.
 */
const FIELDS: { near: number; name: string[]; from: number[]; to: number[] }[] = [
  // Bar of the focused row, behind the folder picture.
  { near: FOLDER, name: ['focusBar'], from: [0x10000], to: [0xfefefd] },
  { near: 0xa1193cff, name: ['back.y', 'back.x'], from: [100, 0], to: [220, 60] },
  { near: 0x4a7c6e15, name: ['help.x', 'help.y'], from: [600, 100], to: [800, 320] },
  { near: 0x94be4a0e, name: ['qr.a', 'qr.b'], from: [500, 500], to: [1000, 1000] },
  { near: 0x7b46002d, name: ['sound.x', 'sound.y'], from: [500, 700], to: [700, 767] },
];

/** `code` is the program section of AMITSE. */
export function readAsrockOld(code: Uint8Array, moduleGuid: string): GeometryRecord[] {
  const r = new ByteReader(code);
  const out: GeometryRecord[] = [];
  for (const f of FIELDS) {
    const at = find(code, f.near);
    if (at < 0) continue;
    const values = constants(r, at + 4, f.near === FOLDER ? 0x900 : 0x260);
    const found: { value: number; at: number }[] = [];
    let i = 0;
    for (let k = 0; k < f.name.length; k++) {
      while (i < values.length && (values[i]!.value < f.from[k]! || values[i]!.value > f.to[k]!)) i++;
      if (i >= values.length) break;
      found.push(values[i++]!);
    }
    if (found.length !== f.name.length) continue;
    found.forEach((c, k) => out.push({ widget: ASROCK_OLD, property: f.name[k]!, value: c.value, origin: { tag: 'extracted', moduleGuid, offset: c.at } }));
  }
  return out;
}

function find(d: Uint8Array, value: number): number {
  const first = value & 0xff;
  for (let i = d.indexOf(first); i >= 0 && i + 4 <= d.length; i = d.indexOf(first, i + 1)) {
    if (d[i + 1] === ((value >>> 8) & 0xff) && d[i + 2] === ((value >>> 16) & 0xff) && d[i + 3] === value >>> 24) return i;
  }
  return -1;
}

/** Constants put into a register other than eax (which carries the rest of the GUID), or into a stack slot. */
function constants(r: ByteReader, from: number, span: number): { value: number; at: number }[] {
  const d = r.data;
  const out: { value: number; at: number }[] = [];
  for (let i = from; i < from + span && r.has(i, 9); i++) {
    const op = d[i]!;
    let at = -1;
    if ((op >= 0xb9 && op <= 0xbf) || (op === 0xb8 && d[i - 1] === 0x41)) at = i + 1;
    else if (op === 0xc7 && d[i + 1] === 0x44 && d[i + 2] === 0x24) at = i + 4;
    if (at < 0) continue;
    const value = r.u32(at);
    if (value >= 1 << 24) continue;
    out.push({ value, at });
    i = at + 3;
  }
  return out;
}
