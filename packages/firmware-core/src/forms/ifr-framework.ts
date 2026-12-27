import type { Expr, ExprToken, Form, FormItem, FormSet, Origin, Question, TextItem, VarStore, Visibility } from '@aptio/contracts';
import { asciiZ, guidAt, hex, u16, u32, u8 } from './bytes.ts';
import { finishDefaults } from './ifr-uefi.ts';
import type { ParseContext, ParsedPackage } from './ifr-uefi.ts';

/**
 * Forms of the EFI Framework, which Aptio IV used before UEFI 2.1 forms (seen: Sabertooth 990FX 1604). Differences:
 * - a question has no number; it is named by a variable and an offset, and so are the operands of conditions;
 * - the variable is chosen by an opcode in front and stays chosen until the next one;
 * - there are no scopes: one "end if" closes a suppress and a gray-out that stand directly behind each other;
 * - date and time are three numeric opcodes each;
 * - conditions are postfix already, unlike in Intel's compiler.
 * All of this was checked against the setupdata of the same image, which names variable, text and defaults of every row.
 */
type CondKind = 'suppressIf' | 'grayOutIf';
interface Cond { kind: CondKind; expr: Expr }
interface Place { store: number; offset: number }

/** Length of the fixed part of every opcode that is read. Longer ones are fine, shorter ones are skipped. */
const LENGTH: Record<number, number> = {
  0x01: 6, 0x02: 4, 0x03: 11, 0x05: 9, 0x06: 12, 0x07: 20, 0x08: 16, 0x09: 9, 0x0f: 11, 0x11: 5, 0x12: 7, 0x13: 7, 0x14: 7,
  0x1a: 20, 0x1b: 20, 0x1c: 14, 0x1d: 4, 0x1e: 11, 0x1f: 11, 0x21: 10, 0x22: 6, 0x23: 9, 0x24: 23, 0x25: 4, 0x26: 6,
};
const EXPRESSION = new Set([0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x22, 0x25, 0x26]);
const MAX_CONDITIONS = 64;
const FLAG = { default: 1, manufacturing: 2, interactive: 4, reset: 0x10 };

export interface FrameworkPackage extends ParsedPackage {
  /** Texts that call the setup when chosen. Without a second text they are buttons. */
  interactive: { form: Form; item: TextItem }[];
}

/** Languages are three-letter codes here; the rest of the app knows the later ones. */
const LANGUAGES: Record<string, string> = {
  eng: 'en-US', fra: 'fr-FR', fre: 'fr-FR', spa: 'es-ES', ger: 'de-DE', deu: 'de-DE', rus: 'ru-RU', jpn: 'ja-JP', kor: 'ko-KR', ita: 'it-IT', por: 'pt-PT',
  chs: 'zh-chs', zho: 'zh-chs', chi: 'zh-cht', cht: 'zh-cht',
};

/** The caller has checked that all offsets rise and lie inside the package. */
export function parseFrameworkStrings(d: Uint8Array, p: number): { language: string; strings: Record<number, string> } {
  const end = p + u32(d, p);
  const text = (at: number): string => {
    let s = '';
    for (let i = p + at; i + 1 < end; i += 2) { const c = u16(d, i); if (c === 0) break; s += String.fromCharCode(c); }
    return s;
  };
  const code = text(u32(d, p + 6)).toLowerCase();
  const count = u32(d, p + 14);
  const strings: Record<number, string> = {};
  // String 0 is the code; string 1 is the language's own name, as in the later format.
  for (let id = 1; id < count; id++) strings[id] = text(u32(d, p + 22 + id * 4));
  return { language: LANGUAGES[code] ?? code, strings };
}

