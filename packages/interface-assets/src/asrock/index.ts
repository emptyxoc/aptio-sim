import type { FirmwareModule, InterfaceResources, LayoutNode, LayoutPage, LayoutStyle } from '@aptio/contracts';
import { ByteReader, emptyResources, guidAt } from '../common/index.ts';
import { readPe, rvaToFile } from '../common/widget-tables/pe.ts';
import { readAsrockNumbers } from './number-items.ts';
import { readAsrockOld } from './old.ts';
import type { PeInfo } from '../common/widget-tables/pe.ts';

const AMITSE_GUID = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
/** Role of the pages below in `InterfaceResources.layouts`. */
export const ASROCK_STYLE_ROLE = 'asrock-style';

/**
 * ASRock's setup keeps one table of positions, sizes and pictures per screen size inside AMITSE. Three
 * arrangements of the same fields were seen:
 * - 'record': one block with pointers to the tab tables (Z270, Z790, B650M, X870E);
 * - 'record-890': the same with a number added in front of the list area and another at DEh (Z890);
 * - 'blocks': the tabs first, no pointers (Z97).
 * The meaning of each field was checked against code and against screens in ASRock's manuals, see docs/pack-asrock.md.
 */
type Arrangement = 'record' | 'record-890' | 'blocks';

/** Name, offset in 'record', offset in 'blocks'. */
const NUMBERS: [name: string, record: number, blocks: number | null][] = [
  ['list.x', 0x38, 0x00], ['list.y', 0x3a, 0x02], ['list.width', 0x3c, 0x04], ['list.height', 0x3e, 0x06],
  ['tabs.x', 0x40, 0x08], ['tabs.y', 0x42, 0x0a], ['tabs.width', 0x44, 0x0c], ['tabs.height', 0x46, 0x0e],
  ['help.x', 0x48, 0x398], ['help.y', 0x4a, 0x39a], ['help.width', 0x4c, 0x39c], ['help.height', 0x4e, 0x39e],
  ['help.textY', 0x52, 0x3a2], ['help.textX', 0x54, 0x3a4], ['help.titleY', 0x56, 0x3a6], ['help.textWidth', 0x58, 0x3a8],
  // On Z890 the picture starts above the help text and holds a second area.
  ['help.pictureX', 0x60, null], ['help.pictureY', 0x62, null],
  ['qr.textX', 0x68, 0x3b8], ['qr.textY', 0x6a, 0x3ba], ['qr.textWidth', 0x6c, 0x3bc], ['qr.textHeight', 0x6e, 0x3be],
  ['qr.x', 0x70, 0x3c0], ['qr.y', 0x72, 0x3c2],
  ['date.x', 0x74, 0x3c8], ['date.y', 0x76, 0x3ca], ['date.width', 0x78, 0x3cc], ['date.height', 0x7a, 0x3ce],
  ['language.x', 0xb4, 0x418], ['language.y', 0xb6, 0x41a], ['language.width', 0xb8, 0x41c], ['language.height', 0xba, 0x41e],
  ['list.inset', 0xc0, 0x432], ['row.highlightHeight', 0xc2, 0x434], ['row.textGap', 0xc4, 0x436], ['row.textX', 0xc6, 0x438],
  ['row.highlightWidth', 0xc8, 0x43a], ['row.fieldGap', 0xca, 0x43c], ['row.fieldWidth', 0xcc, 0x43e], ['row.fieldHeight', 0xce, 0x440],
  ['row.gap', 0xd4, 0x446], ['row.valueX', 0xd6, 0x448], ['row.valueGap', 0xd8, 0x44a], ['text.unit', 0xda, 0x44c],
];

const PICTURES: [name: string, record: number, blocks: number | null][] = [
  ['background', 0x1cc, 0x560], ['help', 0x1dc, 0x570], ['date', 0x1fc, 0x590], ['date.focus', 0x20c, 0x5a0], ['clock', 0x21c, 0x5b0],
  ['language', 0x24c, 0x5e0], ['language.focus', 0x25c, 0x5f0],
  ['field.focus', 0x26c, 0x600], ['field', 0x27c, 0x610], ['field.edit', 0x28c, 0x620], ['back', 0x29c, 0x630], ['back.focus', 0x2ac, 0x640],
  ['button', 0x2bc, 0x650], ['button.focus', 0x2cc, 0x660], ['icon.submenu', 0x2ec, 0x670], ['icon.tool', 0x2fc, 0x680], ['icon.exit', 0x30c, 0x690],
  ['close', 0x31c, 0x6a0], ['close.focus', 0x32c, 0x6b0], ['marker', 0x33c, 0x6c0], ['footer', 0x34c, 0x6d0],
  ['popup.left', 0x35c, null], ['popup.middle', 0x36c, null], ['popup.right', 0x37c, null], ['logo', 0x38c, null], ['logo.mode', 0x39c, null],
];
const ROW_ICONS = { record: 0x3ac, blocks: 0x6e0, most: 24 };
const TAB_STATES = ['', '.hover', '.active'];
const MAX_TABS = 8;

