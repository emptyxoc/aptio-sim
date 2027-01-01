import type { FirmwareModule, GeometryRecord } from '@aptio/contracts';
import type { ByteReader } from '../common/index.ts';
import type { PeImage } from './pe.ts';
import { rvaToOffset } from './pe.ts';

/** Page name of the records that say how a number setting is written. Widget: `<store offset>:<width>:<prompt id>`. */
export const NUMBER_TEXT_PAGE = 'gigabyte/number-text';
/** Widget of the record with the limits of AMD's graphics clock: value = highest, text = lowest and highest in MHz. */
export const GRAPHICS_CLOCK = 'graphics-clock';
/** Page name of the record with the form that fills the information panel. */
export const PANEL_PAGE = 'gigabyte/info-panel';

/** The overclocking service: AMITSE asks it for the text of a number (F2BB8606-47E2-4B26-86F7-3EEED25A7F47). */
const SERVICE = [0x06, 0x86, 0xbb, 0xf2, 0xe2, 0x47, 0x26, 0x4b, 0x86, 0xf7, 0x3e, 0xee, 0xd2, 0x5a, 0x7f, 0x47];
/** The interface CoolSetupDataDxe installs for the graphical setup. */
const PANEL_SERVICE = [0x36, 0xa2, 0xce, 0x2d, 0xe2, 0x24, 0x51, 0x43, 0xbf, 0xd6, 0x32, 0x50, 0xdb, 0x5a, 0x8d, 0xa4];
const LIST_END = 0xffff_fffa;
const MAX_RECORDS = 1024;

function find(data: Uint8Array, bytes: readonly number[], from = 0): number {
  const last = data.length - bytes.length;
  for (let i = data.indexOf(bytes[0]!, from); i >= 0 && i <= last; i = data.indexOf(bytes[0]!, i + 1)) {
    if (bytes.every((b, k) => b < 0 || data[i + k] === b)) return i;
  }
  return -1;
}

/**
 * The driver fills the limits of ratios and timings by code, as {flags, lowest, highest, step, divisor, default}. Only those of the graphics
 * clock are single constants: mov dword [rbx + n + 4], lowest / mov [rbx + n + 8], highest / mov [rbx + n], 21h (Auto, MHz).
 * X870 AORUS TACHYON ICE F10 ff60, X670E AORUS MASTER F9 ee78, B550 AORUS PRO AX F16a eddb.
 */
function readGraphicsClock(data: Uint8Array): { min: number; max: number; at: number } | null {
  const u32 = (o: number): number => (data[o]! | (data[o + 1]! << 8) | (data[o + 2]! << 16) | (data[o + 3]! << 24)) >>> 0;
  const store = (o: number): boolean => data[o] === 0xc7 && (data[o + 1]! & 0xf8) === 0x80 && data[o + 1] !== 0x84;
  for (let i = 0; i + 64 < data.length; i++) {
    if (!store(i) || !store(i + 10) || u32(i + 12) !== u32(i + 2) + 4) continue;
    const [min, max] = [u32(i + 6), u32(i + 16)];
    if (min < 100 || max <= min || max > 20_000) continue;
    for (let k = i + 20; k < i + 48; k++) if (store(k) && u32(k + 2) === u32(i + 2) - 4 && u32(k + 6) === 0x21) return { min, max, at: i };
  }
  return null;
}

/**
 * What each number setting shows for the values 0 and 1, from the item tables of the overclocking service.
 * Observed in X870 AORUS TACHYON ICE F10, X870 AORUS ELITE F13g and Z890 AORUS TACHYON ICE F2:
 * - item record: u32 store offset, u32 width, u32 text flags, u32 item flags, u64 unit text, u16 prompt id.
 *   Item flag 0x20 is set in every voltage-type item; their code writes "Auto" for 0, and "Normal" for 1
 *   unless text flag 0x2000 is set. Clock items write "Auto" for 0 when item flag 2 or 8 is set.
 * - behind an item record: u64 list of named values ({u32 position, u32, u64 text}). A driver record points to
 *   the item at +0x10 and to its drivers at +0: {probe code, provider}; the provider holds the steps at +0x20.
 *   Steps: {u64 {u32 first value, u32 step}, u64 register parts}; a part is {u64 register (shift at +8), u32 first,
 *   u32 last, u32 step, u32}. The parts only matter for the number of steps. Which driver fits is probed at
 *   run time; the first one is reported. Shown value = stored number - 1 (- 2 with "Normal") counted through the steps.
 * - list record: u32, u32 store offset, u16 width, u16 prompt id, ended by -6. Whether such an item has an
 *   "Auto" entry is set at run time, so the list only names the items. Some prompt ids are 0 or those of a
 *   neighbour (Z890): the service finds an item by its store offset.
 */
