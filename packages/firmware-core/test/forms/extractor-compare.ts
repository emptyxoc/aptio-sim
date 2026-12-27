import type { Expr, ExprToken, FirmwareModule, FormItem, FormSet, Question, StringTable, VarStore, Visibility } from '@aptio/contracts';
import type { WasmIfrTextExtractor } from '@aptio/parser-wasm';
import type { FormExtras, ParsedForms } from '../../src/forms/index.ts';

/**
 * Compares our model with the verbose text of IFRExtractor-RS, opcode by opcode. The text gives the
 * offset, the nesting and the decoded fields of every opcode; only the grouping into conditions and
 * expressions is rebuilt here.
 */
export interface OpRecord { offset: number; depth: number; op: string; text: string }

/**
 * Lines read "0x<offset>: <tabs><opcode> <fields> { <raw bytes> }". Strings may contain line breaks and
 * even text like "0x0: Disabled", so the raw bytes decide where an opcode ends.
 */
export function readExtractorText(text: string): OpRecord[] {
  const out: OpRecord[] = [];
  const head = /0x([0-9A-F]+): (\t*)([A-Za-z0-9]+(?:\(\d+\))?) /y;
  const tail = /\{ [0-9A-F]{2} ([0-9A-F]{2})((?: [0-9A-F]{2})*) \}\n/g;
  let at = text.indexOf('\n') + 1;
  while (at > 0 && at < text.length) {
    head.lastIndex = at;
    const h = head.exec(text);
    if (!h) throw new Error(`extractor text not understood at ${at}: ${text.slice(at, at + 60)}`);
    tail.lastIndex = head.lastIndex;
    let t = tail.exec(text);
    while (t && 2 + t[2]!.length / 3 !== (parseInt(t[1]!, 16) & 0x7f)) t = tail.exec(text);
    if (!t) break;
    out.push({ offset: parseInt(h[1]!, 16), depth: h[2]!.length, op: h[3]!, text: text.slice(head.lastIndex, t.index).trimEnd() });
    at = tail.lastIndex;
  }
  return out;
}

export interface Mismatch { what: string; offset: number; ours: string; theirs: string }
export interface CompareResult { items: number; options: number; defaults: number; conditions: number; checks: number; varStores: number; forms: number; mismatches: Mismatch[] }

export interface ImageResult extends CompareResult {
  formSets: number;
  /** Form packages the extractor finds in the sections where we found forms. */
  theirForms: number;
  /** Form sets that could not be compared, because one side has no English text for them. */
  notCompared: string[];
}

/** Compares all form sets of an image. The extractor pairs by itself with every table; ours is picked here. */
export function compareImage(modules: FirmwareModule[], parsed: ParsedForms, ifr: WasmIfrTextExtractor): ImageResult {
  const sum: ImageResult = { formSets: 0, theirForms: 0, forms: 0, items: 0, options: 0, defaults: 0, conditions: 0, checks: 0, varStores: 0, notCompared: [], mismatches: [] };
  const tables = new Map(parsed.stringTables.map((t) => [t.id, t]));
  const stores = new Map<string, VarStore[]>();
  for (const v of parsed.varStores) {
    const owner = v.id.slice(0, v.id.lastIndexOf('/'));
    stores.set(owner, [...(stores.get(owner) ?? []), v]);
  }
  for (const m of modules) m.sections.forEach((section, index) => {
    const mine = parsed.formSets.filter((f) => f.moduleId === m.id && (f.origin.section ?? 0) === index);
    if (!mine.length) return;
    const texts = ifr.extract(section.data, { languages: ['en-US'], verbose: true });
    sum.theirForms += new Set(texts.map((t) => t.formOffset)).size;
    for (const fs of mine) {
      const table = tables.get(fs.stringTableId ?? '');
      const text = texts.find((t) => t.formOffset === fs.origin.offset! - 4 && t.stringOffset >= (table?.origin.offset ?? Infinity));
      if (!table?.languages['en-US'] || !text) { sum.notCompared.push(fs.id); continue; }
      const r = compareFormSet(fs, stores.get(fs.id) ?? [], table, parsed.extras, readExtractorText(text.text));
      sum.formSets++;
      for (const k of ['forms', 'items', 'options', 'defaults', 'conditions', 'checks', 'varStores'] as const) sum[k] += r[k];
      sum.mismatches.push(...r.mismatches);
    }
  });
  return sum;
}