interface Found { base: number; arrangement: Arrangement; width: number; height: number }

const shift = (a: Arrangement, offset: number): number => (a !== 'record-890' || offset < 0x38 ? offset : offset < 0xde ? offset + 2 : offset + 4);

/** Style tables, pictures' roles and the few colours that sit in code. Pictures themselves are ordinary firmware files. */
export function extractAsrock(modules: FirmwareModule[]): InterfaceResources {
  const out = emptyResources();
  const names = pictureNames(modules);
  for (const m of modules) {
    if (m.guid !== AMITSE_GUID) continue;
    for (const s of m.sections) {
      if (s.kind !== 'pe32') continue;
      const pe = readPe(s.data);
      if (!pe) continue;
      const r = new ByteReader(s.data);
      const tables = findTables(r, names);
      if (tables.length === 0) out.geometry.push(...readAsrockOld(s.data, m.guid));
      out.geometry.push(...readAsrockNumbers(s.data, m.guid));
      for (const f of tables) (out.layouts ??= []).push(readTable(r, pe, m.guid, names, f));
    }
  }
  return out;
}

/** The first 32 bits of every file GUID, to test 16 bytes quickly, and the full names. */
function pictureNames(modules: FirmwareModule[]): Map<number, Set<string>> {
  const map = new Map<number, Set<string>>();
  for (const m of modules) {
    if (m.guid === AMITSE_GUID || !m.sections.some((s) => s.kind === 'raw' || s.kind === 'freeform')) continue;
    const key = Number.parseInt(m.guid.slice(0, 8), 16);
    const set = map.get(key);
    if (set) set.add(m.guid);
    else map.set(key, new Set([m.guid]));
  }
  return map;
}

function pictureAt(r: ByteReader, names: Map<number, Set<string>>, at: number): string | null {
  if (!r.has(at, 16)) return null;
  const set = names.get(r.u32(at));
  if (!set) return null;
  const guid = guidAt(r, at);
  return set.has(guid) ? guid : null;
}

/** Tables are recognised by their shape: list, tab bar and help area on one screen, and pictures where they belong. */
function findTables(r: ByteReader, names: Map<number, Set<string>>): Found[] {
  const found: Found[] = [];
  for (let at = 0; at + 0x7e0 <= r.length; at += 4) {
    for (const [arrangement, background] of [['record', 0x1cc], ['record-890', 0x1d0], ['blocks', 0x560]] as const) {
      const base = at - background;
      if (base < 0 || !pictureAt(r, names, at) || !pictureAt(r, names, at + 16)) continue;
      const size = screenOf(r, base, arrangement);
      if (size && pictureAt(r, names, base + (arrangement === 'blocks' ? 0x610 : shift(arrangement, 0x27c)))) found.push({ base, arrangement, ...size });
    }
    if (found.length >= 8) break;
  }
  return found;
}

function screenOf(r: ByteReader, base: number, a: Arrangement): { width: number; height: number } | null {
  const n = (i: number): number => r.u16(base + (a === 'blocks' ? NUMBERS[i]![2]! : shift(a, NUMBERS[i]![1])));
  const [x, y, w, h, tx, ty, tw, th, hx, hy, hw, hh] = Array.from({ length: 12 }, (_, i) => n(i)) as [number, number, number, number, number, number, number, number, number, number, number, number];
  for (const [width, height] of [[1024, 768], [1920, 1080]] as const) {
    const wide = tw > width * 0.8 && tx + tw <= width && ty + th < y + 60 && th > 20 && th < 100;
    const list = w > width / 2 && x + w <= width && h > height / 2 && y + h <= height;
    const help = hx >= x + w - 40 && hx + hw <= width + 8 && hy + hh <= height && hw > 200 && hh > 150;
    if (wide && list && help) return { width, height };
  }
  return null;
}