export function parseFrameworkFormPackage(d: Uint8Array, pkg: number, ctx: ParseContext): FrameworkPackage {
  const end = pkg + u32(d, pkg);
  const out: FrameworkPackage = { formSets: [], varStores: [], interactive: [] };
  const start = pkg + 6;
  if (u8(d, start) !== 0x0e) return out;
  const guid = guidAt(d, start + 2);
  const formSet: FormSet = {
    id: ctx.formSetId(guid), guid, moduleId: ctx.moduleId, classGuids: [], classValue: u16(d, start + 30), titleId: u16(d, start + 18), helpId: u16(d, start + 20),
    stringTableId: null, stringScore: 0, forms: [], defaultStores: [], origin: { tag: 'extracted', moduleGuid: ctx.moduleGuid, offset: start, ...(ctx.section ? { section: ctx.section } : {}) },
  };
  out.formSets.push(formSet);
  const dataSize = u16(d, start + 34);
  const storeId = (id: number): string => `${formSet.id}/${id}`;
  // The set's own variable carries its GUID; AMI calls it "Setup".
  const stores = new Map<number, VarStore>([[0, { id: storeId(0), kind: 'buffer', guid, size: dataSize, name: 'Setup' }]]);

  const each = (visit: (op: number, at: number, len: number) => void): void => {
    for (let o = start; o + 2 <= end;) {
      const len = u8(d, o + 1);
      if (len < 2 || o + len > end) return;
      if (len >= (LENGTH[d[o]!] ?? 2)) visit(d[o]!, o, len);
      else ctx.warn('short-question', `Framework opcode 0x${d[o]!.toString(16)} is too short`, o);
      o += len;
    }
  };

  // Numbers for the questions, so that conditions can name them like in the later format.
  const numbers = new Map<string, number>();
  const own = new Map<number, number>();
  const place = (p: Place): string => `${p.store}:${p.offset}`;
  let current = 0;
  let next = 1;
  each((op, at) => {
    if (op === 0x24) stores.set(u16(d, at + 18), { id: storeId(u16(d, at + 18)), kind: 'buffer', guid: guidAt(d, at + 2), size: u16(d, at + 20), name: asciiZ(d, at + 22, at + u8(d, at + 1)) });
    else if (op === 0x25 || op === 0x26) current = u16(d, at + 2);
    else if (op === 0x05 || op === 0x06 || op === 0x07 || op === 0x08 || op === 0x1c || op === 0x23) {
      const key = place({ store: current, offset: u16(d, at + 2) });
      if (!numbers.has(key)) numbers.set(key, next);
      own.set(at, next++);
    }
  });
  out.varStores.push(...stores.values());

  const origin = (offset: number): Origin => ({ tag: 'extracted', moduleGuid: ctx.moduleGuid, offset, ...(ctx.section ? { section: ctx.section } : {}) });
  /** Conditions of one "end if". */
  const groups: Cond[][] = [];
  let open: Cond | null = null;
  let form: Form | null = null;
  let question: Question | null = null;
  let atCondition = 0;
  let clock: { item: Question; parts: number } | null = null;
  let secondary = 0;
  current = 0;

  const all = (): Cond[] => groups.flat();
  const visibility = (): Visibility => {
    const list = all();
    ctx.budget.conditions -= list.length;
    const of = (kind: CondKind): Expr[] => list.filter((c) => c.kind === kind).map((c) => c.expr);
    return { suppressIf: of('suppressIf'), grayOutIf: of('grayOutIf'), disableIf: [] };
  };
  const add = (item: FormItem, at: number): void => {
    if (form) form.items.push(item);
    else ctx.warn('item-outside-form', 'statements outside any form are ignored', at);
  };
  const operand = (p: Place, width: number): ExprToken =>
    ({ op: 'get', varStoreId: storeId(p.store), offset: p.offset, valueType: width >= 4 ? 2 : width === 2 ? 1 : 0 });
  const tokens = (op: number, at: number, len: number): Expr => {
    switch (op) {
      case 0x12: {
        const p = { store: current, offset: u16(d, at + 2) };
        const id = numbers.get(place(p));
        const value = u16(d, at + 5);
        return id !== undefined ? [{ op: 'eqIdVal', questionId: id, value }] : [operand(p, u8(d, at + 4)), { op: 'uint', value }, { op: 'equal' }];
      }
      case 0x14: {
        const p = { store: current, offset: u16(d, at + 2) };
        const id = numbers.get(place(p));
        const count = Math.min(u16(d, at + 5), (len - 7) >> 1);
        const values = Array.from({ length: count }, (_, i) => u16(d, at + 7 + 2 * i));
        if (id !== undefined) return [{ op: 'eqIdValList', questionId: id, values }];
        if (values.length === 0) return [{ op: 'false' }];
        return values.flatMap((value, i): Expr => [operand(p, u8(d, at + 4)), { op: 'uint', value }, { op: 'equal' }, ...(i ? [{ op: 'or' } as const] : [])]);
      }
      case 0x13: {
        const a = { store: current, offset: u16(d, at + 2) };
        const b = { store: secondary, offset: u16(d, at + 5) };
        // How ASUS switches rows off for good.
        if (place(a) === place(b)) return [{ op: 'true' }];
        return [operand(a, u8(d, at + 4)), operand(b, u8(d, at + 4)), { op: 'equal' }];
      }
      case 0x15: return [{ op: 'and' }];
      case 0x16: return [{ op: 'or' }];
      case 0x17: return [{ op: 'not' }];
      default: return [{ op: 'unknown', opcode: op, bytes: hex(d, at + 2, at + len) }];
    }
  };
  /** Three opcodes make one date or time. The first one gives the texts. */
  const addClock = (kind: 'date' | 'time', at: number): void => {
    if (clock?.item.kind === kind && clock.parts < 3) { clock.parts++; return; }
    const item: Question = {
      kind, key: `${formSet.id}/o${at}`, promptId: u16(d, at + 5), helpId: u16(d, at + 7), questionId: 0, flags: { interactive: false, readOnly: false, resetRequired: false, raw: 0 },
      defaults: { source: 'none', candidates: [] }, validators: [], visibility: visibility(), origin: origin(at),
    };
    add(item, at);
    clock = { item, parts: 1 };
  };
  const newQuestion = (kind: Question['kind'], at: number, promptAt: number, flags: number, width: number): Question => {
    const id = own.get(at) ?? 0;
    const w = width >= 8 ? 8 : width >= 4 ? 4 : width >= 2 ? 2 : 1;
    return {
      kind, key: id ? `${formSet.id}/q${id}` : `${formSet.id}/o${at}`, promptId: u16(d, promptAt), helpId: u16(d, promptAt + 2), questionId: id,
      ...(id ? { storage: { varStoreId: storeId(current), offset: u16(d, at + 2), width: kind === 'string' || kind === 'password' ? 2 as const : w } } : {}),
      flags: { interactive: (flags & FLAG.interactive) !== 0, readOnly: false, resetRequired: (flags & FLAG.reset) !== 0, raw: flags },
      defaults: { source: 'none', candidates: [] }, validators: [], visibility: visibility(), origin: origin(at),
    };
  };
  const addDefault = (q: Question, flags: number, value: number | boolean, source: 'ifr-option-flag' | 'ifr-checkbox-flag'): void => {
    if (flags & FLAG.default) q.defaults.candidates.push({ source, cls: 'standard', value });
    if (flags & FLAG.manufacturing) q.defaults.candidates.push({ source, cls: 'failsafe', value });
  };

  let stopped = false;
  each((op, at, len) => {
    if (stopped) return;
    if (ctx.budget.conditions < 0 || groups.length > MAX_CONDITIONS) {
      stopped = true;
      ctx.warn('condition-limit', 'too many conditions, the rest of the form package is ignored', at);
      return;
    }
    if (op !== 0x1a && op !== 0x1b) clock = null;
    if (open && EXPRESSION.has(op)) {
      if (op === 0x25) { current = u16(d, at + 2); secondary = current; }
      else if (op === 0x26) { current = u16(d, at + 2); secondary = u16(d, at + 4); }
      else open.expr.push(...tokens(op, at, len));
      return;
    }
    if (open && op !== 0x0a && op !== 0x19) open = null;
    switch (op) {
      case 0x01:
        form = { formId: u16(d, at + 2), titleId: u16(d, at + 4), items: [], ...(groups.length ? { visibility: visibility() } : {}), origin: origin(at) };
        formSet.forms.push(form);
        break;
      case 0x0b: form = null; break;
      case 0x0a: case 0x19: {
        const kind: CondKind = op === 0x0a ? 'suppressIf' : 'grayOutIf';
        const cond: Cond = { kind, expr: [] };
        const group = groups[groups.length - 1];
        if (open && group && !group.some((c) => c.kind === kind)) group.push(cond);
        else groups.push([cond]);
        open = cond;
        break;
      }
      case 0x18:
        if (!groups.pop()) ctx.warn('stray-end', 'end of a condition without a condition', at, 'info');
        break;
      case 0x11: open = { kind: 'suppressIf', expr: [] }; groups.push([]); break;
      case 0x02: add({ kind: 'subtitle', key: `${formSet.id}/o${at}`, promptId: u16(d, at + 2), helpId: 0, visibility: visibility(), origin: origin(at) }, at); break;
      case 0x03: {
        const item: TextItem = { kind: 'text', key: `${formSet.id}/o${at}`, helpId: u16(d, at + 2), promptId: u16(d, at + 4), textId: u16(d, at + 6), visibility: visibility(), origin: origin(at) };
        add(item, at);
        if (form && u8(d, at + 8) & FLAG.interactive) out.interactive.push({ form, item });
        break;
      }
      case 0x21: add({ kind: 'text', key: `${formSet.id}/o${at}`, helpId: u16(d, at + 2), promptId: u16(d, at + 4), textId: u16(d, at + 6), visibility: visibility(), origin: origin(at) }, at); break;
      case 0x0f: add({ ...newQuestion('ref', at, at + 4, u8(d, at + 8), 0), target: { formId: u16(d, at + 2) } }, at); break;
      case 0x1e: case 0x1f: add(newQuestion('action', at, at + 4, u8(d, at + 8), 0), at); break;
      case 0x05: case 0x23: {
        question = { ...newQuestion(op === 0x05 ? 'oneOf' : 'orderedList', at, at + 5, 0, op === 0x05 ? u8(d, at + 4) : 1), options: [], ...(op === 0x23 ? { maxContainers: u8(d, at + 4) } : {}) };
        atCondition = groups.length;
        add(question, at);
        break;
      }
      case 0x09: {
        if (!question?.options) { ctx.warn('stray-option', 'option outside a question', at); break; }
        const flags = u8(d, at + 6);
        const value = u16(d, at + 4);
        const inner = groups.slice(atCondition).flat();
        const gray = inner.filter((c) => c.kind === 'grayOutIf').map((c) => c.expr);
        question.options.push({
          value, textId: u16(d, at + 2), ...(flags & FLAG.default ? { isDefault: true } : {}), ...(flags & FLAG.manufacturing ? { isManufacturing: true } : {}),
          suppressIf: inner.filter((c) => c.kind === 'suppressIf').map((c) => c.expr), ...(gray.length ? { grayOutIf: gray } : {}),
        });
        if (flags & FLAG.reset) question.flags.resetRequired = true;
        if (flags & FLAG.interactive) question.flags.interactive = true;
        if (question.kind === 'oneOf') addDefault(question, flags, value, 'ifr-option-flag');
        break;
      }
      case 0x10: if (question) finishDefaults(question); question = null; break;
      case 0x06: {
        const flags = u8(d, at + 9);
        const q = newQuestion('checkbox', at, at + 5, flags, u8(d, at + 4));
        addDefault(q, flags, true, 'ifr-checkbox-flag');
        finishDefaults(q);
        add(q, at);
        break;
      }
      case 0x07: {
        const q = newQuestion('numeric', at, at + 5, u8(d, at + 9), u8(d, at + 4));
        q.radix = 'dec';
        q.range = { min: u16(d, at + 12), max: u16(d, at + 14), step: u16(d, at + 16) };
        q.defaults.candidates.push({ source: 'ifr-default', cls: 'standard', value: u16(d, at + 18) });
        finishDefaults(q);
        add(q, at);
        break;
      }
      case 0x08: case 0x1c: add({ ...newQuestion(op === 0x08 ? 'password' : 'string', at, at + 5, u8(d, at + 9), 2), minLength: u8(d, at + 12), maxLength: u8(d, at + 13) }, at); break;
      case 0x1a: addClock('date', at); break;
      case 0x1b: addClock('time', at); break;
      case 0x25: current = u16(d, at + 2); secondary = current; break;
      case 0x26: current = u16(d, at + 2); secondary = u16(d, at + 4); break;
      // Labels, banners, hidden marks, stores (read above) and the ends of set and form.
      case 0x0c: case 0x0d: case 0x0e: case 0x1d: case 0x20: case 0x24: break;
      case 0x04: ctx.extras.images.push({ formSetId: formSet.id, formId: form?.formId, imageId: u16(d, at + 2), animation: false }); break;
      default: ctx.warn('unknown-opcode', `Framework opcode 0x${op.toString(16).padStart(2, '0')} is not read; ${hex(d, at, at + len)}`, at);
    }
  });
  if (groups.length > 0) ctx.warn('open-condition', `${groups.length} conditions are still open at the end`, end, 'info');
  return out;
}

/** After the texts are known: a row that calls the setup and shows nothing on the right is a button. */
export function makeButtons(list: FrameworkPackage['interactive'], strings: Record<number, string>): void {
  for (const { form, item } of list) {
    if ((strings[item.textId] ?? '').trim() !== '') continue;
    const at = form.items.indexOf(item);
    if (at < 0) continue;
    const { key, promptId, helpId, visibility, origin } = item;
    form.items[at] = {
      kind: 'action', key, promptId, helpId, visibility, origin, questionId: 0, flags: { interactive: true, readOnly: false, resetRequired: false, raw: FLAG.interactive },
      defaults: { source: 'none', candidates: [] }, validators: [],
    };
  }
}
