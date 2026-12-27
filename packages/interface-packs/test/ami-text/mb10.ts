import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AnalysisResult, FormRef, PackContext, PageRow, Rect } from '@aptio/contracts';
import type { CompareResult, RgbaImage } from '@aptio/fidelity-lab';
import { compare, decodePng } from '@aptio/fidelity-lab';
import { analyse } from '@aptio/firmware-core';
import { createSession } from '@aptio/form-engine';
import { createUnpackEngine } from '@aptio/parser-wasm';
import { createRasterHost, plainText, uefiFontData } from '@aptio/renderer';
import { LOCAL_IMAGES } from '@aptio/test-corpus';
import { AmiTextView } from '../../src/ami-text/view.ts';

/**
 * Compares the pack with the 53 screens in GIGABYTE's MB10-DS1 manual (BIOS F06). The image is F11,
 * so values are taken from each picture, and rows that exist in only one version are masked or left out.
 * See captures-local/ami-text/sources.md.
 */
const PICTURES = join(import.meta.dirname, '..', '..', '..', '..', 'captures-local', 'ami-text', 'mb10-ds1');
const IMAGE = LOCAL_IMAGES.find((i) => i.id === 'gb-mb10-ds1-f11');
export const hasMb10 = existsSync(PICTURES) && IMAGE !== undefined && existsSync(IMAGE.path);

const SETUP = '7B59104A-C00D-4158-87FF-F04D6396A915';
const ISCSI = '4B47D616-A8D6-4552-9D44-CCAD2E0F4CF9';
const RC = 'EC87D643-EBA4-4BB5-A1E5-3F3E36B20DA9';
const SERVER = '01239999-FC0E-4B6E-9E79-D54D5DB6CD20';

/**
 * Picture, place of its top-left pixel on the 800x600 screen, form. The place was found by laying the
 * 8x19 cell grid over the picture and taking the T piece of the frame as column 70, row 2.
 */
export const SCREENS: readonly (readonly [file: string, x: number, y: number, formSet: string, form: number])[] = [
  ['001_799x587', 2, 4, SETUP, 10001], ['002_799x597', 0, 1, SETUP, 10001], ['003_793x596', 4, 2, SETUP, 10002],
  ['004_795x593', 4, 3, ISCSI, 1], ['005_800x594', -1, 2, SETUP, 10010], ['006_798x598', 0, -1, SETUP, 10018],
  ['007_793x590', 3, 4, SETUP, 10023], ['008_795x587', 2, 5, SETUP, 10041], ['009_791x594', 5, 3, SETUP, 10040],
  ['010_799x594', -1, 5, SETUP, 10045], ['011_800x596', -2, 3, SETUP, 10047], ['012_793x594', 3, 3, SETUP, 10048],
  ['013_794x591', 2, 3, SETUP, 10049], ['014_797x592', 2, 3, SETUP, 10075], ['015_800x595', 0, 2, SETUP, 10077],
  ['016_790x595', 5, -1, RC, 1], ['017_797x593', 0, 5, RC, 2], ['018_795x593', 1, 2, RC, 2],
  ['019_794x589', 3, 3, RC, 768], ['020_798x592', 2, 5, RC, 12], ['021_797x594', 1, 2, RC, 896],
  ['022_797x594', -3, 3, RC, 901], ['023_797x593', 0, 6, RC, 912], ['024_801x591', -1, 3, RC, 914],
  ['025_803x602', -2, 1, RC, 928], ['026_793x589', 5, 8, RC, 4], ['027_799x598', 1, 2, RC, 128],
  ['028_795x598', 2, 2, RC, 138], ['029_796x594', 0, 2, RC, 14], ['030_798x595', 1, 1, RC, 5],
  ['031_796x590', 4, 3, RC, 120], ['032_796x590', 2, 6, RC, 81], ['033_799x593', -1, 2, RC, 6],
  ['034_797x589', 2, 4, RC, 96], ['035_800x588', 2, 4, RC, 104], ['036_793x590', 4, 3, RC, 104],
  ['037_798x596', 0, 2, RC, 263], ['038_800x592', -2, 3, RC, 9], ['039_795x604', 3, 0, RC, 16],
  ['040_801x591', -1, 5, RC, 8], ['041_800x594', -1, 1, RC, 26], ['042_795x595', 4, 4, RC, 27],
  ['043_801x590', 0, 4, RC, 32], ['044_801x596', 1, 1, SERVER, 2049], ['045_796x592', 3, 3, SERVER, 2053],
  ['046_797x596', 3, 2, SERVER, 2055], ['047_795x590', 2, 2, SERVER, 2065], ['048_793x586', 4, 5, SERVER, 2080],
  ['049_799x591', -1, 7, SETUP, 10056], ['050_798x589', 0, 1, SETUP, 10004], ['051_796x596', 0, 2, SETUP, 10060],
  ['052_798x588', 0, 3, SETUP, 10005], ['053_797x590', 1, 5, SETUP, 10006],
];