function readTable(r: ByteReader, pe: PeInfo, moduleGuid: string, names: Map<number, Set<string>>, f: Found): LayoutPage {
  const { base, arrangement: a } = f;
  const styles: LayoutStyle[] = [];
  const number = (name: string, at: number): void => {
    styles.push({ style: 0, property: at - base, name, nameStatus: 'proven', value: r.u16(at), raw: r.slice(at, 2) });
  };
  const picture = (name: string, at: number): boolean => {
    const value = pictureAt(r, names, at);
    if (value) styles.push({ style: 0, property: at - base, name: `picture.${name}`, nameStatus: 'proven', value, raw: r.slice(at, 16) });
    return value !== null;
  };
  const where = (record: number, blocks: number): number => base + (a === 'blocks' ? blocks : shift(a, record));
  for (const [name, record, blocks] of NUMBERS) if (a !== 'blocks' || blocks !== null) number(name, where(record, blocks ?? 0));
  for (const [name, record, blocks] of PICTURES) if (a !== 'blocks' || blocks !== null) picture(name, where(record, blocks ?? 0));
  if (a !== 'blocks') number('font.size', base);

  // Tabs: three pictures each, and three icons in a second table.
  const pointer = (at: number): number | null => {
    const va = r.u64(at);
    return va === null ? null : rvaToFile(pe, va - pe.imageBase);
  };
  const tables = a === 'blocks'
    ? [{ name: 'tab', at: base + 0x10, step: 0x30, most: 8 }, { name: 'tabIcon', at: base + 0x190, step: 0x30, most: 8 }]
    : [{ name: 'tab', at: pointer(base + 0x28), step: 0x34, most: MAX_TABS }, { name: 'tabIcon', at: pointer(base + 0x30), step: 0x34, most: MAX_TABS }];
  for (const t of tables) {
    if (t.at === null) continue;
    for (let i = 0; i < t.most; i++) {
      const at = t.at + i * t.step;
      if (!TAB_STATES.every((state, k) => picture(`${t.name}:${i}${state}`, at + 16 * k))) break;
    }
  }

  // Icons a row can ask for by GUID in its help text ("ASRGUID:..."), in the order of a second table of these GUIDs.
  let first = where(ROW_ICONS.record, ROW_ICONS.blocks);
  let icons = 0;
  while (icons < ROW_ICONS.most && pictureAt(r, names, first + 16 * icons)) icons++;
  const iconNames = rowIconNames(r);
  // The list starts at another place in some generations: one earlier without the word after the logo (B650M), one later with a picture
  // for it more (X399, X299, TRX40), up to five earlier without a logo and a popup frame (X99, H110M, Z170, J3455). It always begins with
  // the same icon.
  if (a !== 'blocks') {
    for (let i = -6; i <= 3; i++) {
      const guid = pictureAt(r, names, first + 16 * i);
      if (guid === null || (guid !== iconNames[0] && guid !== FIRST_LARGE_ICON)) continue;
      first += 16 * i;
      icons = 0;
      while (icons < Math.max(iconNames.length, 1) && pictureAt(r, names, first + 16 * icons)) icons++;
      for (let k = styles.length - 1; k >= 0; k--) {
        const at = base + styles[k]!.property;
        if (/^picture\.(logo|popup)/.test(styles[k]!.name ?? '') && at >= first && at < first + 16 * icons) styles.splice(k, 1);
      }
      break;
    }
  }
  for (let i = 0; i < icons; i++) picture(`rowIcon:${i}`, first + 16 * i);
  for (const [i, guid] of iconNames.slice(0, icons).entries()) {
    styles.push({ style: 0, property: 0, name: `rowIconName:${i}`, nameStatus: 'proven', value: guid, raw: new Uint8Array(0) });
  }
  const colours = { ...rowColours(r, pe, a === 'blocks' ? null : shift(a, 0x2ec)), ...textColours(r, pe), ...tabColours(r, pe) };
  {
    for (const [name, c] of Object.entries(colours)) {
      styles.push({ style: 0, property: 0, name: `colour.${name}`, nameStatus: 'proven', value: c.value, raw: r.slice(c.at, 4) });
    }
  }
  const origin = { tag: 'extracted', moduleGuid, offset: base } as const;
  const node: LayoutNode = { index: 0, parentIndex: null, widgetClass: a, widgetId: 0, styles, origin };
  return { id: `${moduleGuid}@${base.toString(16)}/${f.width}x${f.height}`, role: ASROCK_STYLE_ROLE, native: { width: f.width, height: f.height }, nodes: [node], origin };
}

