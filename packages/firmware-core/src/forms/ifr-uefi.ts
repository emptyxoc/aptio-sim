import type { DefaultSource, Expr, ExprToken, Form, FormItem, FormSet, OptionValue, Origin, Question, QuestionDefaults, VarStore, Visibility } from '@aptio/contracts';
import { asciiZ, guidAt, hex, i64, u16, u24, u32, u64, u8 } from './bytes.ts';
import type { Budget } from './packages.ts';

/** Everything a form package holds that the shared model has no field for. Nothing is dropped silently. */
export interface FormExtras {
  /** GUIDed opcodes as raw bytes. `name` only for the opcodes EDK II documents. */
  guidOpcodes: { formSetId: string; formId?: number; itemKey?: string; offset: number; guid: string; name?: string; data: string }[];
  rules: { formSetId: string; formId?: number; ruleId: number; expr: Expr }[];
  /** NoSubmitIf / InconsistentIf / WarningIf outside a question. */
  formValidators: { formSetId: string; formId?: number; kind: 'inconsistentIf' | 'noSubmitIf' | 'warningIf'; condition: Expr; messageId: number }[];
  /** Refresh on a driver event; refresh by time is in `Question.refreshSeconds`. */
  refreshEvents: { itemKey: string; eventGuid: string }[];
  /** ResetButton: which default store the button loads. */
  resetButtons: { itemKey: string; defaultId: number }[];
  /** Defaults for stores other than standard (0), manufacturing (1) and safe (2). */
  otherDefaults: ({ itemKey: string; defaultId: number } & DefaultValue)[];
  subtitleFlags: { itemKey: string; flags: number }[];
  modalForms: { formSetId: string; formId: number }[];
  lockedItems: { itemKey: string }[];
  images: { formSetId: string; formId?: number; itemKey?: string; imageId: number; animation: boolean }[];
  /** Read / Write / Value expressions attached to a question. */
  valueExpressions: { itemKey: string; kind: 'read' | 'write' | 'value'; expr: Expr }[];
}

export interface DefaultValue { value?: OptionValue | number[]; expr?: Expr; suppressIf: Expr[] }

export function newExtras(): FormExtras {
  return {
    guidOpcodes: [], rules: [], formValidators: [], refreshEvents: [], resetButtons: [], otherDefaults: [], subtitleFlags: [],
    modalForms: [], lockedItems: [], images: [], valueExpressions: [],
  };
}

export interface ParseContext {
  moduleGuid: string;
  moduleId: string;
  /** Index of the section the package is in. */
  section: number;
  /** Gives the unique form set id for a GUID. */
  formSetId(guid: string): string;
  warn(code: string, message: string, offset: number, severity?: 'info' | 'warn' | 'error'): void;
  extras: FormExtras;
  budget: Budget;
  /** Defaults of string questions are string ids; the text is filled in after pairing. */
  stringDefaults: { formSet: FormSet; question: Question; entry: { value?: OptionValue | number[] }; stringId: number }[];
}

export interface ParsedPackage {
  formSets: FormSet[];
  varStores: VarStore[];
}

type CondKind = 'suppressIf' | 'grayOutIf' | 'disableIf';
interface Frame {
  op: number;
  cond?: { kind: CondKind; expr: Expr };
  question?: QuestionState;
  form?: Form;
  formSet?: FormSet;
  default?: { defaultId: number; suppressIf: Expr[]; done: boolean };
}
interface QuestionState {
  q: Question;
  condDepth: number;
  width: number;
  /** Every default opcode of the question, in firmware order. */
  ordered: NonNullable<QuestionDefaults['computed']>;
}

const MAX_SCOPES = 128;
const TIANO_GUID = '0F0B1735-87A0-4193-B266-538C38AF48CE';
const FRAMEWORK_COMPAT_GUID = '31CA5D1A-D511-4931-B782-AE6B2B178CD7';
/** EDK II bit-field wrapper: offsets and sizes of the questions inside count bits. */
const BIT_VARSTORE_GUID = '82DDD68B-9163-4187-9B27-20A8FD60A71D';
const TIANO_NAMES: Record<number, string> = { 0: 'label', 1: 'banner', 2: 'timeout', 3: 'class', 4: 'subclass' };

