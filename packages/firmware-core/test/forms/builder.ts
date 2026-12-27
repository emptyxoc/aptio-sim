import type { FirmwareModule, SectionKind } from '@aptio/contracts';

/** Small assembler for HII packages. Layouts follow UEFI 2.10, chapter 33. */
export type Bytes = number[];

export const w = (v: number): Bytes => [v & 0xff, (v >> 8) & 0xff];
export const dw = (v: number): Bytes => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
export const qw = (v: bigint): Bytes => Array.from({ length: 8 }, (_, i) => Number((v >> BigInt(8 * i)) & 0xffn));
export const ascii = (s: string): Bytes => [...s].map((c) => c.charCodeAt(0));
export const ucs2 = (s: string): Bytes => [...Array.from({ length: s.length }, (_, i) => w(s.charCodeAt(i))).flat(), 0, 0];

export function guid(text: string): Bytes {
  const h = text.replace(/-/g, '');
  const b = Array.from({ length: 16 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
  return [b[3]!, b[2]!, b[1]!, b[0]!, b[5]!, b[4]!, b[7]!, b[6]!, ...b.slice(8)];
}

export const FS_GUID = '7B59104A-C00D-4158-87FF-F04D6396A915';
export const VAR_GUID = 'EC87D643-EBA4-4BB5-A1E5-3F3E36B20DA9';
export const OTHER_GUID = '11223344-5566-7788-99AA-BBCCDDEEFF00';

/** One opcode; with children it opens a scope and closes it with an end mark. */
export function op(code: number, body: Bytes = [], children?: Bytes[]): Bytes {
  const len = body.length + 2;
  if (len > 0x7f) throw new Error('opcode too long');
  if (!children) return [code, len, ...body];
  return [code, len | 0x80, ...body, ...children.flat(), 0x29, 0x02];
}

export const formSet = (children: Bytes[], o: { guid?: string; title?: number; help?: number; classes?: string[] } = {}): Bytes => {
  const classes = o.classes ?? [];
  return op(0x0e, [...guid(o.guid ?? FS_GUID), ...w(o.title ?? 1), ...w(o.help ?? 2), classes.length, ...classes.flatMap(guid)], children);
};
export const form = (id: number, title: number, children: Bytes[]): Bytes => op(0x01, [...w(id), ...w(title)], children);
export const varStore = (id: number, size: number, name: string): Bytes => op(0x24, [...guid(VAR_GUID), ...w(id), ...w(size), ...ascii(name), 0]);

/** Question header: prompt, help, question id, store, offset or name, flags. */
export const qh = (prompt: number, help: number, qid: number, vs = 1, off = 0, flags = 0): Bytes =>
  [...w(prompt), ...w(help), ...w(qid), ...w(vs), ...w(off), flags];
export const option = (text: number, flags: number, type: number, value: Bytes, children?: Bytes[]): Bytes => op(0x09, [...w(text), flags, type, ...value], children);
export const dflt = (id: number, type: number, value: Bytes): Bytes => op(0x5b, [...w(id), type, ...value]);

export const eqIdVal = (qid: number, v: number, children?: Bytes[]): Bytes => op(0x12, [...w(qid), ...w(v)], children);
export const TRUE = op(0x46);
export const suppressIf = (expr: Bytes, children: Bytes[]): Bytes => op(0x0a, [], [expr, ...children]);
export const grayOutIf = (expr: Bytes, children: Bytes[]): Bytes => op(0x19, [], [expr, ...children]);
export const disableIf = (expr: Bytes, children: Bytes[]): Bytes => op(0x1e, [], [expr, ...children]);

export function pkg(type: number, body: Bytes): Bytes {
  const len = body.length + 4;
  return [len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff, type, ...body];
}
export const formPackage = (...sets: Bytes[]): Bytes => pkg(0x02, sets.flat());

export function stringPackage(language: string, blocks: Bytes[], end = true): Bytes {
  const hdr = 46 + language.length + 1;
  return pkg(0x04, [...dw(hdr), ...dw(hdr), ...new Array<number>(32).fill(0), ...w(1), ...ascii(language), 0, ...blocks.flat(), ...(end ? [0x00] : [])]);
}
/** Strings 1..n as UCS-2 blocks. */
export const strings = (language: string, texts: string[]): Bytes => stringPackage(language, texts.map((t) => [0x14, ...ucs2(t)]));

export function packageList(listGuid: string, packages: Bytes[]): Bytes {
  const body = [...packages.flat(), ...pkg(0xdf, [])];
  return [...guid(listGuid), ...dw(body.length + 20), ...body];
}

/** Minimal PE32+ image with one section that holds an 'HII' resource. */
export function peWithHii(list: Bytes): Bytes {
  const out = new Array<number>(0x200).fill(0);
  const put = (at: number, b: Bytes): void => { b.forEach((v, i) => { out[at + i] = v; }); };
  put(0, ascii('MZ'));
  put(0x3c, dw(0x80));
  put(0x80, [...ascii('PE'), 0, 0, ...w(0x8664), ...w(1)]);
  put(0x80 + 20, w(240));
  const opt = 0x80 + 24;
  put(opt, w(0x20b));
  put(opt + 108, dw(16));
  put(opt + 112 + 16, [...dw(0x1000), ...dw(0x100 + list.length)]);
  put(opt + 240, [...ascii('.rsrc'), 0, 0, 0, ...dw(0x100 + list.length), ...dw(0x1000), ...dw(0x100 + list.length), ...dw(0x200)]);
  const dir = (named: number, ids: number): Bytes => [...new Array<number>(12).fill(0), ...w(named), ...w(ids)];
  const rsrc = [
    ...dir(1, 0), ...dw(0x80000060), ...dw(0x80000018), // 0x00: type 'HII' -> 0x18
    ...dir(0, 1), ...dw(1), ...dw(0x80000030), // 0x18: name -> 0x30
    ...dir(0, 1), ...dw(0), ...dw(0x00000050), // 0x30: language -> data entry at 0x50
    ...new Array<number>(8).fill(0),
    ...dw(0x1080), ...dw(list.length), ...dw(0), ...dw(0), // 0x50: RVA, size
    ...w(3), ...w(0x48), ...w(0x49), ...w(0x49), // 0x60: name
  ];
  while (rsrc.length < 0x80) rsrc.push(0);
  return [...out, ...rsrc, ...list];
}

export function moduleOf(data: Bytes | Uint8Array, kind: SectionKind = 'pe32', guidText = '899407D7-99FE-43D8-9A21-79EC328CAC21'): FirmwareModule {
  return {
    id: `${guidText}#0`, guid: guidText, fileType: 'driver', volumeIndex: 0, imageOffset: null,
    sections: [{ kind, data: data instanceof Uint8Array ? data : Uint8Array.from(data) }],
  };
}

/** Deterministic noise. */
export function noise(length: number, seed: number): Uint8Array {
  const d = new Uint8Array(length);
  let s = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; d[i] = s & 0xff; }
  return d;
}
