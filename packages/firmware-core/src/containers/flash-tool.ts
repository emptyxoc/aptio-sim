import { indexOfBytes, latin1, u16, u32 } from './bytes.ts';
import { findVolumes } from './raw.ts';

export interface FlashTool { offset: number; image: Uint8Array; images: number }

const SIZES = [0x200000, 0x400000, 0x800000, 0x1000000, 0x2000000];
const MAX_SECTIONS = 96;

/** Where the sections of a Windows program end in the file, or -1 when it is none. */
function endOfProgram(b: Uint8Array): number {
  if (b[0] !== 0x4d || b[1] !== 0x5a) return -1;
  const pe = u32(b, 0x3c);
  if (pe < 0x40 || pe > 0x10000 || u32(b, pe) !== 0x4550) return -1;
  const count = u16(b, pe + 6);
  const table = pe + 24 + u16(b, pe + 20);
  if (count < 1 || count > MAX_SECTIONS || table + count * 40 > b.length) return -1;
  let end = table + count * 40;
  for (let i = 0; i < count; i++) {
    const size = u32(b, table + i * 40 + 16);
    const at = u32(b, table + i * 40 + 20);
    if (size < 0 || at < 0 || at + size > b.length) return -1;
    end = Math.max(end, at + size);
  }
  return end;
}

/** The first instruction of the processor, 16 bytes before the end of the flash chip. */
function hasResetVector(b: Uint8Array, end: number): boolean {
  const at = end - 16;
  return b[at] === 0xe9 || b[at] === 0xea || (b[at + 2] === 0xe9 && (b[at] === 0x90 || b[at] === 0x0f));
}

/**
 * Flash tools of MSI (E7640VK5.exe, E7693V28.exe, E7793I40.exe): a Windows program with the plain flash image after its last
 * section, up to the end of the file. The first two hold two images of 8 MB; the first one is taken. The program is only read.
 */
export function openFlashTool(b: Uint8Array): FlashTool | null {
  const program = endOfProgram(b);
  if (program < 0 || indexOfBytes(b, latin1('_FVH'), program) < 0) return null;
  for (const total of [...SIZES].reverse()) {
    const offset = b.length - total;
    if (offset < program) continue;
    const tail = b.subarray(offset);
    if (!hasResetVector(tail, total)) continue;
    const volumes = findVolumes(tail);
    if (volumes.length === 0 || volumes.some((v) => v.offset % 0x1000 !== 0)) continue;
    const endsAt = (size: number): boolean => hasResetVector(tail, size) && volumes.some((v) => v.offset + v.length === size) && !volumes.some((v) => v.offset < size && v.offset + v.length > size);
    const size = SIZES.find((s) => s <= total && endsAt(s)) ?? total;
    return { offset, image: tail.subarray(0, size), images: total / size };
  }
  return null;
}