/**
 * Colours of plain and grayed text: the function that writes a string tests bit 12 of its flags,
 * `test dword [rsp+A0h], 1000h; je`, then loads the grayed colour, and last the normal one before the background
 * `FEFEFE`, which stands for "none" (B460, J3455, Z790, Z890, X870E). On the light Z890 AQUA the normal colour is a register cleared
 * at the start of the function, so black.
 */
function textColours(r: ByteReader, pe: PeInfo): Record<string, { value: number; at: number }> {
  const d = r.data;
  const out: Record<string, { value: number; at: number }> = {};
  const NONE = 0xfefefe;
  for (const s of pe.sections) {
    if (!s.executable) continue;
    for (let at = s.start; at + 0x80 < s.end; at++) {
      if (out['text'] || d[at] !== 0xf7 || !r.startsWith(at, [0xf7, 0x84, 0x24, 0xa0, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x74])) continue;
      const loads: { value: number; at: number }[] = [];
      for (let k = at + 13; k < at + 0x48; k++) {
        if (d[k]! < 0xb8 || d[k]! > 0xbb || d[k + 4] !== 0) continue;
        loads.push({ value: r.u32(k + 1), at: k + 1 });
        k += 4;
        if (loads[loads.length - 1]!.value === NONE) break;
      }
      const last = loads.length - 1;
      if (last < 1 || loads[last]!.value !== NONE) continue;
      const opaque = (c: { value: number; at: number }): { value: number; at: number } => ({ value: 0xff000000 + c.value, at: c.at });
      out['grayed'] = opaque(loads[0]!);
      // `cmp byte [rsp+98h], 0` asks whether the row is chosen. With `je`, the plain colour follows at its target (B650, X870E, Z590).
      // Without, both colours are loaded first, and the bar is the one in the register that "none" goes into (X570S PG Riptide).
      let branch = -1;
      for (let k = at + 13; k < at + 0x28 && branch < 0; k++) if (r.startsWith(k, [0x80, 0xbc, 0x24, 0x98, 0x00, 0x00, 0x00, 0x00])) branch = k + 8;
      const register = (c: { at: number }): number => d[c.at - 1]!;
      const between = loads.slice(1, last);
      const plain = branch < 0 ? undefined : d[branch] === 0x74
        ? between.find((c) => c.at > branch + 2 + d[branch + 1]!)
        : between.filter((c) => register(c) !== register(loads[last]!)).pop();
      if (last >= 2) out['text'] = opaque(plain ?? loads[last - 1]!);
      else for (let k = at - 0x20; k < at; k++) if (k > 0 && r.startsWith(k, [0x45, 0x33, 0xd2])) out['text'] = { value: 0xff000000, at: k };
    }
  }
  return out;
}

/**
 * Text of the tabs. The menu bar takes the pictures of tab i with `imul r64, r64, 34h`; its first loop makes the tabs and passes
 * `mov dword [rsp+48h], colour`, the colour under the pointer. The second loop writes the names: `test al/cl, 2` asks for the chosen
 * tab, whose colour is the next constant that is not white. The others are white, or `xor ecx, ecx; call` on a light design, so black.
 * Seen in every image with these tables from X99 to X870E: 00EAFF mostly, FF0000 on B450 Gaming K4, FFD000 on Z170 OC Formula.
 */
export function tabColours(r: ByteReader, pe: PeInfo): Record<string, { value: number; at: number }> {
  const d = r.data;
  const out: Record<string, { value: number; at: number }> = {};
  const set = (name: string, at: number): void => { out[name] ??= { value: 0xff000000 + r.u32(at), at }; };
  for (const s of pe.sections) {
    if (!s.executable) continue;
    for (let at = s.start; at + 0x500 < s.end; at++) {
      if (d[at + 1] !== 0x6b || d[at + 3] !== 0x34 || (d[at]! & 0xf8) !== 0x48 || d[at + 2]! < 0xc0) continue;
      let hover = -1;
      for (let k = at + 4; k < at + 0x80 && hover < 0; k++) if (r.startsWith(k, [0xc7, 0x44, 0x24, 0x48]) && d[k + 7] === 0) hover = k + 4;
      if (hover < 0) continue;
      set('tabHover', hover);
      for (let k = hover; k < at + 0x480; k++) {
        const test = d[k] === 0xa8 && d[k + 1] === 2 ? k + 2 : d[k] === 0xf6 && d[k + 1] === 0xc1 && d[k + 2] === 2 ? k + 3 : -1;
        if (test < 0 || (d[test]! & 0xfe) !== 0x74) continue;
        for (let t = test + 2; t < test + 0x60; t++) {
          const load = d[t]! >= 0xb8 && d[t]! <= 0xbb ? t + 1 : r.startsWith(t, [0xc7, 0x84, 0x24, 0x90, 0, 0, 0]) ? t + 7 : d[t] === 0x05 && d[t - 5] === 0x25 ? t + 1 : -1;
          if (load > 0 && d[load + 3] === 0 && r.u32(load) > 0xfff) {
            set(r.u32(load) === 0xffffff ? 'tabText' : 'tabActive', load);
            t = load + 3;
          } else if (r.startsWith(t, [0x33, 0xc9, 0xe8])) out['tabText'] ??= { value: 0xff000000, at: t };
        }
        break;
      }
      return out;
    }
  }
  return out;
}