const COLUMNS = 100;
const ROWS = 31;
const TOP = 5;
const UNREADABLE = '\u00bf';

export interface Cell { ch: string; ink: 'white' | 'blue' | 'dark' | 'gray'; back: 'white' | 'blue' | 'dark' | 'gray' }
export type Grid = (Cell | null)[][];

export function openMb10(): Promise<AnalysisResult> {
  return createUnpackEngine().then((engine) => analyse({ fileName: 'mb10.rom', bytes: readFileSync(IMAGE!.path) }, engine)).then((r) => {
    if ('status' in r) throw new Error('The image was not analysed.');
    return r;
  });
}

const dist = (a: readonly number[], b: readonly number[]): number => Math.abs(a[0]! - b[0]!) + Math.abs(a[1]! - b[1]!) + Math.abs(a[2]! - b[2]!);

/** By brightness first: the capture kept it, while its colour bleeds into the neighbours. */
function name(c: readonly number[]): Cell['ink'] {
  const [r, g, b] = c as [number, number, number];
  const light = 0.299 * r + 0.587 * g + 0.114 * b;
  if (light > 200) return 'white';
  if (light > 90) return 'gray';
  return b - r > 25 ? 'blue' : 'dark';
}

/** Characters by their 8x19 pixels. */
export function glyphNames(model: AnalysisResult['model']): Map<string, string> {
  const out = new Map<string, string>();
  const ref = model.resources.fonts.find((f) => f.id === 'uefi:DAC2B117');
  if (!ref) throw new Error('The image has no setup font.');
  for (const [code, g] of uefiFontData(ref)!.glyphs) {
    const key = g.bits.join(',');
    if (g.width === 8 && !out.has(key)) out.set(key, String.fromCodePoint(code));
  }
  return out;
}

/** Reads a text screen back into characters. `x`, `y`: place of the picture on the screen. */
export function readGrid(img: RgbaImage, x: number, y: number, glyphs: Map<string, string>): Grid {
  const grid: Grid = [];
  for (let row = 0; row < ROWS; row++) {
    const line: (Cell | null)[] = [];
    for (let column = 0; column < COLUMNS; column++) line.push(readCell(img, column * 8 - x, TOP + row * 19 - y, glyphs));
    grid.push(line);
  }
  return grid;
}

function readCell(img: RgbaImage, x0: number, y0: number, glyphs: Map<string, string>): Cell | null {
  if (x0 < 0 || y0 < 0 || x0 + 8 > img.width || y0 + 19 > img.height) return null;
  const at = (x: number, y: number): [number, number, number] => {
    const o = ((y0 + y) * img.width + x0 + x) * 4;
    return [img.data[o]!, img.data[o + 1]!, img.data[o + 2]!];
  };
  const count = new Map<string, { n: number; c: [number, number, number] }>();
  for (let y = 0; y < 19; y++) for (let x = 0; x < 8; x++) {
    const c = at(x, y);
    const known = count.get(c.join());
    if (known) known.n++; else count.set(c.join(), { n: 1, c });
  }
  const all = [...count.values()].sort((a, b) => b.n - a.n);
  const back = all[0]!.c;
  let ink = back;
  for (const { c } of all) if (dist(c, back) > dist(ink, back)) ink = c;
  if (dist(ink, back) < 60) return { ch: ' ', ink: name(back), back: name(back) };
  const bits: number[] = [];
  for (let y = 0; y < 19; y++) {
    let b = 0;
    for (let x = 0; x < 8; x++) { const c = at(x, y); if (dist(c, ink) < dist(c, back)) b |= 0x80 >> x; }
    bits.push(b);
  }
  const ch = glyphs.get(bits.join(','));
  if (ch !== undefined) return { ch, ink: name(ink), back: name(back) };
  const inverse = glyphs.get(bits.map((b) => b ^ 255).join(','));
  if (inverse !== undefined) return { ch: inverse, ink: name(back), back: name(ink) };
  return { ch: UNREADABLE, ink: name(ink), back: name(back) };
}