const SIMPLE: Record<number, ExprToken> = {
  0x15: { op: 'and' }, 0x16: { op: 'or' }, 0x17: { op: 'not' }, 0x20: { op: 'toLower' }, 0x21: { op: 'toUpper' },
  0x28: { op: 'version' }, 0x2a: { op: 'match' }, 0x2f: { op: 'equal' }, 0x30: { op: 'notEqual' },
  0x31: { op: 'greaterThan' }, 0x32: { op: 'greaterEqual' }, 0x33: { op: 'lessThan' }, 0x34: { op: 'lessEqual' },
  0x35: { op: 'bitwiseAnd' }, 0x36: { op: 'bitwiseOr' }, 0x37: { op: 'bitwiseNot' }, 0x38: { op: 'shiftLeft' }, 0x39: { op: 'shiftRight' },
  0x3a: { op: 'add' }, 0x3b: { op: 'subtract' }, 0x3c: { op: 'multiply' }, 0x3d: { op: 'divide' }, 0x3e: { op: 'modulo' },
  0x41: { op: 'questionRef2' }, 0x46: { op: 'true' }, 0x47: { op: 'false' }, 0x48: { op: 'toUint' }, 0x4a: { op: 'toBoolean' },
  0x4b: { op: 'mid' }, 0x4f: { op: 'stringRef2' }, 0x50: { op: 'conditional' }, 0x52: { op: 'zero' }, 0x53: { op: 'one' },
  0x54: { op: 'ones' }, 0x55: { op: 'undefined' }, 0x56: { op: 'length' }, 0x57: { op: 'dup' }, 0x58: { op: 'this' }, 0x5e: { op: 'catenate' },
};
/** Expression opcodes without a token of their own: Map, ToString, Find, Token, Span, Match2. */
const RAW_EXPRESSION = new Set([0x22, 0x49, 0x4c, 0x4d, 0x59, 0x64]);

export function isExpressionOpcode(op: number): boolean {
  return op in SIMPLE || RAW_EXPRESSION.has(op) || (op >= 0x12 && op <= 0x14) || op === 0x2b || op === 0x2c
    || op === 0x3f || op === 0x40 || (op >= 0x42 && op <= 0x45) || op === 0x4e || op === 0x51 || op === 0x60;
}