const ITEM_OPS: Record<string, FormItem['kind']> = {
  Subtitle: 'subtitle', Text: 'text', OneOf: 'oneOf', CheckBox: 'checkbox', Numeric: 'numeric', Password: 'password', Action: 'action',
  Ref: 'ref', Date: 'date', Time: 'time', String: 'string', OrderedList: 'orderedList', ResetButton: 'resetButton',
};
const CONDITIONS: Record<string, keyof Visibility> = { SuppressIf: 'suppressIf', GrayOutIf: 'grayOutIf', DisableIf: 'disableIf' };
const CHECKS: Record<string, Question['validators'][number]['kind']> = { NoSubmitIf: 'noSubmitIf', InconsistentIf: 'inconsistentIf', WarningIf: 'warningIf' };
const NOT_EXPRESSION = new Set([
  ...Object.keys(ITEM_OPS), ...Object.keys(CONDITIONS), 'Form', 'FormSet', 'FormMap', 'Image', 'OneOfOption', 'Locked', 'NoSubmitIf', 'InconsistentIf',
  'WarningIf', 'Rule', 'Refresh', 'RefreshId', 'Animation', 'VarStore', 'VarStoreEfi', 'VarStoreNameValue', 'VarStoreDevice', 'End', 'Read', 'Write',
  'Value', 'Default', 'DefaultStore', 'Guid', 'ModalTag',
]);
const NAMES: Partial<Record<ExprToken['op'], string>> = { subtract: 'Substract', eqIdVal: 'EqIdVal', eqIdId: 'EqIdId', eqIdValList: 'EqIdValList' };
const hexOf = (v: number | string): string => '0x' + BigInt(v).toString(16).toUpperCase();

function tokenText(t: ExprToken, S: (id: number) => string): string {
  const name = NAMES[t.op] ?? t.op.charAt(0).toUpperCase() + t.op.slice(1);
  switch (t.op) {
    case 'eqIdVal': return `${name} QuestionId: ${hexOf(t.questionId)}, Value: ${hexOf(t.value)}`;
    case 'eqIdId': return `${name} QuestionId: ${hexOf(t.questionId)}, OtherQuestionId: ${hexOf(t.otherId)}`;
    case 'eqIdValList': return `${name} QuestionId: ${hexOf(t.questionId)}, Values: [${t.values.join(', ')}]`;
    case 'questionRef1': return `${name} QuestionId: ${hexOf(t.questionId)}`;
    case 'uint': return `Uint Value: ${hexOf(t.value)}`;
    case 'get': case 'set': return `${name} VarStoreId: ${hexOf(t.varStoreId.split('/').pop()!)}, VarStoreInfo: ${hexOf(t.offset)}, VarStoreType: ${hexOf(t.valueType)}`;
    case 'stringRef1': return `${name} String: ${S(t.stringId)}`;
    case 'questionRef3': case 'ruleRef': case 'security': return name;
    case 'unknown': return 'unknown';
    default: return name;
  }
}

function theirToken(r: OpRecord): string {
  if (/^Uint(8|16|32|64)$/.test(r.op)) return `Uint ${r.text}`;
  if (/^(Map|ToString|Find|Token|Span|Match2)$/.test(r.op)) return 'unknown';
  if (/^(QuestionRef3|RuleRef|Security)$/.test(r.op)) return r.op;
  return `${r.op} ${r.text}`.trim();
}