export function textAt(grid: Grid, row: number, from: number, to: number): string {
  let s = '';
  for (let c = from; c <= to; c++) s += grid[row]?.[c]?.ch ?? UNREADABLE;
  return s.trimEnd();
}

/** Equal, apart from a few cells that the lossy capture made unreadable. */
export function alike(seen: string, wanted: string): boolean {
  const n = Math.max(seen.trimEnd().length, wanted.trimEnd().length);
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const a = seen[i] ?? ' ';
    const b = wanted[i] ?? ' ';
    if (a === b) continue;
    if (a !== UNREADABLE) return false;
    bad++;
  }
  return bad <= Math.max(4, n / 3);
}

/** Same letters; an unreadable cell of the picture stands for one letter or for a blank. */
export function sameWords(seen: string, wanted: string): boolean {
  const pattern = [...seen].map((c) => (c === UNREADABLE ? '.?' : c.replace(/[^\w\s]/, '\\$&'))).join('');
  return new RegExp(`^${pattern}$`, 's').test(wanted);
}

export interface ScreenResult {
  file: string;
  title: string;
  /** fidelity-lab, tolerance 8 per channel. */
  pixels: CompareResult;
  /** Characters: readable cells of the picture outside the masks, and how many are the same with the same colours. */
  cells: { compared: number; sameCharacter: number; sameColour: number; differences: string[] };
  masks: { reason: string; row: number; text: string }[];
  /** Differences in content, which are not drawing errors. */
  content: string[];
  /** Rows that are grayed out here, with the colours of their letters in the picture. */
  grayed: { row: number; prompt: string; ink: Cell['ink'][] }[];
  rendering: RgbaImage;
  reference: RgbaImage;
}

interface PictureLine { row: number; prompt: string; value: string }

