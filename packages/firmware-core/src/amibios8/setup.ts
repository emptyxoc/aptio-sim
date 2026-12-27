import { FirmwareError } from '@aptio/contracts';
import { asciiAt, indexOfText, u16 } from '../containers/bytes.ts';

/** String id that marks an unused place in an option list. */
export const UNUSED = 0xffff;

/** The item is hidden while question `parent` has one of `values`. */
export interface HideIf { parent: number; values: number[] }

export interface A8Question {
  /** Address in the setup segment; pages and conditions refer to it. */
  at: number;
  type: 'option' | 'date' | 'time' | 'text' | 'entry' | 'number' | 'language';
  prompt: number;
  help: number;
  /** Place in the CMOS image: bit address in the low 12 bits, width in bits above (0 = 16). FFFFh = none. */
  token: number;
  flags: number;
  /** Code that says which options exist, or draws the value. Never run. */
  listCode?: number;
  drawCode?: number;
  hideIf?: HideIf;
  /** String ids; the position is the value. */
  options?: number[];
  range?: { min: number; max: number };
  /** A date or time of its own, such as an alarm, instead of the clock. */
  alarm?: boolean;
  length?: number;
}

export type A8Item =
  | { kind: 'line'; at: number; drawn: boolean }
  | { kind: 'heading'; at: number; text: number; flags: number }
  | { kind: 'question'; at: number; question: number }
  | { kind: 'runtime'; at: number; text: number; flags: number; code: number }
  | { kind: 'link'; at: number; text: number; page: number; flags: number; help: number; code?: number; hideIf?: HideIf }
  /** Enter runs code; `confirm` is the string it asks with, `key` the key that does the same. */
  | { kind: 'action'; at: number; text: number; confirm: number; flags: number; help: number; code?: number; key?: number; hideIf?: HideIf };

export interface A8Page { at: number; items: A8Item[] }

export interface A8Setup {
  questions: Map<number, A8Question>;
  /** The menu bar. */
  menu: Extract<A8Item, { kind: 'link' }>[];
  pages: Map<number, A8Page>;
  texts: A8Texts;
}

/** String ids of the texts that belong to the setup program itself. */
export interface A8Texts {
  /** Key legend by kind of item: 0 none, 1 option, 2 date, 3 time, 4 text, 42h submenu. */
  legends: Map<number, number>;
  /** "[Ok]", "[Cancel]", "[Yes]", "[No]" */
  buttons: number[];
  /** Copyright, questions of the exit page, password messages, help. */
  messages: number[];
  weekdays: number[];
}

const MAX_QUESTIONS = 4096;
const MAX_ITEMS = 512;
const MAX_PAGES = 1024;

class Reader {
  readonly b: Uint8Array;
  at: number;
  constructor(b: Uint8Array, at: number) { this.b = b; this.at = at; }
  u8(): number {
    const v = this.b[this.at];
    if (v === undefined) throw new FirmwareError('amibios8-setup', 'The setup tables end early.');
    this.at++;
    return v;
  }
  u16(): number { const lo = this.u8(); return lo | (this.u8() << 8); }
  /** Bit 7 marks the last value. */
  hideIf(): HideIf {
    const parent = this.u16();
    const values: number[] = [];
    for (;;) {
      const v = this.u8();
      values.push(v & 0x7f);
      if (v & 0x80) return { parent, values };
      if (values.length > 64) throw new FirmwareError('amibios8-setup', 'A condition has no end.');
    }
  }
}

function readQuestion(r: Reader): A8Question | null {
  const at = r.at;
  const kind = r.b[at] ?? 0;
  if (kind < 1 || kind > 7) return null;
  r.u8();
  const q: A8Question = { at, type: 'option', prompt: r.u16(), help: 0, token: UNUSED, flags: 0 };
  const tail = (): void => {
    if (q.flags & 0x80) q.help = r.u16();
    if (q.flags & 0x20) q.drawCode = r.u16();
    if (q.flags & 0x40) q.listCode = r.u16();
    if (q.flags & 0x10) q.hideIf = r.hideIf();
  };
  switch (kind) {
    case 1: {
      q.token = r.u16();
      q.flags = r.u8();
      const more = r.u8();
      tail();
      if (more & 2) q.options = Array.from({ length: r.u8() }, () => r.u16());
      break;
    }
    case 2: case 3:
      q.type = kind === 2 ? 'date' : 'time';
      // The clock has widths of 8 and more; an alarm lies in ordinary settings.
      for (let i = kind === 2 ? 4 : 3; i > 0; i--) { const t = r.u16(); if ((t & 0xfff) > 0x5f && t !== 0x8190) q.alarm = true; }
      q.flags = r.u8();
      tail();
      break;
    case 4:
      q.type = 'text';
      q.token = r.u16();
      q.flags = r.u8();
      tail();
      break;
    case 5:
      q.type = 'entry';
      q.token = r.u16();
      q.flags = r.u8();
      q.length = r.u8();
      tail();
      break;
    case 6:
      q.type = 'number';
      q.token = r.u16();
      q.flags = r.u8();
      q.range = { min: r.u16(), max: r.u16() };
      q.length = r.u8();
      tail();
      break;
    default:
      q.type = 'language';
      q.token = r.u16();
      q.help = r.u16();
      q.flags = r.u8();
      r.at += 3;
  }
  return q;
}