/** The expression that follows a condition: one opcode, or a scope, plus further loose expression opcodes. */
function theirExpression(ops: OpRecord[], start: number, depth: number): string[] {
  const out: string[] = [];
  let i = start;
  while (i < ops.length && !NOT_EXPRESSION.has(ops[i]!.op) && ops[i]!.depth === depth) {
    out.push(theirToken(ops[i]!));
    i++;
    while (i < ops.length && ops[i]!.depth > depth) { if (ops[i]!.op !== 'End') out.push(theirToken(ops[i]!)); i++; }
    if (ops[i]?.op === 'End' && ops[i]!.depth === depth && opened(ops, i, depth)) i++;
  }
  return out;
}
/** An end mark at this depth closes the opcode before it only if that opcode opened a scope. */
function opened(ops: OpRecord[], end: number, depth: number): boolean {
  return ops[end - 1]!.depth > depth || ops[end - 1]!.op === 'End';
}

const isDefined = <T>(v: T | undefined): v is T => v !== undefined;

export function compareFormSet(
  fs: FormSet, varStores: VarStore[], table: StringTable, extras: FormExtras, ops: OpRecord[],
): CompareResult {
  const strings = table.languages['en-US'] ?? {};
  const S = (id: number): string => `"${id === 0 ? '' : strings[id] ?? 'InvalidId'}"`;
  const res: CompareResult = { items: 0, options: 0, defaults: 0, conditions: 0, checks: 0, varStores: 0, forms: 0, mismatches: [] };
  const check = (what: string, offset: number, ours: unknown, theirs: unknown): void => {
    const a = JSON.stringify(ours); const b = JSON.stringify(theirs);
    if (a !== b) res.mismatches.push({ what, offset, ours: a ?? 'none', theirs: b ?? 'none' });
  };
  const items = new Map<number, { item: FormItem; formId: number }>();
  for (const f of fs.forms) for (const item of f.items) items.set(item.origin.offset!, { item, formId: f.formId });
  const forms = new Map(fs.forms.map((f) => [f.origin.offset!, f]));
  const stores = new Set(varStores.map((v) => v.id));
  const scopes: { op: string; cond?: { kind: keyof Visibility; expr: string[] }; item?: FormItem; optionCount?: number; checkCount?: number }[] = [];
  const theirDefaults = new Map<string, string[]>();
  const exprs = (list: Expr[]): string[][] => list.map((e) => e.map((t) => tokenText(t, S)));
  let formId = -1;

  for (let i = 0; i < ops.length; i++) {
    const r = ops[i]!;
    while (scopes.length > r.depth) scopes.pop();
    const hasScope = (ops[i + 1]?.depth ?? 0) > r.depth || (ops[i + 1]?.op === 'End' && ops[i + 1]!.depth === r.depth && r.op !== 'End' && closesHere(ops, i));
    const conds = (kind: keyof Visibility, from = 0): string[][] => scopes.slice(from).map((s) => s.cond).filter(isDefined).filter((c) => c.kind === kind).map((c) => c.expr);
    let scope: (typeof scopes)[number] = { op: r.op };
    const kind = ITEM_OPS[r.op];
    if (r.op === 'FormSet') check('form set', r.offset, `Guid: ${fs.guid}, Title: ${S(fs.titleId)}, Help: ${S(fs.helpId)}`, r.text);
    else if (r.op === 'Form') {
      const f = forms.get(r.offset);
      formId = f?.formId ?? -1;
      res.forms++;
      check('form', r.offset, f && `FormId: ${hexOf(f.formId)}, Title: ${S(f.titleId)}`, r.text);
      for (const k of ['suppressIf', 'grayOutIf', 'disableIf'] as const) check(`form ${k}`, r.offset, exprs(f?.visibility?.[k] ?? []), conds(k));
      forms.delete(r.offset);
    } else if (kind) {
      const hit = items.get(r.offset);
      items.delete(r.offset);
      check('item kind', r.offset, hit?.item.kind, kind);
      if (hit) {
        const q = hit.item;
        res.items++;
        scope = { op: r.op, item: q, optionCount: 0 };
        check('form of item', r.offset, hit.formId, formId);
        check(`${kind} fields`, r.offset, itemText(q, S), fieldsOf(r.text, q));
        for (const k of ['suppressIf', 'grayOutIf', 'disableIf'] as const) {
          res.conditions += q.visibility[k].length;
          check(k, r.offset, exprs(q.visibility[k] as Expr[]), conds(k));
        }
      }
    } else if (CONDITIONS[r.op]) scope.cond = { kind: CONDITIONS[r.op]!, expr: theirExpression(ops, i + 1, r.depth + 1) };
    else if (r.op === 'OneOfOption') {
      let at = scopes.length - 1;
      while (at >= 0 && !scopes[at]!.item) at--;
      const s = scopes[at];
      const q = s?.item;
      if (s && q && 'options' in q && q.options) {
        const index = s.optionCount!++;
        const o = q.options[index];
        res.options++;
        check('option', r.offset, o && optionText(o, S), r.text);
        check('option suppressIf', r.offset, o && exprs(o.suppressIf), [...conds('suppressIf', at), ...conds('disableIf', at)]);
        check('option grayOutIf', r.offset, exprs(o?.grayOutIf ?? []), conds('grayOutIf', at));
      } else check('option without question', r.offset, null, r.text);
    } else if (r.op === 'Default') {
      let at = scopes.length - 1;
      while (at >= 0 && !scopes[at]!.item) at--;
      const q = scopes[at]?.item;
      const m = /^DefaultId: (0x[0-9A-F]+) ([\s\S]*)$/.exec(r.text);
      let value = m?.[2] ?? r.text;
      // The value of a default of the type "other" follows as an expression.
      if (value === 'Value: Other' && ops[i + 1]?.op === 'Value') value = constantText(theirExpression(ops, i + 2, ops[i + 2]!.depth));
      if (q?.kind === 'checkbox') value = value.replace(/^Value: (\d+)$/, (_, v: string) => `Value: ${v !== '0'}`);
      const key = q?.key ?? '';
      theirDefaults.set(key, [...(theirDefaults.get(key) ?? []), defaultText(Number(m?.[1]), value, [...conds('suppressIf', at), ...conds('disableIf', at)])]);
    } else if (CHECKS[r.op] || r.op === 'Refresh') {
      const s = [...scopes].reverse().find((x) => x.item);
      const q = s?.item;
      if (s && q && 'validators' in q) {
        res.checks++;
        if (r.op === 'Refresh') check('refresh', r.offset, `RefreshInterval: ${hexOf(q.refreshSeconds ?? 0)}`, r.text);
        else {
          const v = q.validators[(s.checkCount = (s.checkCount ?? 0) + 1) - 1];
          const message = /(?:Error|Warning): ("[\s\S]*")$/.exec(r.text)?.[1] ?? r.text;
          check('question check', r.offset, v && [v.kind, S(v.messageId), v.condition.map((t) => tokenText(t, S))], [CHECKS[r.op], message, theirExpression(ops, i + 1, r.depth + 1)]);
        }
      }
    } else if (/^VarStore(Efi|NameValue)?$/.test(r.op)) {
      const id = Number(/VarStoreId: (0x[0-9A-F]+)/.exec(r.text)?.[1] ?? -1);
      const v = varStores.find((x) => x.id === `${fs.id}/${id}`);
      stores.delete(`${fs.id}/${id}`);
      res.varStores++;
      check('variable store', r.offset, v && [v.guid, v.size, v.name], [/Guid: ([0-9A-F-]+)/.exec(r.text)?.[1], Number(/Size: (0x[0-9A-F]+)/.exec(r.text)?.[1] ?? 0), /Name: "(.*)"/.exec(r.text)?.[1] ?? '']);
    }
    if (hasScope) scopes.push(scope);
  }
  const ours = ourDefaults(fs, extras, S);
  for (const key of new Set([...ours.keys(), ...theirDefaults.keys()])) {
    res.defaults += ours.get(key)?.length ?? 0;
    check(`defaults of ${key.slice(fs.id.length)}`, 0, ours.get(key)?.sort(), theirDefaults.get(key)?.sort());
  }
  for (const [offset, { item }] of items) res.mismatches.push({ what: 'item only in ours', offset, ours: item.kind, theirs: '' });
  for (const [offset] of forms) res.mismatches.push({ what: 'form only in ours', offset, ours: '', theirs: '' });
  for (const id of stores) if (id.startsWith(fs.id + '/')) res.mismatches.push({ what: 'store only in ours', offset: 0, ours: id, theirs: '' });
  return res;
}