export function compareScreen(
  result: AnalysisResult, glyphs: Map<string, string>, canvasKit: unknown, screen: (typeof SCREENS)[number],
  /** Values that depend on the machine: left out of the comparison, or drawn as the picture shows them. */
  runTimeValues: 'mask' | 'from-picture' = 'mask',
): ScreenResult {
  const [file, x, y, formSetGuid, formId] = screen;
  const { model } = result;
  const reference = decodePng(readFileSync(join(PICTURES, `${file}.png`)));
  const seen = readGrid(reference, x, y, glyphs);
  const session = createSession(model);
  const size = { width: 800, height: 600 };
  const view = new AmiTextView({
    session, hardware: undefined as never, resources: model.resources, identity: model.identity, interface: model.interface,
    canvasKit, size, requestRedraw() {}, request() {},
  } satisfies PackContext);
  const host = createRasterHost({ canvasKit, size });
  try {
    const { setup } = view;
    const ref = { formSetId: model.formSets.find((f) => f.id.endsWith(`/${formSetGuid}`))!.id, formId };
    openPage(view, seen, ref);
    // Hidden rows too: which ones are shown depends on the board's hardware.
    const allRows = (): PageRow[] => {
      session.viewMode = 'show-hidden';
      const { rows } = session.page(ref);
      session.viewMode = 'as-shipped';
      return rows;
    };
    const content: string[] = [];
    const grayed: ScreenResult['grayed'] = [];
    const masks: ScreenResult['masks'] = [];
    const area: Rect[] = [];
    const mask = (row: number, from: number, width: number, reason: string, text: string): void => {
      masks.push({ reason, row, text });
      area.push({ x: from * 8 - x, y: TOP + row * 19 - y, width: width * 8, height: 19 });
    };

    const lines: PictureLine[] = [];
    for (let row = 3; row <= 27; row++) {
      const value = textAt(seen, row, 40, 67);
      const hasValue = value.replaceAll(UNREADABLE, ' ').trim() !== '' && textAt(seen, row, 38, 39).replaceAll(UNREADABLE, ' ').trim() === '';
      lines.push({ row, prompt: textAt(seen, row, 3, hasValue ? 37 : 67), value: hasValue ? value : '' });
    }
    // Values first, as real settings, because they decide which rows are shown and which are gray.
    const match = (rows: PageRow[]): Map<number, number> => align(lines, rows, (r) => view.lines(r).prompt);
    const before = allRows();
    for (const [line, index] of match(before)) {
      const row = before[index]!;
      const wanted = lines[line]!.value;
      const option = row.options?.find((o) => alike(wanted, shownOption(o.text)));
      if (option && option.value !== row.value) session.setValue(row.key, option.value);
      if (row.kind === 'checkbox' && /^\[(?:En|Dis)abled\]/.test(wanted)) session.setValue(row.key, wanted.startsWith('[En'));
      const digits = /^\d+/.exec(wanted);
      if (row.kind === 'numeric' && digits) session.setValue(row.key, Number(digits[0]));
    }

    const page = allRows();
    const pairs = match(page);
    const used = new Map([...pairs].map(([line, index]) => [index, line]));
    const white = (r: number): boolean => { for (let c = 3; c < 40; c++) if (seen[r]?.[c]?.ink === 'white' && seen[r]![c]!.ch !== ' ') return true; return false; };
    const first = Math.min(...pairs.values());
    const last = Math.max(...pairs.values());
    const hasBar = seen[3]![69]?.ch === '\u25b2' || seen[27]![69]?.ch === '\u25bc';
    const rows: PageRow[] = [];
    let line = 0;
    const blank = (l: PictureLine): void => {
      rows.push({ ...BLANK, key: `picture:${l.row}`, selectable: white(l.row) });
      if (l.prompt.replaceAll(UNREADABLE, ' ').trim() !== '') mask(l.row, 1, 67, 'not in this form of F11 (filled at run time, or F06 only)', l.prompt.trim());
    };
    const fill = (until: number): void => { for (; line < until; line++) blank(lines[line]!); };
    page.forEach((row, index) => {
      const at = used.get(index);
      if (at === undefined) {
        if (row.visible && hasBar && (index < first || index > last)) rows.push(row);
        else if (row.visible && plainText(row.prompt).trim() !== '') content.push(`only in F11, left out: ${plainText(row.prompt).trim()}`);
        return;
      }
      if (!hasBar || index > first) fill(at);
      const l = lines[at]!;
      line = at + view.lines(row).height;
      if (!row.visible) content.push(`shown in F06, hidden here (${[...new Set(row.hiddenReasons.map((h) => h.kind))].join()}): ${row.prompt.trim()}`);
      const shown = withValue(row, l, view, mask, content, runTimeValues === 'from-picture');
      if (row.grayed) grayed.push({ row: l.row, prompt: row.prompt.trim(), ink: seen[l.row]!.slice(3, 38).filter((c) => c && c.ch !== ' ' && c.ch !== UNREADABLE).map((c) => c!.ink) });
      rows.push({ ...shown, visible: true });
    });
    if (!hasBar) fill(lines.length);

    setup.rows = rows;
    const scroll = offset(rows, view, rows.findIndex((r) => r.key === page[first]!.key)) - used.get(first)!;
    let focus = -1;
    let top = -scroll;
    rows.forEach((r, i) => { if (focus < 0 && top >= 0 && white(3 + top)) focus = i; top += view.lines(r).height; });
    if (focus < 0) focus = rows.findIndex((r) => r.selectable);
    setup.list.setCount(rows.length, -1, false);
    setup.list.index = -1;
    setup.focus(focus);
    setup.list.scroll = scroll;

    const drawnHelp = plainText(setup.focused?.help ?? '').replace(/\s+/g, '');
    let help = '';
    for (let r = 3; r < 15; r++) help += textAt(seen, r, 71, 97).replace(/\s+/g, '');
    if (!sameWords(help, drawnHelp)) {
      const placeholder = setup.focused?.key.startsWith('picture:') ?? true;
      if (!placeholder) content.push(`help text differs for ${setup.focused!.prompt.trim()}: ${help} / ${drawnHelp}`);
      for (let r = 3; r < 15; r++) mask(r, 71, 28, placeholder ? 'help of a row that is not in this form of F11' : 'help text differs between F06 and F11', textAt(seen, r, 71, 97));
    }

    const pixels = host.draw({ draw: (c, t) => view.scene.frame(c, t, (p) => view.draw(p)) });
    const screenImage: RgbaImage = { width: 800, height: 600, data: pixels };
    const rendering = cut(screenImage, x, y, reference.width, reference.height, (r) => area.push(r));
    return {
      file, title: setup.page!.title.trim(), pixels: compare(reference, rendering, area),
      cells: compareCells(seen, readGrid(screenImage, 0, 0, glyphs), masked(area, x, y)), masks, content, grayed, rendering, reference,
    };
  } finally {
    view.dispose();
    host.dispose();
  }
}

