import type { FirmwareModule, GeometryRecord } from '@aptio/contracts';

/** AMI's Setup driver, which answers for the items of ASUS's tweaker pages. */
const SETUP = '899407D7-99FE-43D8-9A21-79EC328CAC21';
export const ASUS_FIELDS = 'asus/number-fields';
const RECORD = 0x68;
const MAX_FIELDS = 4000;
const WIDTHS = [1, 2, 4];

/**
 * Ratios, voltages and timings on ASUS boards are text questions. The Setup driver keeps one record of 68h bytes for each, the same
 * from P67 to Z890 and on all AMD boards:
 *
 *     00h question id     04h GUID of the variable     18h address of its name     20h place of the text     28h place of the number
 *     30h size of the variable     38h bytes of the number     3Ch highest, lowest, step, divisor, first stored number, its step
 *     54h four positions from which the text changes its colour
 *
 * From Z690 on the byte after 38h holds the size of the text. On Z890 a divisor of the step follows the step, which moves the rest to
 * the last word of the record; everywhere else that word is 0. P8Z77-V 1a560 with 3eb0,
 * 3ad4 and 3bc8; B450M-A 1b0c; Z890 Apex 349e4 and 34ad8.
 *
 * Rampage boards have a second table for values around 0, such as the skew of a clock. It ends with the bytes of the number, the highest
 * and the lowest value (Rampage IV Extreme 1e650 with 7c34 and 7ba8). These fields get the property "signed".
 *
 * One record per field: widget `id:place of the text:size of the variable`, value = place of the number, text = bytes of the number,
 * highest, lowest, step, divisor of the step, divisor, first stored number, its step and the four positions.
 */
export function readAsusFields(modules: FirmwareModule[]): GeometryRecord[] {
  const out: GeometryRecord[] = [];
  for (const m of modules) {
    if (m.guid !== SETUP) continue;
    for (const s of m.sections) {
      if (s.kind !== 'pe32') continue;
      const d = s.data;
      const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
      const u32 = (o: number): number => v.getUint32(o, true);
      for (let at = 0; at + RECORD <= d.length && out.length < MAX_FIELDS; at += 4) {
        const id = u32(at);
        if (id === 0 || id > 0xffff || u32(at + 0x24) !== 0 || u32(at + 0x2c) !== 0 || u32(at + 0x34) !== 0) continue;
        const [text, number, size, kind] = [u32(at + 0x20), u32(at + 0x28), u32(at + 0x30), u32(at + 0x38)];
        if (size === 0 || size > 0x10000 || text >= size || number >= size || u32(at + 0x18) === 0 || u32(at + 0x1c) > 1) continue;
        const wide = kind > 0xff;
        if (kind > 0xffff || !WIDTHS.includes(kind & 0xff) || (wide && ((kind >> 8) < 4 || (kind >> 8) > 0x60))) continue;
        const parted = u32(at + 0x64) !== 0;
        const n = Array.from({ length: parted ? 11 : 10 }, (_, i) => u32(at + 0x3c + i * 4));
        if (!parted) n.splice(3, 0, 1);
        const [max, min, step, part, divisor, , stored] = n as [number, number, number, number, number, number, number];
        if (!wide && (min | 0) < 0 && (max | 0) > 0 && max <= 0x7fff && (min | 0) >= -0x8000 && step === 1) {
          out.push({ page: ASUS_FIELDS, widget: `${id}:${text}:${size}`, property: 'signed', value: number, text: [kind, max, min | 0].join(), origin: { tag: 'extracted', moduleGuid: m.guid, offset: at } });
          continue;
        }
        if (max < min || max === 0 || step === 0 || part === 0 || part > 1000 || stored === 0 || !/^10*$/.test(String(divisor)) || divisor > 1_000_000_000) continue;
        out.push({ page: ASUS_FIELDS, widget: `${id}:${text}:${size}`, property: 'field', value: number, text: [kind & 0xff, ...n].join(), origin: { tag: 'extracted', moduleGuid: m.guid, offset: at } });
      }
      if (out.length > 0) {
        // On boards from P67 to Z77, A85X and AM3+ a typed 0 means "Auto": test ecx, ecx / jne / and qword [r9], 0 / jmp.
        const at = findZero(d);
        out.push({ page: ASUS_FIELDS, widget: 'typing', property: 'zeroIsAuto', value: at < 0 ? 0 : 1, origin: { tag: 'extracted', moduleGuid: m.guid, ...(at < 0 ? {} : { offset: at }) } });
      }
    }
  }
  return out;
}

function findZero(d: Uint8Array): number {
  // Behind the line that adds a digit, `lea ecx, [rax + rcx * 2 - 30h]`.
  let digit = -1;
  for (let i = 0; i + 9 <= d.length; i++) {
    if (d[i] === 0x8d && (d[i + 1]! & 0xc7) === 0x44 && d[i + 2] === 0x48 && d[i + 3] === 0xd0) digit = i;
    if (digit < 0 || i - digit > 0x90) continue;
    if (d[i] === 0x85 && (d[i + 1]! & 0xc0) === 0xc0 && d[i + 2] === 0x75 && d[i + 3] === 6 && d[i + 4] === 0x49 && d[i + 5] === 0x83 && (d[i + 6]! & 0xf8) === 0x20 && d[i + 7] === 0 && d[i + 8] === 0xeb) return i;
  }
  return -1;
}