/** True when the end mark after opcode i belongs to opcode i: then the opcode after it is at the same depth. */
function closesHere(ops: OpRecord[], i: number): boolean {
  // The extractor prints an end mark at the depth of the opcode it closes, so an end mark at the same
  // depth as the opcode before it closes that opcode.
  return ops[i + 1]!.op === 'End';
}

function optionText(o: { value: number | string | boolean; textId: number; isDefault?: boolean; isManufacturing?: boolean }, S: (id: number) => string): string {
  return `Option: ${S(o.textId)} Value: ${o.value}${o.isDefault ? ', Default' : ''}${o.isManufacturing ? ', MfgDefault' : ''}`;
}

/** Manufacturing (1) and safe (2) are one class in the model. */
function defaultText(id: number, value: string, suppressIf: string[][]): string {
  const cls = id === 0 ? 'standard' : id === 1 || id === 2 ? 'failsafe' : hexOf(id);
  return `${cls} ${value}${suppressIf.length ? ` unless ${JSON.stringify(suppressIf)}` : ''}`;
}

/** An expression that is one constant is a fixed value in the model. */
function constantText(expr: string[]): string {
  const uint = expr.length === 1 ? /^Uint Value: (0x[0-9A-F]+)$/.exec(expr[0]!) : null;
  if (uint) return `Value: ${BigInt(uint[1]!)}`;
  const fixed: Record<string, string> = { True: 'true', False: 'false', Zero: '0', One: '1' };
  return expr.length === 1 && fixed[expr[0]!] !== undefined ? `Value: ${fixed[expr[0]!]}` : JSON.stringify(expr);
}