const BLANK: PageRow = {
  key: '', kind: 'subtitle', prompt: '', help: '', valueText: '', value: null, visible: true, hiddenReasons: [], grayed: false, uncertain: false,
  selectable: false, changed: false, origin: { tag: 'inferred', rule: 'test' }, valueOrigin: { tag: 'inferred', rule: 'test' },
};

/** The tab is the one drawn on light gray in the picture. */
function openPage(view: AmiTextView, seen: Grid, ref: FormRef): void {
  const { setup } = view;
  let column = view.layout.firstTabColumn;
  for (const [i, tab] of setup.tabs.entries()) {
    if (seen[1]![column]?.back === 'gray') {
      setup.selectTab(i);
      if (tab.formId !== ref.formId || tab.formSetId !== ref.formSetId) setup.open(ref);
      return;
    }
    column += tab.title.length + 2;
  }
  throw new Error('No active tab was found in the picture.');
}

function shownOption(text: string): string {
  return `[${text.length > 26 ? `${text.slice(0, 23).trimEnd()}...` : text}]`;
}

/** The row with the value of the picture. Values that the lossy capture made unreadable are masked. */
function withValue(row: PageRow, l: PictureLine, view: AmiTextView, mask: (row: number, from: number, width: number, reason: string, text: string) => void, content: string[], fromPicture: boolean): PageRow {
  const own = view.lines(row).value.join('');
  if (l.value === '' && own === '') return row;
  if (alike(l.value, own)) return row;
  // The focused number stands in a blue field, whose empty cells are unreadable.
  if (row.kind === 'numeric' && l.value.replaceAll(UNREADABLE, ' ').trim() === own) return row;
  if (!fromPicture && !row.options) {
    mask(l.row, 40, 28, row.kind === 'text' || row.kind === 'date' || row.kind === 'time' ? 'run-time value' : 'value not possible here', `${row.prompt.trim()} = ${l.value.trim()}`);
    return row;
  }
  const date = /^\[\w{3} (\d\d)\/(\d\d)\/(\d{4})\]$/.exec(l.value);
  if (row.kind === 'date' && date) return { ...row, value: [Number(date[3]), Number(date[1]), Number(date[2])] };
  const time = /^\[(\d\d):(\d\d):(\d\d)\]$/.exec(l.value);
  if (row.kind === 'time' && time) return { ...row, value: [Number(time[1]), Number(time[2]), Number(time[3])] };
  if (l.value.includes(UNREADABLE)) {
    mask(l.row, 40, 28, 'value unreadable in the picture', l.value);
    return row;
  }
  const inner = row.kind === 'oneOf' || row.kind === 'checkbox' ? l.value.replace(/^\[|\]$/g, '') : l.value;
  if (row.options) content.push(`value of F06 is no option here: ${row.prompt.trim()} = ${l.value}`);
  return { ...row, valueText: inner };
}

function offset(rows: PageRow[], view: AmiTextView, index: number): number {
  let n = 0;
  for (let i = 0; i < index; i++) n += view.lines(rows[i]!).height;
  return n;
}