export function readPage(b: Uint8Array, at: number): { page: A8Page; end: number } {
  const r = new Reader(b, at);
  const items: A8Item[] = [];
  for (;;) {
    const here = r.at;
    const kind = r.u8();
    if (kind === 0) return { page: { at, items }, end: r.at };
    if (items.length >= MAX_ITEMS) throw new FirmwareError('amibios8-setup', 'A page has no end.');
    switch (kind) {
      case 0x41: items.push({ kind: 'question', at: here, question: r.u16() }); break;
      case 0x42: {
        const text = r.u16();
        const what = r.u8();
        const target = r.u16();
        const flags = r.u8();
        r.u8();
        const help = flags & 0x80 ? r.u16() : 0;
        const code = flags & 0x20 ? r.u16() : undefined;
        const hideIf = flags & 0x10 ? r.hideIf() : undefined;
        const key = flags & 0x04 ? r.u16() : undefined;
        const rest = { ...(code !== undefined ? { code } : {}), ...(hideIf ? { hideIf } : {}) };
        if (what === 1) items.push({ kind: 'link', at: here, text, page: target, flags, help, ...rest });
        else items.push({ kind: 'action', at: here, text, confirm: target, flags, help, ...rest, ...(key !== undefined ? { key } : {}) });
        break;
      }
      case 0x43: items.push({ kind: 'line', at: here, drawn: r.u8() !== 0 }); break;
      case 0x44: { const flags = r.u8(); items.push({ kind: 'heading', at: here, flags, text: r.u16() }); break; }
      case 0x45: { const flags = r.u8(); const text = r.u16(); items.push({ kind: 'runtime', at: here, flags, text, code: r.u16() }); break; }
      case 0x46: r.u16(); break;
      default: throw new FirmwareError('amibios8-setup', `Unknown item ${kind.toString(16)}h on a page of the setup.`);
    }
  }
}

/** Tagged lists in front of `$MPT`: 81 legends, 84 buttons, 85 messages, 82 weekdays, 86, 90 keys. The second byte is the size. */
function readTexts(b: Uint8Array, table: number): A8Texts {
  const texts: A8Texts = { legends: new Map(), buttons: [], messages: [], weekdays: [] };
  const words = (from: number, to: number): number[] => { const out: number[] = []; for (let i = from; i + 2 <= to; i += 2) out.push(u16(b, i)); return out; };
  for (let at = table - 8; at > Math.max(0, table - 0x400); at--) {
    if (b[at] !== 0x81 || b[at + 1] !== 3 + b[at + 2]! * 3 || b[at + b[at + 1]!] !== 0x84) continue;
    for (let i = 0; i < b[at + 2]!; i++) texts.legends.set(b[at + 3 + i * 3]!, u16(b, at + 4 + i * 3));
    let o = at + b[at + 1]!;
    for (let n = 0; n < 8 && o < table; n++) {
      const tag = b[o]!;
      const size = b[o + 1]!;
      if (size < 2) break;
      if (tag === 0x84) texts.buttons = words(o + 2, o + size);
      else if (tag === 0x85) texts.messages = words(o + 2, o + size);
      else if (tag === 0x82) texts.weekdays = words(o + 2, o + size);
      o += size;
    }
    break;
  }
  return texts;
}

/** The whole setup description: `$MPT`, all questions without a gap, the menu bar, then the pages. */
export function readSetup(b: Uint8Array): A8Setup {
  const table = indexOfText(b, '$MPT');
  if (table < 0) throw new FirmwareError('amibios8-setup', 'The file has no setup tables.');
  const r = new Reader(b, table + 12);
  const questions = new Map<number, A8Question>();
  for (;;) {
    const q = readQuestion(r);
    if (!q) break;
    questions.set(q.at, q);
    if (questions.size > MAX_QUESTIONS) throw new FirmwareError('amibios8-setup', 'The setup tables have no end.');
  }
  if (questions.size === 0 || b[r.at] !== 0) {
    throw new FirmwareError('amibios8-setup', `The setup tables of this version (${asciiAt(b, table, 4)}) have another layout: ${(b[r.at] ?? 0).toString(16)}h after ${questions.size} settings.`);
  }
  const bar = readPage(b, r.at + 1).page;
  const menu = bar.items.filter((i) => i.kind === 'link');
  if (menu.length === 0) throw new FirmwareError('amibios8-setup', 'The setup has no menu bar.');
  const pages = new Map<number, A8Page>();
  const open = menu.map((m) => m.page);
  while (open.length > 0) {
    const at = open.shift()!;
    if (pages.has(at)) continue;
    if (pages.size >= MAX_PAGES) throw new FirmwareError('amibios8-setup', 'The setup has too many pages.');
    const { page } = readPage(b, at);
    pages.set(at, page);
    for (const i of page.items) if (i.kind === 'link') open.push(i.page);
  }
  return { questions, menu, pages, texts: readTexts(b, table) };
}