/** All default opcodes of a form set in the extractor's notation, by question. */
function ourDefaults(fs: FormSet, extras: FormExtras, S: (id: number) => string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const pad = (v: number, n = 2): string => String(v).padStart(n, '0');
  const text = (q: Question, v: unknown): string => {
    if (Array.isArray(v)) return q.kind === 'date' ? `Value: ${pad(v[0], 4)}-${pad(v[1])}-${pad(v[2])}` : q.kind === 'time' ? `Value: ${v.map((x) => pad(x)).join(':')}` : `Value: Buffer: [${v.join(', ')}]`;
    if (q.kind === 'string' || q.kind === 'password') return `String: "${v}"`;
    return `Value: ${typeof v === 'number' && v < 0 ? BigInt(v) + (1n << BigInt((q.storage?.width ?? 8) * 8)) : v}`;
  };
  const add = (q: Question, id: number, e: { value?: unknown; expr?: Expr; suppressIf: Expr[] }): void => {
    const tokens = (x: Expr): string[] => x.map((t) => tokenText(t, S));
    out.set(q.key, [...(out.get(q.key) ?? []), defaultText(id, e.expr ? JSON.stringify(tokens(e.expr)) : text(q, e.value), e.suppressIf.map(tokens))]);
  };
  const byKey = new Map<string, Question>();
  for (const f of fs.forms) for (const q of f.items) {
    if (!('defaults' in q)) continue;
    byKey.set(q.key, q);
    const list = q.defaults.computed ?? q.defaults.candidates.filter((c) => c.source === 'ifr-default').map((c) => ({ ...c, suppressIf: [] }));
    for (const c of list) add(q, c.cls === 'standard' ? 0 : 1, c);
  }
  for (const c of extras.otherDefaults) { const q = byKey.get(c.itemKey); if (q) add(q, c.defaultId, c); }
  return out;
}