/** Best order-keeping assignment of picture lines to page rows (line → row index). */
function align(lines: PictureLine[], rows: PageRow[], prompts: (r: PageRow) => string[]): Map<number, number> {
  const n = lines.length;
  const m = rows.length;
  const score: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const from: Uint8Array[] = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  const first = rows.map((r) => (prompts(r)[0] ?? '').trimEnd());
  const empty = (l: PictureLine): boolean => l.prompt.replaceAll(UNREADABLE, ' ').trim() === '' && l.value === '';
  for (let i = n; i >= 0; i--) for (let j = m; j >= 0; j--) {
    if (i === n && j === m) continue;
    let best = -Infinity;
    const take = (s: number, way: number): void => { if (s > best) { best = s; from[i]![j] = way; } };
    if (i < n) take(score[i + 1]![j]! - (empty(lines[i]!) ? 0.1 : 0.6), 1);
    if (j < m) take(score[i]![j + 1]! - (rows[j]!.visible && i > 0 && i < n ? 0.5 : 0), 2);
    if (i < n && j < m) {
      const l = lines[i]!;
      const seen = rows[j]!.visible ? 1 : 0;
      if (empty(l) && first[j] === '') take(score[i + 1]![j + 1]! + 0.3 * seen, 3);
      else if (l.prompt.replaceAll(UNREADABLE, ' ').trim() === '' && first[j] === '' && rows[j]!.kind === 'text') take(score[i + 1]![j + 1]! + 1 + seen, 3);
      else if (!empty(l) && first[j] !== '' && alike(l.prompt, first[j]!)) take(score[i + 1]![j + 1]! + (l.value.startsWith('[') && rows[j]!.kind === 'text' ? 0.5 : 3) + seen, 3);
    }
    score[i]![j] = best;
  }
  const out = new Map<number, number>();
  for (let i = 0, j = 0; i < n || j < m;) {
    const way = from[i]![j]!;
    if (way === 3) { out.set(i, j); i++; j++; } else if (way === 1) i++; else j++;
  }
  // Blank lines alone say nothing about the place.
  const real = [...out].filter(([l]) => !empty(lines[l]!));
  const lo = real[0]?.[0] ?? 0;
  const hi = real.at(-1)?.[0] ?? -1;
  for (const l of [...out.keys()]) if (l < lo || l > hi) out.delete(l);
  return out;
}

/** The part of the screen that the picture shows. Pixels beside the screen are masked. */
function cut(img: RgbaImage, x: number, y: number, width: number, height: number, outside: (r: Rect) => void): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) {
    const sx = c + x;
    const sy = r + y;
    const o = (r * width + c) * 4;
    if (sx >= 0 && sy >= 0 && sx < img.width && sy < img.height) data.set(img.data.subarray((sy * img.width + sx) * 4, (sy * img.width + sx) * 4 + 4), o);
    else data[o + 3] = 255;
  }
  if (x < 0) outside({ x: 0, y: 0, width: -x, height });
  if (y < 0) outside({ x: 0, y: 0, width, height: -y });
  if (x + width > img.width) outside({ x: img.width - x, y: 0, width: x + width - img.width, height });
  if (y + height > img.height) outside({ x: 0, y: img.height - y, width, height: y + height - img.height });
  return { width, height, data };
}

function masked(area: Rect[], x: number, y: number): (row: number, column: number) => boolean {
  return (row, column) => {
    const px = column * 8 - x + 4;
    const py = TOP + row * 19 - y + 9;
    return area.some((r) => px >= r.x && px < r.x + r.width && py >= r.y && py < r.y + r.height);
  };
}

function compareCells(seen: Grid, drawn: Grid, skip: (row: number, column: number) => boolean): ScreenResult['cells'] {
  const out: ScreenResult['cells'] = { compared: 0, sameCharacter: 0, sameColour: 0, differences: [] };
  for (let row = 0; row < ROWS; row++) for (let column = 0; column < COLUMNS; column++) {
    const a = seen[row]![column];
    const b = drawn[row]![column];
    if (!a || !b || a.ch === UNREADABLE || skip(row, column)) continue;
    out.compared++;
    // A full block and a space with swapped colours are the same pixels.
    const plain = (c: Cell): Cell => (c.ch === '\u2588' ? { ch: ' ', ink: c.ink, back: c.ink } : c.ch === ' ' ? { ch: ' ', ink: c.back, back: c.back } : c);
    const p = plain(a);
    const q = plain(b);
    if (p.ch === q.ch) out.sameCharacter++;
    if (p.ch === q.ch && p.back === q.back && p.ink === q.ink) out.sameColour++;
    else out.differences.push(`${row},${column} picture ${JSON.stringify(a.ch)} ${a.ink}/${a.back}, drawn ${JSON.stringify(b.ch)} ${b.ink}/${b.back}`);
  }
  return out;
}
