import type { GeometryRecord } from '@aptio/contracts';

export const ASROCK_NUMBERS = 'asrock/number-items';
const MOST = 400;

/**
 * Setups before ASRock marked names with `{a1#` and `{fN#` keep two lists in AMITSE: numbers that write their default as "Auto"
 * (question ids, 2 bytes each) and numbers with decimals (id, digits, 0). A short function walks each list up to FFFFh
 * (Z97 OC Formula 356c and 3598). On the 12 images that have them the ids are those of number settings.
 */
export function readAsrockNumbers(d: Uint8Array, moduleGuid: string): GeometryRecord[] {
  const out: GeometryRecord[] = [];
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  for (let i = 16; i + 24 <= d.length; i++) {
    // mov ax, [list + n * 2] or mov dx, [list + n * 4]
    if (d[i] !== 0x66) continue;
    const op = (d[i + 1]! & 0xf0) === 0x40 ? i + 2 : i + 1;
    const scale = d[op + 2]! >> 6;
    if (d[op] !== 0x8b || (d[op + 1]! & 0xc7) !== 4 || (scale !== 1 && scale !== 2)) continue;
    let list = -1;
    for (let p = i - 7; p >= i - 14 && p >= 0 && list < 0; p--) {
      if ((d[p]! & 0xf0) === 0x40 && d[p + 1] === 0x8d && (d[p + 2]! & 0xc7) === 5) list = p + 7 + view.getInt32(p + 3, true);
    }
    // The address of the longer list is taken once, before the loop.
    for (let p = i - 15; p >= i - 30 && p >= 0 && list < 0; p--) {
      if ((d[p]! & 0xf0) === 0x40 && d[p + 1] === 0x8d && (d[p + 2]! & 0xc7) === 5) list = p + 7 + view.getInt32(p + 3, true);
    }
    if (list < 0 || list + 8 > d.length || !holdsEnd(d, i)) continue;
    const size = scale * 2;
    const items: { id: number; digits: number; at: number }[] = [];
    let at = list;
    for (; at + size <= d.length && items.length < MOST; at += size) {
      const id = view.getUint16(at, true);
      if (id === 0xffff) break;
      const digits = scale === 2 ? d[at + 2]! : 0;
      if (id === 0 || id >= 0x8000 || (scale === 2 && (digits < 1 || digits > 6 || d[at + 3] !== 0))) { items.length = 0; break; }
      items.push({ id, digits, at });
    }
    for (const x of items) out.push({ page: ASROCK_NUMBERS, widget: String(x.id), property: scale === 2 ? 'decimals' : 'auto', value: scale === 2 ? x.digits : 1, origin: { tag: 'extracted', moduleGuid, offset: x.at } });
  }
  return out;
}

/** `mov r32, FFFFh` next to the load. */
function holdsEnd(d: Uint8Array, at: number): boolean {
  for (let p = at - 8; p <= at + 2; p++) if (d[p] === 0xff && d[p + 1] === 0xff && d[p + 2] === 0 && d[p + 3] === 0) return true;
  return false;
}
