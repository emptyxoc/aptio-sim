import type { FirmwareModule, FormItem, FormSet, Question, StringTable, VarStore } from '@aptio/contracts';
import { ascii, dw, guid, ucs2, w } from '../forms/builder.ts';
import type { Bytes } from '../forms/builder.ts';

export const SETUP_MODULE = '899407D7-99FE-43D8-9A21-79EC328CAC21';
export const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
export const NVRAM = 'CEF5B9A3-476D-497F-9FDC-E98143E0422C';
export const SETUP_FS = '7B59104A-C00D-4158-87FF-F04D6396A915';
export const SETUP_VAR = 'EC87D643-EBA4-4BB5-A1E5-3F3E36B20DA9';
export const OTHER_FS = '11223344-5566-7788-99AA-BBCCDDEEFF00';

export function module(guidText: string, data: Bytes | Uint8Array, kind: FirmwareModule['sections'][number]['kind'] = 'pe32', o: Partial<FirmwareModule> & { n?: number } = {}): FirmwareModule {
  const { n = 0, ...rest } = o;
  return {
    id: `${guidText}#${n}`, guid: guidText, fileType: 'driver', volumeIndex: 0, imageOffset: null,
    sections: [{ kind, data: data instanceof Uint8Array ? data : Uint8Array.from(data) }], ...rest,
  };
}

export interface ControlSpec { type?: number; questionId: number; flags?: number; ifrOffset: number; failsafe?: number; optimal?: number; width?: number; declared?: [number, number][]; target?: number }
export interface PageSpec { formSetIndex: number; formId: number; controls: ControlSpec[] }

const value = (v: number, width: number): Bytes => Array.from({ length: width }, (_, i) => Math.floor(v / 256 ** i) % 256);

/** A $SPF body with the tables the parser reads. */
export function setupData(o: { formSets: string[]; pages: PageSpec[]; variables?: { guid: string; name: string; store: number; size: number }[] }): Uint8Array {
  const out: Bytes = [...ascii('$SPF'), ...w(0x200), ...new Array<number>(0x48 - 6).fill(0)];
  const put32 = (at: number, v: number): void => { dw(v).forEach((b, i) => { out[at + i] = b; }); };
  /** Appends count, offsets and records; offsets count from the table or from 0. */
  const table = (records: Bytes[], base: 'table' | 'section'): number => {
    const at = out.length;
    let next = 4 + 4 * records.length;
    const offsets = records.map((r) => { const v = next; next += r.length; return base === 'table' ? v : at + v; });
    out.push(...dw(records.length), ...offsets.flatMap(dw), ...records.flat());
    return at;
  };
  const controls: Bytes = [];
  const pages = o.pages.map((p, index): Bytes => {
    const offsets = p.controls.map((c) => {
      const at = controls.length;
      const width = c.width ?? 1;
      controls.push(
        ...dw(0), ...dw(0), ...dw(0), ...w(c.questionId), ...w(0), ...dw(c.declared?.length ?? 0), ...w(c.type ?? 6), ...w(index),
        ...w(c.target ?? 0xffff), ...w(0), ...dw(c.flags ?? 1), ...w(0), ...w(0), ...w(0), ...w(0), ...dw(c.ifrOffset), ...dw(0),
        ...dw(0), ...dw(0), ...w(width), ...w(width), ...w(0), ...w(0),
        ...value(c.failsafe ?? 0, width), ...value(c.optimal ?? 0, width), ...(c.declared ?? []).flatMap(([id, v]) => [...w(id), ...value(v, width)]),
      );
      return at;
    });
    return [...dw(0), ...dw(0), ...w(p.formSetIndex), ...w(p.formId), ...w(0), ...w(1), ...w(index), ...w(0), ...dw(0), ...dw(0), ...dw(offsets.length), ...offsets.flatMap(dw)];
  });
  put32(0x2c, table(pages, 'section'));
  put32(0x30, out.length);
  out.push(...controls);
  put32(0x34, table((o.variables ?? []).map((v): Bytes => {
    const name = ucs2(v.name);
    return [...guid(v.guid), ...name, ...new Array<number>(80 - name.length).fill(0), ...dw(7), ...dw(v.store), ...new Array<number>(16).fill(0), ...dw(v.size)];
  }), 'table'));
  put32(0x38, out.length);
  out.push(...o.formSets.slice(1).flatMap(() => [...dw(0x1000), ...dw(0)]));
  put32(0x40, table(o.formSets.map((g): Bytes => [...guid(g), ...dw(0)]), 'table'));
  put32(0x44, out.length);
  return Uint8Array.from(out);
}