/** Parses the opcodes of one form package. The caller has checked the opcode chain. */
export function parseUefiFormPackage(d: Uint8Array, pkg: number, ctx: ParseContext): ParsedPackage {
  const end = pkg + u24(d, pkg);
  const out: ParsedPackage = { formSets: [], varStores: [] };
  const stack: Frame[] = [];
  const conds: { kind: CondKind; expr: Expr }[] = [];
  let formSet: FormSet | null = null;
  let form: Form | null = null;
  let question: QuestionState | null = null;
  let lastItemKey: string | undefined;
  let bitMode = 0;
  let o = pkg + 4;
  let keys = new Map<string, number>();
  let warnedOutside = false;

  const origin = (offset: number): Origin => ({ tag: 'extracted', moduleGuid: ctx.moduleGuid, offset, ...(ctx.section ? { section: ctx.section } : {}) });
  const varId = (id: number): string => `${formSet?.id ?? ''}/${id}`;
  // Items under the same conditions share the lists.
  let shared: Visibility | null = null;
  const visibility = (): Visibility => {
    if (!shared) {
      ctx.budget.conditions -= conds.length;
      const of = (kind: CondKind): Expr[] => conds.filter((c) => c.kind === kind).map((c) => c.expr);
      shared = { suppressIf: of('suppressIf'), grayOutIf: of('grayOutIf'), disableIf: of('disableIf') };
    }
    return { ...shared };
  };
  const innerConditions = (st: QuestionState): typeof conds => {
    ctx.budget.conditions -= conds.length - st.condDepth;
    return conds.slice(st.condDepth);
  };
  const uniqueKey = (base: string): string => {
    const n = (keys.get(base) ?? 0) + 1;
    keys.set(base, n);
    return n === 1 ? base : `${base}~${n}`;
  };
  const addItem = (item: FormItem, at: number): void => {
    lastItemKey = item.key;
    if (form) form.items.push(item);
    else if (!warnedOutside) {
      warnedOutside = true;
      ctx.warn('item-outside-form', 'statements outside any form are ignored', at);
    }
  };

  const token = (at: number, op: number, len: number): ExprToken => {
    const simple = SIMPLE[op];
    if (simple) return simple;
    const b = at + 2;
    const n = len - 2;
    switch (op) {
      case 0x12: if (n >= 4) return { op: 'eqIdVal', questionId: u16(d, b), value: u16(d, b + 2) }; break;
      case 0x13: if (n >= 4) return { op: 'eqIdId', questionId: u16(d, b), otherId: u16(d, b + 2) }; break;
      case 0x14: {
        const count = u16(d, b + 2);
        if (n < 4 || 4 + count * 2 > n) break;
        return { op: 'eqIdValList', questionId: u16(d, b), values: Array.from({ length: count }, (_, i) => u16(d, b + 4 + i * 2)) };
      }
      case 0x2b: case 0x2c:
        if (n >= 5) return { op: op === 0x2b ? 'get' : 'set', varStoreId: varId(u16(d, b)), offset: u16(d, b + 2), valueType: u8(d, b + 4) };
        break;
      case 0x3f: if (n >= 1) return { op: 'ruleRef', ruleId: u8(d, b) }; break;
      case 0x40: if (n >= 2) return { op: 'questionRef1', questionId: u16(d, b) }; break;
      case 0x42: if (n >= 1) return { op: 'uint', value: u8(d, b) }; break;
      case 0x43: if (n >= 2) return { op: 'uint', value: u16(d, b) }; break;
      case 0x44: if (n >= 4) return { op: 'uint', value: u32(d, b) }; break;
      case 0x45: if (n >= 8) return { op: 'uint', value: u64(d, b) }; break;
      case 0x4e: if (n >= 2) return { op: 'stringRef1', stringId: u16(d, b) }; break;
      case 0x51: return { op: 'questionRef3', ...(n >= 2 ? { devicePathId: u16(d, b) } : {}), ...(n >= 18 ? { formSetGuid: guidAt(d, b + 2) } : {}) };
      case 0x60: if (n >= 16) return { op: 'security', permissionGuid: guidAt(d, b) }; break;
      default: break;
    }
    return { op: 'unknown', opcode: op, bytes: hex(d, b, at + len) };
  };

  /**
   * Reads the expression that starts at `o` and moves `o` behind it. An expression is one opcode
   * without scope, or everything up to the end mark of an opcode with scope. Some compilers leave
   * the scope out; expression opcodes are never statements, so further ones still belong to it.
   */
  const readExpr = (): Expr => {
    const expr: Expr = [];
    while (o < end && isExpressionOpcode(d[o]!)) {
      let depth = 0;
      do {
        const op = d[o]!;
        const lb = d[o + 1]!;
        const len = lb & 0x7f;
        if (op === 0x29) depth--;
        else {
          expr.push(token(o, op, len));
          if (lb & 0x80) depth++;
        }
        o += len;
      } while (depth > 0 && o < end);
    }
    return expr;
  };

  /** Value of a one-of option or a default. Undefined for types that carry no constant. */
  const typedValue = (type: number, at: number, limit: number, signedWidth: number): OptionValue | number[] | undefined => {
    const room = limit - at;
    switch (type) {
      case 0: return room >= 1 ? sign(u8(d, at), signedWidth, 1) : undefined;
      case 1: return room >= 2 ? sign(u16(d, at), signedWidth, 2) : undefined;
      case 2: return room >= 4 ? sign(u32(d, at), signedWidth, 4) : undefined;
      case 3: return room >= 8 ? (signedWidth === 8 ? i64(d, at) : u64(d, at)) : undefined;
      case 4: return room >= 1 ? u8(d, at) !== 0 : undefined;
      case 5: return room >= 3 ? [u8(d, at), u8(d, at + 1), u8(d, at + 2)] : undefined;
      case 6: return room >= 4 ? [u16(d, at), u8(d, at + 2), u8(d, at + 3)] : undefined;
      case 7: case 0x0a: return room >= 2 ? u16(d, at) : undefined;
      case 0x0b: return Array.from(d.subarray(at, limit));
      default: return undefined;
    }
  };

  const readQuestionHeader = (at: number, kind: Question['kind'], width: number, len: number): Question => {
    const qid = u16(d, at + 6);
    const vsid = u16(d, at + 8);
    const info = u16(d, at + 10);
    const raw = u8(d, at + 12);
    const base = `${formSet!.id}/q${qid}`;
    const key = uniqueKey(base);
    if (key !== base && qid !== 0) ctx.warn('duplicate-question-id', `question id ${qid} is used more than once in form set ${formSet!.guid}`, at, 'info');
    const q: Question = {
      kind, key, promptId: u16(d, at + 2), helpId: u16(d, at + 4), questionId: qid,
      flags: { interactive: (raw & 0x04) !== 0, readOnly: (raw & 0x01) !== 0, resetRequired: (raw & 0x10) !== 0, reconnect: (raw & 0x40) !== 0, raw },
      defaults: { source: 'none', candidates: [] },
      validators: [], visibility: visibility(), origin: origin(at),
    };
    // Buttons and links carry store 0 or offset FFFFh when they have no value of their own.
    if (vsid !== 0 && !((kind === 'action' || kind === 'ref') && info === 0xffff) && len >= 13) {
      if (bitMode > 0) {
        const bits = kind === 'checkbox' ? 1 : u8(d, at + 13) & 0x3f;
        q.storage = { varStoreId: varId(vsid), offset: info >> 3, width: 4, bitOffset: info & 7, bitWidth: bits };
        const need = (info & 7) + bits;
        q.storage.width = need <= 8 ? 1 : need <= 16 ? 2 : need <= 32 ? 4 : 8;
      } else q.storage = { varStoreId: varId(vsid), offset: info, width: width as 1 | 2 | 4 | 8 };
    }
    return q;
  };

  const addFlagDefault = (st: QuestionState, source: DefaultSource, defaultId: 0 | 1, value: OptionValue): void => {
    st.q.defaults.candidates.push({ source, cls: defaultId === 0 ? 'standard' : 'failsafe', value });
  };

  /** One default opcode. A fixed value also becomes a candidate; everything else needs `computed`. */
  const addDefault = (st: QuestionState, defaultId: number, d0: DefaultValue, stringId?: number): void => {
    const entry: DefaultValue = { ...d0 };
    const constant = entry.expr && constantOf(entry.expr);
    if (constant !== undefined) {
      // Constants are unsigned; the question tells whether its bytes mean a signed number.
      entry.value = typeof constant === 'number' && st.q.radix === 'signed' && constant < 2 ** (st.width * 8) ? sign(constant, st.width, st.width) : constant;
      delete entry.expr;
    }
    // Checkbox defaults come as boolean or as an 8-bit number.
    if (st.q.kind === 'checkbox' && typeof entry.value === 'number') entry.value = entry.value !== 0;
    const entries: { value?: OptionValue | number[] }[] = [];
    // AMI uses the manufacturing store (1) for its failsafe defaults; 2 is the safe class of the specification.
    const cls = defaultId === 0 ? 'standard' : defaultId === 1 || defaultId === 2 ? 'failsafe' : null;
    if (!cls) {
      const other = { itemKey: st.q.key, defaultId, ...entry };
      ctx.extras.otherDefaults.push(other);
      entries.push(other);
    } else {
      const ordered = { cls, ...entry } as const;
      st.ordered.push(ordered);
      entries.push(ordered);
      if (entry.value !== undefined && entry.suppressIf.length === 0) {
        const candidate = { source: 'ifr-default', cls, value: entry.value } as const;
        st.q.defaults.candidates.push(candidate);
        entries.push(candidate);
      }
    }
    if (stringId !== undefined) for (const e of entries) ctx.stringDefaults.push({ formSet: formSet!, question: st.q, entry: e, stringId });
  };

  const closeQuestion = (st: QuestionState): void => {
    // With one conditional entry the order decides, so the fixed ones are listed too.
    if (st.ordered.some((e) => e.expr || e.suppressIf.length)) st.q.defaults.computed = st.ordered;
    finishDefaults(st.q);
  };

  while (o < end) {
    const at = o;
    const op = d[at]!;
    const lb = d[at + 1]!;
    const len = lb & 0x7f;
    const scoped = (lb & 0x80) !== 0;
    o = at + len;

    if (op === 0x29) {
      const f = stack.pop();
      if (!f) continue;
      if (f.cond) { conds.pop(); shared = null; }
      if (f.question) {
        closeQuestion(f.question);
        question = null;
      }
      if (f.form) form = null;
      if (f.op === 0x5f) bitMode--;
      if (f.formSet) { formSet = null; form = null; question = null; }
      continue;
    }
    if (stack.length >= MAX_SCOPES) {
      ctx.warn('scope-limit', `more than ${MAX_SCOPES} nested scopes, the rest of the form package is ignored`, at);
      break;
    }

    if (ctx.budget.conditions < 0) {
      ctx.warn('condition-limit', 'too many conditions, the rest of the form package is ignored', at);
      break;
    }

    const frame: Frame = { op };
    if (!formSet && op !== 0x0e) {
      if (scoped) stack.push({ op: 0 });
      continue;
    }

    switch (op) {
      case 0x0e: {
        const guid = guidAt(d, at + 2);
        const classes = len >= 0x17 ? Math.min(u8(d, at + 0x16) & 3, Math.floor((len - 0x17) / 16)) : 0;
        formSet = {
          id: ctx.formSetId(guid), guid, moduleId: ctx.moduleId, classGuids: Array.from({ length: classes }, (_, i) => guidAt(d, at + 0x17 + i * 16)),
          titleId: u16(d, at + 18), helpId: u16(d, at + 20), stringTableId: null, stringScore: 0, forms: [], defaultStores: [], origin: origin(at),
        };
        keys = new Map();
        out.formSets.push(formSet);
        frame.formSet = formSet;
        break;
      }
      case 0x01: case 0x5d: {
        const formId = u16(d, at + 2);
        // FormMap lists {title, method GUID} pairs; the first title is the one of the standards map.
        form = { formId, titleId: len >= 6 ? u16(d, at + 4) : 0, items: [], ...(conds.length ? { visibility: visibility() } : {}), origin: origin(at) };
        formSet!.forms.push(form);
        frame.form = form;
        if (op === 0x5d) for (let p = at + 4; p + 18 <= at + len; p += 18) ctx.extras.guidOpcodes.push({ formSetId: formSet!.id, formId, offset: p, guid: guidAt(d, p + 2), name: 'formMapMethod', data: hex(d, p, p + 2) });
        if (!scoped) form = null;
        break;
      }
      case 0x02: {
        const key = uniqueKey(`${formSet!.id}/o${at}`);
        addItem({ kind: 'subtitle', key, promptId: u16(d, at + 2), helpId: u16(d, at + 4), visibility: visibility(), origin: origin(at) }, at);
        if (len >= 7 && u8(d, at + 6) !== 0) ctx.extras.subtitleFlags.push({ itemKey: key, flags: u8(d, at + 6) });
        break;
      }
      case 0x03: {
        const key = uniqueKey(`${formSet!.id}/o${at}`);
        addItem({ kind: 'text', key, promptId: u16(d, at + 2), helpId: u16(d, at + 4), textId: len >= 8 ? u16(d, at + 6) : 0, visibility: visibility(), origin: origin(at) }, at);
        break;
      }
      case 0x04: case 0x1f:
        ctx.extras.images.push({ formSetId: formSet!.id, formId: form?.formId, itemKey: question?.q.key, imageId: u16(d, at + 2), animation: op === 0x1f });
        break;
      case 0x05: case 0x07: case 0x06: case 0x08: case 0x0c: case 0x0f: case 0x1a: case 0x1b: case 0x1c: case 0x23: {
        if (len < 13) { ctx.warn('short-question', `question opcode 0x${op.toString(16)} is too short`, at); break; }
        const st = readQuestion(op, at, len);
        addItem(st.q, at);
        if (scoped) { frame.question = st; question = st; } else closeQuestion(st);
        break;
      }
      case 0x0d: {
        const key = uniqueKey(`${formSet!.id}/o${at}`);
        addItem({
          kind: 'resetButton', key, promptId: u16(d, at + 2), helpId: u16(d, at + 4), questionId: 0,
          flags: { interactive: false, readOnly: false, resetRequired: false, raw: 0 }, defaults: { source: 'none', candidates: [] }, validators: [],
          visibility: visibility(), origin: origin(at),
        }, at);
        ctx.extras.resetButtons.push({ itemKey: key, defaultId: len >= 8 ? u16(d, at + 6) : 0 });
        break;
      }
      case 0x09: {
        if (!question || len < 6) { ctx.warn('stray-option', 'option outside a question', at); break; }
        const type = u8(d, at + 5);
        const flags = u8(d, at + 4);
        const signedWidth = question.q.radix === 'signed' ? question.width : 0;
        const value = typedValue(type, at + 6, at + len, signedWidth);
        const inner = innerConditions(question);
        const isDefault = (flags & 0x10) !== 0;
        const isManufacturing = (flags & 0x20) !== 0;
        if (value === undefined || Array.isArray(value)) {
          ctx.warn('option-type', `option value type ${type} is not supported`, at, 'info');
          break;
        }
        const options = (question.q.options ??= []);
        const gray = inner.filter((c) => c.kind === 'grayOutIf').map((c) => c.expr);
        options.push({
          value, textId: u16(d, at + 2), ...(isDefault ? { isDefault } : {}), ...(isManufacturing ? { isManufacturing } : {}),
          suppressIf: inner.filter((c) => c.kind !== 'grayOutIf').map((c) => c.expr), ...(gray.length ? { grayOutIf: gray } : {}),
        });
        if (question.q.kind === 'orderedList') {
          if (type <= 3 && question.q.storage) question.q.storage.width = (1 << type) as 1 | 2 | 4 | 8;
          if (type <= 3) question.width = 1 << type;
        } else {
          if (isDefault) addFlagDefault(question, 'ifr-option-flag', 0, value);
          if (isManufacturing) addFlagDefault(question, 'ifr-option-flag', 1, value);
        }
        break;
      }
      case 0x0a: case 0x19: case 0x1e: {
        const kind: CondKind = op === 0x0a ? 'suppressIf' : op === 0x19 ? 'grayOutIf' : 'disableIf';
        if (!scoped) { ctx.warn('condition-without-scope', `${kind} without scope has no effect`, at, 'info'); break; }
        const expr = readExpr();
        if (expr.length === 0) ctx.warn('empty-condition', `${kind} without an expression`, at);
        frame.cond = { kind, expr };
        conds.push(frame.cond);
        shared = null;
        break;
      }
      case 0x10: case 0x11: case 0x63: {
        const kind = op === 0x10 ? 'noSubmitIf' : op === 0x11 ? 'inconsistentIf' : 'warningIf';
        const condition = scoped ? readExpr() : [];
        const messageId = u16(d, at + 2);
        if (question) question.q.validators.push({ kind, condition, messageId });
        else ctx.extras.formValidators.push({ formSetId: formSet!.id, formId: form?.formId, kind, condition, messageId });
        break;
      }
      case 0x18:
        ctx.extras.rules.push({ formSetId: formSet!.id, formId: form?.formId, ruleId: u8(d, at + 2), expr: scoped ? readExpr() : [] });
        break;
      case 0x24: {
        if (len < 0x17) { ctx.warn('short-varstore', 'variable store opcode is too short', at); break; }
        out.varStores.push({ id: varId(u16(d, at + 18)), kind: 'buffer', guid: guidAt(d, at + 2), size: u16(d, at + 20), name: asciiZ(d, at + 22, at + len) });
        break;
      }
      case 0x26: {
        if (len < 24) { ctx.warn('short-varstore', 'variable store opcode is too short', at); break; }
        out.varStores.push({ id: varId(u16(d, at + 2)), kind: 'efi', guid: guidAt(d, at + 4), attributes: u32(d, at + 20), size: len >= 26 ? u16(d, at + 24) : 0, name: len > 26 ? asciiZ(d, at + 26, at + len) : '' });
        break;
      }
      case 0x25: {
        if (len < 20) { ctx.warn('short-varstore', 'variable store opcode is too short', at); break; }
        out.varStores.push({ id: varId(u16(d, at + 2)), kind: 'nameValue', guid: guidAt(d, at + 4), size: 0, name: '' });
        break;
      }
      case 0x5c: formSet!.defaultStores.push({ nameId: u16(d, at + 2), id: u16(d, at + 4) }); break;
      case 0x5b: {
        if (!question || len < 5) { ctx.warn('stray-default', 'default outside a question', at); break; }
        const defaultId = u16(d, at + 2);
        const type = u8(d, at + 4);
        const inner = innerConditions(question).filter((c) => c.kind !== 'grayOutIf').map((c) => c.expr);
        const signedWidth = question.q.radix === 'signed' ? question.width : 0;
        let value = typedValue(type, at + 5, at + len, signedWidth);
        if (type === 0x0b && Array.isArray(value) && question.q.kind === 'orderedList') value = regroup(value, question.width);
        frame.default = { defaultId, suppressIf: inner, done: value !== undefined };
        if (value !== undefined) addDefault(question, defaultId, { value, suppressIf: inner }, type === 7 ? u16(d, at + 5) : undefined);
        break;
      }
      case 0x5a: case 0x2d: case 0x2e: {
        // The expression may follow without a scope around it (seen in Realtek network forms).
        const expr = readExpr();
        const df = stack[stack.length - 1]?.default;
        if (op === 0x5a && df && !df.done && question) {
          df.done = true;
          addDefault(question, df.defaultId, { expr, suppressIf: df.suppressIf });
        } else if (question) ctx.extras.valueExpressions.push({ itemKey: question.q.key, kind: op === 0x5a ? 'value' : op === 0x2d ? 'read' : 'write', expr });
        break;
      }
      // Zero seconds means no refresh by time.
      case 0x1d: if (question && u8(d, at + 2) > 0) question.q.refreshSeconds = u8(d, at + 2); break;
      case 0x62: if (lastItemKey) ctx.extras.refreshEvents.push({ itemKey: question?.q.key ?? lastItemKey, eventGuid: guidAt(d, at + 2) }); break;
      case 0x61: if (form) ctx.extras.modalForms.push({ formSetId: formSet!.id, formId: form.formId }); break;
      case 0x0b: ctx.extras.lockedItems.push({ itemKey: question?.q.key ?? formSet!.id }); break;
      case 0x27: break;
      case 0x5f: {
        const guid = len >= 18 ? guidAt(d, at + 2) : '';
        const sub = u8(d, at + 18);
        const name = guid === TIANO_GUID ? TIANO_NAMES[sub] : guid === FRAMEWORK_COMPAT_GUID ? (sub === 0 ? 'optionKey' : sub === 1 ? 'varEqName' : undefined) : guid === BIT_VARSTORE_GUID ? 'bitVarStore' : undefined;
        ctx.extras.guidOpcodes.push({
          formSetId: formSet!.id, formId: form?.formId, itemKey: question?.q.key, offset: at, guid, ...(name ? { name } : {}), data: hex(d, at + 18, at + len),
        });
        if (guid === BIT_VARSTORE_GUID && scoped) bitMode++;
        else frame.op = 0; // only the bit-field wrapper counts when its scope closes
        break;
      }
      default:
        if (isExpressionOpcode(op)) {
          ctx.warn('stray-expression', `expression opcode 0x${op.toString(16)} outside a condition`, at, 'info');
          o = at;
          readExpr();
          continue;
        }
        ctx.warn('unknown-opcode', `opcode 0x${op.toString(16).padStart(2, '0')} is not in the specification; ${hex(d, at, at + len)}`, at);
    }
    if (scoped) stack.push(frame);
  }
  if (question) closeQuestion(question);
  return out;

  function readQuestion(op: number, at: number, len: number): QuestionState {
    const flags = u8(d, at + 13);
    let st: QuestionState;
    switch (op) {
      case 0x05: case 0x07: {
        // Inside the bit-field wrapper the low six bits are the bit count and limits are 32 bits wide.
        const size = bitMode > 0 ? 4 : 1 << (flags & 3);
        const display = bitMode > 0 ? (flags >> 6) & 3 : (flags >> 4) & 3;
        const q = readQuestionHeader(at, op === 0x05 ? 'oneOf' : 'numeric', size, len);
        st = { q, condDepth: conds.length, width: size, ordered: [] };
        if (op === 0x07) {
          q.radix = display === 2 ? 'hex' : display === 1 ? 'dec' : 'signed';
          if (14 + size * 3 <= len) {
            const read = (i: number, signed: boolean): number | string => {
              const p = at + 14 + i * size;
              const v = size === 8 ? (signed ? i64(d, p) : u64(d, p)) : size === 4 ? u32(d, p) : size === 2 ? u16(d, p) : u8(d, p);
              return signed && size < 8 ? sign(Number(v), size, size) : v;
            };
            // Display code 0 means signed, but many forms use it for plain unsigned ranges.
            if (q.radix === 'signed' && Number(read(0, true)) > Number(read(1, true))) q.radix = 'dec';
            const s = q.radix === 'signed';
            const limits = [read(0, s), read(1, s), read(2, false)] as const;
            q.range = { min: Number(limits[0]), max: Number(limits[1]), step: Number(limits[2]) };
            if (limits.some((v) => typeof v === 'string')) q.range.exact = { min: String(limits[0]), max: String(limits[1]), step: String(limits[2]) };
          } else ctx.warn('short-question', 'numeric question without limits', at);
        } else q.options = [];
        break;
      }
      case 0x06: {
        const q = readQuestionHeader(at, 'checkbox', 1, len);
        st = { q, condDepth: conds.length, width: 1, ordered: [] };
        if (len >= 14) {
          if (flags & 1) addFlagDefault(st, 'ifr-checkbox-flag', 0, true);
          if (flags & 2) addFlagDefault(st, 'ifr-checkbox-flag', 1, true);
        }
        break;
      }
      case 0x08: {
        const q = readQuestionHeader(at, 'password', 2, len);
        if (len >= 17) { q.minLength = u16(d, at + 13); q.maxLength = u16(d, at + 15); }
        st = { q, condDepth: conds.length, width: 2, ordered: [] };
        break;
      }
      case 0x1c: {
        const q = readQuestionHeader(at, 'string', 2, len);
        if (len >= 15) { q.minLength = u8(d, at + 13); q.maxLength = u8(d, at + 14); }
        st = { q, condDepth: conds.length, width: 2, ordered: [] };
        break;
      }
      case 0x23: {
        const q = readQuestionHeader(at, 'orderedList', 1, len);
        if (len >= 14) q.maxContainers = u8(d, at + 13);
        q.options = [];
        st = { q, condDepth: conds.length, width: 1, ordered: [] };
        break;
      }
      case 0x1a: case 0x1b: {
        const q = readQuestionHeader(at, op === 0x1a ? 'date' : 'time', 4, len);
        // Storage kinds "time" and "wakeup" use the clock, not a variable.
        if (len >= 14 && (flags & 0x30) !== 0) delete q.storage;
        st = { q, condDepth: conds.length, width: 4, ordered: [] };
        break;
      }
      case 0x0f: {
        const q = readQuestionHeader(at, 'ref', 2, len);
        // The length tells the four variants apart; the shortest has no target of its own.
        if (len >= 15) {
          q.target = { formId: u16(d, at + 13) };
          if (len >= 17 && u16(d, at + 15) !== 0) q.target.questionId = u16(d, at + 15);
          if (len >= 33) {
            const guid = guidAt(d, at + 17);
            if (guid !== '00000000-0000-0000-0000-000000000000') q.target.formSetGuid = guid;
          }
        }
        st = { q, condDepth: conds.length, width: 2, ordered: [] };
        break;
      }
      default: {
        const q = readQuestionHeader(at, 'action', 2, len);
        st = { q, condDepth: conds.length, width: 2, ordered: [] };
      }
    }
    return st;
  }
}