/** The fields of the extractor line that our model also holds, in its notation. */
function itemText(q: FormItem, S: (id: number) => string): string[] {
  const head = [`Prompt: ${S(q.promptId)}, Help: ${S(q.helpId)}`];
  if (q.kind === 'subtitle') return head;
  if (q.kind === 'text') return [`${head[0]}, Text: ${S(q.textId)}`];
  if (q.kind === 'resetButton') return head;
  const out = [...head, `QuestionFlags: ${hexOf(q.flags.raw)}`, `QuestionId: ${hexOf(q.questionId)}`];
  if (q.storage) out.push(`VarStoreId: ${hexOf(q.storage.varStoreId.split('/').pop()!)}`, `offset ${hexOf(q.storage.offset)}`);
  if (q.range) {
    const bits = q.storage ? q.storage.width * 8 : 0;
    const raw = (v: number | string): string => { const n = BigInt(v); return hexOf((n < 0n ? n + (1n << BigInt(bits || 64)) : n).toString()); };
    const limits = q.range.exact ?? q.range;
    if (bits) out.push(`Size: ${bits}`);
    out.push(`Min: ${raw(limits.min)}`, `Max: ${raw(limits.max)}`, `Step: ${raw(limits.step)}`);
  }
  if (q.kind === 'string' || q.kind === 'password') out.push(`MinSize: ${hexOf(q.minLength ?? 0)}`, `MaxSize: ${hexOf(q.maxLength ?? 0)}`);
  if (q.kind === 'checkbox') {
    const flag = (cls: string): string => (q.defaults.candidates.some((c) => c.source === 'ifr-checkbox-flag' && c.cls === cls) ? 'Enabled' : 'Disabled');
    out.push(`Default: ${flag('standard')}`, `MfgDefault: ${flag('failsafe')}`);
  }
  if (q.kind === 'orderedList') out.push(`MaxContainers: ${hexOf(q.maxContainers ?? 0)}`);
  if (q.target) out.push(`FormId: ${hexOf(q.target.formId)}`);
  if (q.target?.formSetGuid) out.push(`FormSetGuid: ${q.target.formSetGuid}`);
  return out;
}

function fieldsOf(text: string, q: FormItem): string[] {
  const m = /^(Prompt: "[\s\S]*?", Help: "[\s\S]*?"(?:, Text: "[\s\S]*")?)(?=, (?:Flags|QuestionFlags|DefaultId): |$)/.exec(text);
  const head = m?.[1] ?? text;
  const rest = text.slice(head.length);
  const field = (name: string): string | undefined => new RegExp(`, ${name}: ([^,]+)`).exec(rest)?.[1];
  if (q.kind === 'subtitle' || q.kind === 'text' || q.kind === 'resetButton') return [head];
  const out = [head, `QuestionFlags: ${field('QuestionFlags')}`, `QuestionId: ${field('QuestionId')}`];
  if (q.storage) out.push(`VarStoreId: ${field('VarStoreId')}`, `offset ${field('VarOffset') ?? field('VarStoreInfo')}`);
  if (q.range) {
    if (q.storage) out.push(`Size: ${field('Size')}`);
    out.push(`Min: ${field('Min')}`, `Max: ${field('Max')}`, `Step: ${field('Step')}`);
  }
  if (q.kind === 'string' || q.kind === 'password') out.push(`MinSize: ${field('MinSize')}`, `MaxSize: ${field('MaxSize')}`);
  if (q.kind === 'checkbox') out.push(`Default: ${field('Default')}`, `MfgDefault: ${field('MfgDefault')}`);
  if (q.kind === 'orderedList') out.push(`MaxContainers: ${field('MaxContainers')}`);
  if (q.target) out.push(`FormId: ${field('FormId')}`);
  if (q.target?.formSetGuid) out.push(`FormSetGuid: ${field('FormSetGuid')}`);
  return out;
}