/** GUID of the shell icon, the first entry in every image: 85D2220D-BE1B-428C-8189-02549689EC42. */
const FIRST_ROW_ICON = [0x0d, 0x22, 0xd2, 0x85, 0x1b, 0xbe, 0x8c, 0x42, 0x81, 0x89, 0x02, 0x54, 0x96, 0x89, 0xec, 0x42];

/** The same icon for 1920 x 1080. */
const FIRST_LARGE_ICON = '3D9028BD-BE8F-4394-95D9-EF907804F8D7';

/** Entries of 24 bytes: GUID and a pointer that is empty in the file. */
function rowIconNames(r: ByteReader): string[] {
  for (let at = 0; at + 24 <= r.length; at += 4) {
    if (r.data[at] !== FIRST_ROW_ICON[0] || !r.startsWith(at, FIRST_ROW_ICON)) continue;
    const out: string[] = [];
    while (out.length < ROW_ICONS.most && r.has(at, 24) && r.u32(at + 16) === 0 && r.u32(at + 20) === 0 && r.u32(at) !== 0) {
      out.push(guidAt(r, at));
      at += 24;
    }
    if (out.length > 1) return out;
  }
  return [];
}

/**
 * The bar of the focused row and its text colour are constants in the function that draws submenu rows. It is the
 * function that fetches the submenu icon: `add rcx, <offset of the icon>`; the next `mov dword [rsp+20h], colour`
 * is the bar, the next `mov r8d, colour` the text (Z270, Z790, Z890, B650M, X870E).
 * Z97 makes a small picture of the row instead: `movzx eax, [rdi+60h]; mov edx, bar; mov [rcx+10h], ax`, and later
 * `mov edx, text; jmp`.
 */
function rowColours(r: ByteReader, pe: PeInfo, iconOffset: number | null): Record<string, { value: number; at: number }> | null {
  const d = r.data;
  const colour = (at: number): boolean => d[at + 3] === 0;
  const pair = (bar: number, text: number): Record<string, { value: number; at: number }> => (
    { focusBar: { value: 0xff000000 + r.u32(bar), at: bar }, focusText: { value: 0xff000000 + r.u32(text), at: text } });
  if (iconOffset === null) {
    for (const s of pe.sections) {
      if (!s.executable) continue;
      for (let at = s.start; at + 0x200 < s.end; at++) {
        if (d[at] !== 0x0f || !r.startsWith(at, [0x0f, 0xb7, 0x47, 0x60, 0xba]) || !colour(at + 5) || !r.startsWith(at + 9, [0x66, 0x89, 0x41, 0x10])) continue;
        for (let t = at + 13; t < at + 0x180; t++) if (d[t] === 0xba && colour(t + 1) && d[t + 5] === 0xe9) return pair(at + 5, t + 1);
      }
    }
    return null;
  }
  for (const s of pe.sections) {
    if (!s.executable) continue;
    for (let at = s.start; at + 0x300 < s.end; at++) {
      if (d[at] !== 0x48 || d[at + 1] !== 0x81 || d[at + 2] !== 0xc1 || r.u32(at + 3) !== iconOffset) continue;
      for (let k = at + 7; k < at + 0x180; k++) {
        if (!(d[k] === 0xc7 && d[k + 1] === 0x44 && d[k + 2] === 0x24 && d[k + 3] === 0x20 && colour(k + 4))) continue;
        for (let t = k + 8; t < k + 0x180; t++) {
          if (d[t] === 0x41 && d[t + 1] === 0xb8 && colour(t + 2) && r.u32(t + 2) > 0xff) {
            return pair(k + 4, t + 2);
          }
        }
      }
    }
  }
  return null;
}