/** First candidate per class wins: default opcode, then option flag, then checkbox flag (plan 6.6). */
export function finishDefaults(q: Question): void {
  const rank: Partial<Record<DefaultSource, number>> = { 'ifr-default': 0, 'ifr-option-flag': 1, 'ifr-checkbox-flag': 2 };
  const df = q.defaults;
  df.candidates.sort((a, b) => (rank[a.source] ?? 9) - (rank[b.source] ?? 9));
  const std = df.candidates.find((c) => c.cls === 'standard');
  const safe = df.candidates.find((c) => c.cls === 'failsafe');
  if (std) df.standard = std.value;
  if (safe) df.failsafe = safe.value;
  df.source = std?.source ?? safe?.source ?? 'none';
}

/** Value of an expression that is one constant. */
function constantOf(expr: Expr): OptionValue | undefined {
  const t = expr.length === 1 ? expr[0]! : undefined;
  if (!t) return undefined;
  if (t.op === 'uint') return t.value;
  if (t.op === 'true' || t.op === 'false') return t.op === 'true';
  return t.op === 'zero' ? 0 : t.op === 'one' ? 1 : undefined;
}

function sign(v: number, signedWidth: number, width: number): number {
  if (signedWidth !== width) return v;
  const bits = width * 8;
  return v >= 2 ** (bits - 1) ? v - 2 ** bits : v;
}

/** Buffer defaults of ordered lists are arrays of elements as wide as the options. */
function regroup(bytes: number[], width: number): number[] {
  if (width <= 1) return bytes;
  const out: number[] = [];
  for (let i = 0; i + width <= bytes.length; i += width) {
    let v = 0;
    for (let k = width - 1; k >= 0; k--) v = v * 256 + bytes[i + k]!;
    out.push(v);
  }
  return out;
}