export function readNumberTexts(m: FirmwareModule, r: ByteReader, data: Uint8Array, pe: PeImage): GeometryRecord[] {
  if (find(data, SERVICE) < 0) return [];
  const out: GeometryRecord[] = [];
  const clock = readGraphicsClock(data);
  if (clock) out.push({ page: NUMBER_TEXT_PAGE, widget: GRAPHICS_CLOCK, property: 'limits', value: clock.max, text: `${clock.min},${clock.max}`, origin: { tag: 'extracted', moduleGuid: m.guid, offset: clock.at } });
  const put = (widget: string, property: string, value: number, offset: number): void => {
    out.push({ page: NUMBER_TEXT_PAGE, widget, property, value, origin: { tag: 'extracted', moduleGuid: m.guid, offset } });
  };
  // Z170X has the tables in .text and no data section.
  const separate = pe.sections.some((s) => s.name === '.data' || s.name === '.rdata');
  const tables = pe.sections.filter((s) => !separate || s.name !== '.text');
  const isWidth = (n: number): boolean => n === 1 || n === 2 || n === 4;
  /** RVA behind a pointer; null when it leaves the image. */
  const pointer = (o: number): number | null => {
    const rva = r.u32(o) + r.u32(o + 4) * 2 ** 32 - pe.imageBase;
    return rva > 0 && rva < 2 ** 32 ? rva : null;
  };
  const isUnit = (o: number): boolean => {
    if (r.u32(o) === 0 && r.u32(o + 4) === 0) return true;
    const rva = pointer(o);
    const at = rva === null ? null : rvaToOffset(pe, rva);
    if (at === null) return false;
    for (let i = 0; i < 8; i++) {
      if (!r.has(at + 2 * i, 2)) return false;
      const c = r.u16(at + 2 * i);
      if (c === 0) return i > 0;
      if ((c < 0x20 || c > 0x7e) && c !== 0xb0) return false;
    }
    return false;
  };
  const at64 = (o: number): number | null => {
    const rva = r.has(o, 8) ? pointer(o) : null;
    return rva === null ? null : rvaToOffset(pe, rva);
  };
  const text16 = (o: number | null): string => {
    let s = '';
    for (let i = 0; o !== null && i < 32 && r.has(o + 2 * i, 2) && r.u16(o + 2 * i) !== 0; i++) s += String.fromCharCode(r.u16(o + 2 * i));
    return /^[\x20-\x7e\xb0]*$/.test(s) ? s : '';
  };
  /** "first,step,count;..." of one driver, or null when the table does not hold together. */
  const readSteps = (list: number | null): string | null => {
    const runs: string[] = [];
    for (let o = list; o !== null && runs.length < 64; o += 16) {
      if (!r.has(o, 16)) return null;
      if (r.u32(o) === 0) return runs.length > 0 ? runs.join(';') : null;
      const range = at64(o);
      let part = at64(o + 8);
      if (range === null || part === null || !r.has(range, 8)) return null;
      let [low, high, add] = [0, 0, 0];
      for (let n = 0; n < 8 && r.has(part, 24) && r.u32(part) !== 0; n++, part += 24) {
        const register = at64(part);
        if (register === null || !r.has(register, 10)) return null;
        const shift = r.u8(register + 8);
        low |= r.u32(part + 8) << shift;
        high |= r.u32(part + 12) << shift;
        add = (add + (r.u32(part + 16) << shift)) | 0;
      }
      const count = low === high ? 1 : add === 0 ? 0 : (high - low) / add + 1;
      if (!Number.isInteger(count) || count < 1 || count > 0x10000) return null;
      runs.push(`${r.u32(range)},${r.u32(range + 4)},${count}`);
    }
    return null;
  };
  /** Offset of every 8-aligned pointer to an item, so that its driver record can be found. */
  const holders = new Map<number, number>();
  const items = new Set<number>();
  const readItem = (at: number, widget: string, origin: GeometryRecord['origin']): void => {
    const holder = holders.get(at);
    const list = holder === undefined ? null : at64(holder - 16);
    const driver = list === null ? null : at64(list);
    const provider = driver === null ? null : at64(driver + 8);
    const steps = provider === null ? null : readSteps(at64(provider + 0x20));
    if (steps === null) return;
    const add = (property: string, value: string | number): void => { out.push({ page: NUMBER_TEXT_PAGE, widget, property, value: typeof value === 'number' ? value : 0, ...(typeof value === 'string' ? { text: value } : {}), origin }); };
    add('steps', steps);
    add('flags', r.u32(at + 8));
    const unitAt = at64(at + 16);
    add('unit', text16(unitAt));
    const names: string[] = [];
    for (let o = at64(at + 0x20); o !== null && names.length < 64 && r.has(o, 16) && at64(o + 8) !== null; o += 16) {
      const name = text16(at64(o + 8));
      if (name === '') break;
      names.push(`${r.u32(o)}=${name}`);
    }
    if (names.length > 0) add('names', names.join('|'));
  };
  for (const s of tables) {
    for (let at = s.offset; at + 8 <= s.offset + s.size; at += 8) {
      const to = at64(at);
      if (to !== null && at - 16 >= s.offset && !holders.has(to)) holders.set(to, at);
    }
  }
  for (const s of tables) {
    const end = s.offset + s.size;
    for (let at = s.offset; at + 28 <= end && out.length < MAX_RECORDS; at += 4) {
      const store = r.u32(at);
      if (store === LIST_END) {
        for (let e = at - 12, n = 0; e >= s.offset && n < 256; e -= 12, n++) {
          const offset = r.u32(e + 4);
          const width = r.u16(e + 8);
          const prompt = r.u16(e + 10);
          if (offset === 0 || offset > 0xffff || !isWidth(width)) break;
          put(`${offset}:${width}:${prompt}`, 'listed', 1, e);
        }
        continue;
      }
      const width = r.u32(at + 4);
      const text = r.u32(at + 8);
      const item = r.u32(at + 12);
      const prompt = r.u16(at + 24);
      if (store > 0xffff || !isWidth(width) || (text & 2) === 0 || text > 0xffff || (item & 0x2a) === 0) continue;
      if (prompt === 0 || !isUnit(at + 16)) continue;
      const widget = `${store}:${width}:${prompt}`;
      put(widget, 'zeroIsAuto', 1, at);
      if ((item & 0x20) !== 0 && (text & 0x2000) === 0) put(widget, 'oneIsNormal', 1, at);
      if (!items.has(at)) { items.add(at); readItem(at, widget, { tag: 'extracted', moduleGuid: m.guid, offset: at }); }
    }
  }
  return out;
}

/**
 * Form that fills the information panel: the interface function writes it as `lea rax, [rcx+2]; mov r9d, <form>;
 * mov [rax], r9w`. Taken only when the code occurs exactly once.
 */
export function readPanelForm(m: FirmwareModule, r: ByteReader, data: Uint8Array): GeometryRecord | null {
  if (find(data, PANEL_SERVICE) < 0) return null;
  const code = [0x48, 0x8d, 0x41, 0x02, 0x41, 0xb9, -1, -1, 0, 0, 0x66, 0x44, 0x89, 0x08];
  const at = find(data, code);
  if (at < 0 || find(data, code, at + 1) >= 0) return null;
  return { page: PANEL_PAGE, widget: 'info-panel', property: 'form', value: r.u32(at + 6), origin: { tag: 'extracted', moduleGuid: m.guid, offset: at } };
}