export interface NvarSpec { name: string; guidIndex: number; data: Bytes; attributes?: number; next?: number }
export function nvar(e: NvarSpec): Bytes {
  const body = [e.guidIndex, ...ascii(e.name), 0, ...e.data];
  return [...ascii('NVAR'), ...w(10 + body.length), ...dw(e.next ?? 0xffffff).slice(0, 3), e.attributes ?? 0x82, ...body];
}
/** Store: entries, free space, GUID table growing downwards from the end. */
export const nvarStore = (entries: Bytes[], guids: string[], free = 0): Bytes => [...entries.flat(), ...new Array<number>(free).fill(0xff), ...[...guids].reverse().flatMap(guid)];
/** The usual nesting: StdDefaults holds a store of its own. */
export function defaultsImage(variables: NvarSpec[], guids: string[], name = 'StdDefaults'): Uint8Array {
  return Uint8Array.from(nvarStore([nvar({ name, guidIndex: 0, data: nvarStore(variables.map(nvar), guids) })], ['4599D26F-1A11-49B8-B91F-858745CFF824'], 8));
}

export const menuRecord = (g: string, formId: number): Bytes => [...guid(g), ...w(formId), ...new Array<number>(14).fill(0)];
export const gap: Bytes = new Array<number>(32).fill(0xcc);

type NewQuestion = Partial<Question> & { questionId: number; kind: Question['kind'] };
export function question(fsId: string, at: number, q: NewQuestion): Question {
  return {
    key: `${fsId}/q${q.questionId}`, promptId: q.questionId, helpId: 0, visibility: { suppressIf: [], grayOutIf: [], disableIf: [] },
    origin: { tag: 'extracted', moduleGuid: SETUP_MODULE, offset: at }, flags: { interactive: true, readOnly: false, resetRequired: false, raw: 0 },
    defaults: { source: 'none', candidates: [] }, validators: [], ...q,
  };
}
export const textItem = (fsId: string, at: number, promptId: number): FormItem => ({
  kind: 'text', key: `${fsId}/o${at}`, promptId, helpId: 0, textId: 0, visibility: { suppressIf: [], grayOutIf: [], disableIf: [] },
  origin: { tag: 'extracted', moduleGuid: SETUP_MODULE, offset: at },
});

/** Form set whose package starts at 0x100 of the module, so its opcode is at 0x104. */
export function formSet(guidText: string, forms: { formId: number; titleId?: number; items?: FormItem[] }[], o: Partial<FormSet> = {}): FormSet {
  const moduleId = o.moduleId ?? `${SETUP_MODULE}#0`;
  return {
    id: `${moduleId}/${guidText}`, guid: guidText, moduleId, classGuids: [], titleId: 1, helpId: 0, stringTableId: 'strings', stringScore: 1,
    forms: forms.map((f) => ({ formId: f.formId, titleId: f.titleId ?? f.formId, items: f.items ?? [], origin: { tag: 'extracted' } })),
    defaultStores: [], origin: { tag: 'extracted', moduleGuid: SETUP_MODULE, offset: 0x104 }, ...o,
  };
}
export const varStore = (fsId: string, id: number, name: string, size: number, g = SETUP_VAR): VarStore => ({ id: `${fsId}/${id}`, kind: 'efi', name, guid: g, size });
export const strings = (texts: Record<number, string>): StringTable => ({ id: 'strings', moduleId: `${SETUP_MODULE}#0`, origin: { tag: 'extracted' }, languages: { 'en-US': texts } });
