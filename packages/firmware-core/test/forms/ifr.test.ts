import type { Expr, ExprToken, Question } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { parseFormSets } from '../../src/forms/index.ts';
import type { ParsedForms } from '../../src/forms/index.ts';
import {
  FS_GUID, OTHER_GUID, TRUE, VAR_GUID, ascii, dflt, disableIf, dw, eqIdVal, form, formPackage, formSet, grayOutIf, guid, moduleOf, op, option,
  qh, qw, strings, suppressIf, varStore, w,
} from './builder.ts';
import type { Bytes } from './builder.ts';

const MOD = '899407D7-99FE-43D8-9A21-79EC328CAC21#0';
const FS = `${MOD}/${FS_GUID}`;
const TEXTS = Array.from({ length: 40 }, (_, i) => `text ${i + 1}`);

function run(children: Bytes[]): ParsedForms {
  return parseFormSets({ modules: [moduleOf([...formPackage(formSet(children)), ...strings('en-US', TEXTS)])] });
}
/** Parses questions placed in one form. */
function inForm(...items: Bytes[]): ParsedForms {
  return run([varStore(1, 0x100, 'Setup'), form(0x2710, 3, items)]);
}
const questions = (r: ParsedForms): Question[] => r.formSets[0]!.forms.flatMap((f) => f.items).filter((i): i is Question => i.kind !== 'subtitle' && i.kind !== 'text');
const first = (r: ParsedForms): Question => questions(r)[0]!;
const checkbox = (qid: number, flags = 0, children?: Bytes[], off = 0): Bytes => op(0x06, [...qh(4, 5, qid, 1, off), flags], children);
/** Expression of a SuppressIf around one checkbox. */
function expr(...tokens: Bytes[]): Expr {
  const [head, ...rest] = tokens;
  const scoped = rest.length ? [head![0]!, head![1]! | 0x80, ...head!.slice(2), ...rest.flat(), 0x29, 2] : head!;
  const r = inForm(suppressIf(scoped, [checkbox(1)]));
  expect(r.warnings).toEqual([]);
  return first(r).visibility.suppressIf[0]!;
}

describe('form sets, forms and stores', () => {
  it('reads form set, class GUIDs, default stores, forms', () => {
    const r = parseFormSets({ modules: [moduleOf([...formPackage(formSet([op(0x5c, [...w(6), ...w(0)]), op(0x5c, [...w(7), ...w(1)]), form(1, 3, []), form(2, 4, [])], { classes: [OTHER_GUID, VAR_GUID] })), ...strings('en-US', TEXTS)])] });
    const fs = r.formSets[0]!;
    expect(fs).toMatchObject({ id: FS, guid: FS_GUID, moduleId: MOD, classGuids: [OTHER_GUID, VAR_GUID], titleId: 1, helpId: 2, stringScore: 1 });
    expect(fs.defaultStores).toEqual([{ id: 0, nameId: 6 }, { id: 1, nameId: 7 }]);
    expect(fs.forms.map((f) => [f.formId, f.titleId])).toEqual([[1, 3], [2, 4]]);
    expect(fs.stringTableId).toBe(r.stringTables[0]!.id);
    expect(fs.origin).toMatchObject({ tag: 'extracted', offset: 4 });
  });

  it('accepts a form set without the flags byte', () => {
    const bare = op(0x0e, [...guid(FS_GUID), ...w(1), ...w(2)], [form(1, 3, [])]);
    expect(parseFormSets({ modules: [moduleOf(formPackage(bare))] }).formSets).toHaveLength(1);
  });

  it('reads the three store kinds', () => {
    const r = run([
      varStore(1, 0x123, 'Setup'),
      op(0x26, [...w(2), ...guid(OTHER_GUID), ...dw(7), ...w(0x40), ...ascii('Efi'), 0]),
      op(0x25, [...w(3), ...guid(OTHER_GUID)]),
      form(1, 3, []),
    ]);
    expect(r.varStores).toEqual([
      { id: `${FS}/1`, kind: 'buffer', name: 'Setup', guid: VAR_GUID, size: 0x123 },
      { id: `${FS}/2`, kind: 'efi', name: 'Efi', guid: OTHER_GUID, size: 0x40, attributes: 7 },
      { id: `${FS}/3`, kind: 'nameValue', name: '', guid: OTHER_GUID, size: 0 },
    ]);
  });

  it('gives repeated form sets unique ids', () => {
    const p = formPackage(formSet([form(1, 3, [])]));
    const r = parseFormSets({ modules: [moduleOf([...p, ...p])] });
    expect(r.formSets.map((f) => f.id)).toEqual([FS, `${FS}~2`]);
  });

  it('keeps conditions around a form, rules, form-level checks and modal marks', () => {
    const r = run([
      suppressIf(TRUE, [form(7, 3, [
        op(0x18, [9], [op(0x42, [5])]), op(0x61), op(0x10, w(8), [eqIdVal(1, 2)]), checkbox(1),
      ])]),
    ]);
    expect(r.formSets[0]!.forms[0]!.visibility).toEqual({ suppressIf: [[{ op: 'true' }]], grayOutIf: [], disableIf: [] });
    expect(r.extras.rules).toEqual([{ formSetId: FS, formId: 7, ruleId: 9, expr: [{ op: 'uint', value: 5 }] }]);
    expect(r.extras.modalForms).toEqual([{ formSetId: FS, formId: 7 }]);
    expect(r.extras.formValidators).toEqual([{ formSetId: FS, formId: 7, kind: 'noSubmitIf', condition: [{ op: 'eqIdVal', questionId: 1, value: 2 }], messageId: 8 }]);
  });

  it('reads a standards-map form', () => {
    const r = run([op(0x5d, [...w(12), ...w(3), ...guid(OTHER_GUID)], [checkbox(1)])]);
    expect(r.formSets[0]!.forms[0]).toMatchObject({ formId: 12, titleId: 3 });
    expect(r.formSets[0]!.forms[0]!.items).toHaveLength(1);
  });
});

describe('statements and questions', () => {
  it('keeps subtitles, text and questions in firmware order', () => {
    const r = inForm(op(0x02, [...w(4), ...w(0), 0], []), op(0x03, [...w(5), ...w(6), ...w(7)]), checkbox(1), op(0x02, [...w(8), ...w(9), 1]));
    const items = r.formSets[0]!.forms[0]!.items;
    expect(items.map((i) => i.kind)).toEqual(['subtitle', 'text', 'checkbox', 'subtitle']);
    expect(items[1]).toMatchObject({ promptId: 5, helpId: 6, textId: 7 });
    expect(items[0]!.key).toBe(`${FS}/o${items[0]!.origin.offset}`);
    expect(new Set(items.map((i) => i.key)).size).toBe(4);
    expect(r.extras.subtitleFlags).toEqual([{ itemKey: items[3]!.key, flags: 1 }]);
  });

  it.each([
    [0, 1, [0, 200, 5], [0, 200, 5]],
    [1, 2, [...w(100), ...w(60000), ...w(100)], [100, 60000, 100]],
    [2, 4, [...dw(1), ...dw(0xf0000000), ...dw(0)], [1, 0xf0000000, 0]],
    [3, 8, [...qw(0n), ...qw(0x1_0000_0000n), ...qw(1n)], [0, 0x1_0000_0000, 1]],
  ])('numeric with size code %i', (size, width, body, [min, max, step]) => {
    const q = first(inForm(op(0x07, [...qh(4, 5, 9, 1, 0x20, 0x14), 0x10 | size, ...body])));
    expect(q).toMatchObject({ kind: 'numeric', questionId: 9, key: `${FS}/q9`, radix: 'dec', range: { min, max, step }, storage: { varStoreId: `${FS}/1`, offset: 0x20, width } });
    expect(q.flags).toEqual({ interactive: true, readOnly: false, resetRequired: true, reconnect: false, raw: 0x14 });
  });

  it('reads hex and signed display, and unsigned ranges with the signed code', () => {
    expect(first(inForm(op(0x07, [...qh(4, 5, 9), 0x20, 0, 255, 1])))).toMatchObject({ radix: 'hex', range: { min: 0, max: 255 } });
    const neg = first(inForm(op(0x07, [...qh(4, 5, 9), 0x01, ...w(-500), ...w(500), ...w(5)], [dflt(0, 1, w(-50))])));
    expect(neg).toMatchObject({ radix: 'signed', range: { min: -500, max: 500, step: 5 }, defaults: { standard: -50 } });
    expect(first(inForm(op(0x07, [...qh(4, 5, 9), 0x00, 0, 255, 1])))).toMatchObject({ radix: 'dec', range: { min: 0, max: 255 } });
  });

  it('reads one-of options, their flags and conditions', () => {
    const r = inForm(op(0x05, [...qh(4, 5, 9, 1, 3), 0x10, 0, 2, 0], [
      option(10, 0x30, 0, [0]), suppressIf(eqIdVal(3, 1), [option(11, 0, 0, [1])]), grayOutIf(TRUE, [option(12, 0, 0, [2])]),
    ]));
    const q = first(r);
    expect(q.options).toEqual([
      { value: 0, textId: 10, isDefault: true, isManufacturing: true, suppressIf: [] },
      { value: 1, textId: 11, suppressIf: [[{ op: 'eqIdVal', questionId: 3, value: 1 }]] },
      { value: 2, textId: 12, suppressIf: [], grayOutIf: [[{ op: 'true' }]] },
    ]);
    expect(q.visibility.suppressIf).toEqual([]);
    expect(q.defaults).toEqual({ standard: 0, failsafe: 0, source: 'ifr-option-flag', candidates: [{ source: 'ifr-option-flag', cls: 'standard', value: 0 }, { source: 'ifr-option-flag', cls: 'failsafe', value: 0 }] });
  });

  it('reads option values of every size', () => {
    const q = first(inForm(op(0x05, [...qh(4, 5, 9), 0x13, ...qw(0n), ...qw(0n), ...qw(0n)], [
      option(10, 0, 3, qw(0xffffffffffffffffn)), option(11, 0, 2, dw(0x80000000)), option(12, 0, 1, w(0xffff)), option(13, 0, 4, [1]),
    ])));
    expect(q.options!.map((o) => o.value)).toEqual(['18446744073709551615', 0x80000000, 0xffff, true]);
  });

  it('reads checkbox flags and prefers the default opcode', () => {
    expect(first(inForm(checkbox(1, 3))).defaults).toMatchObject({ standard: true, failsafe: true, source: 'ifr-checkbox-flag' });
    expect(first(inForm(checkbox(1, 0))).defaults).toEqual({ source: 'none', candidates: [] });
    const q = first(inForm(checkbox(1, 1, [dflt(0, 4, [0])])));
    expect(q.defaults).toEqual({ standard: false, source: 'ifr-default', candidates: [{ source: 'ifr-default', cls: 'standard', value: false }, { source: 'ifr-checkbox-flag', cls: 'standard', value: true }] });
  });

  it('reads string, password, date, time, action, reset button', () => {
    const r = inForm(
      op(0x1c, [...qh(4, 5, 1), 2, 10, 0], [dflt(0, 7, w(6))]),
      op(0x08, [...qh(4, 5, 2), ...w(3), ...w(20)]),
      op(0x1a, [...qh(4, 5, 3), 0], [dflt(0, 6, [...w(2026), 12, 24])]),
      op(0x1b, [...qh(4, 5, 4), 0x10], [dflt(0, 5, [22, 3, 4])]),
      op(0x0c, [...qh(4, 5, 5, 0, 0xffff, 4), ...w(0)]),
      op(0x0d, [...w(4), ...w(5), ...w(1)]),
    );
    const [str, pw, date, time, action, reset] = questions(r) as [Question, Question, Question, Question, Question, Question];
    expect(str).toMatchObject({ kind: 'string', minLength: 2, maxLength: 10, defaults: { standard: 'text 6' }, storage: { width: 2 } });
    expect(pw).toMatchObject({ kind: 'password', minLength: 3, maxLength: 20 });
    expect(date.defaults.standard).toEqual([2026, 12, 24]);
    expect(date.storage).toBeDefined();
    expect(time.defaults.standard).toEqual([22, 3, 4]);
    expect(time.storage).toBeUndefined();
    expect(action).toMatchObject({ kind: 'action', questionId: 5, flags: { interactive: true } });
    expect(action.storage).toBeUndefined();
    expect(reset).toMatchObject({ kind: 'resetButton', promptId: 4 });
    expect(r.extras.resetButtons).toEqual([{ itemKey: reset.key, defaultId: 1 }]);
  });

  it('reads all variants of a link', () => {
    const h = qh(4, 5, 0, 0, 0xffff);
    const r = inForm(
      op(0x0f, [...h, ...w(0x11)]), op(0x0f, [...h, ...w(0x12), ...w(0x99)]), op(0x0f, [...h, ...w(0x13), ...w(0), ...guid(OTHER_GUID)]),
      op(0x0f, [...h, ...w(0x14), ...w(0), ...guid(OTHER_GUID), ...w(3)]), op(0x0f, h),
    );
    const qs = questions(r);
    expect(qs.map((q) => q.target)).toEqual([
      { formId: 0x11 }, { formId: 0x12, questionId: 0x99 }, { formId: 0x13, formSetGuid: OTHER_GUID }, { formId: 0x14, formSetGuid: OTHER_GUID }, undefined,
    ]);
    expect(qs.map((q) => q.key)).toEqual([`${FS}/q0`, `${FS}/q0~2`, `${FS}/q0~3`, `${FS}/q0~4`, `${FS}/q0~5`]);
  });

  it('reads ordered lists with their element width', () => {
    const q = first(inForm(op(0x23, [...qh(4, 5, 9), 4, 0], [option(10, 0, 1, w(1)), option(11, 0, 1, w(2)), dflt(0, 0x0b, [...w(2), ...w(1)])])));
    expect(q).toMatchObject({ kind: 'orderedList', maxContainers: 4, storage: { width: 2 }, defaults: { standard: [2, 1] } });
  });

  it('reads EDK II bit fields', () => {
    const r = inForm(op(0x5f, guid('82DDD68B-9163-4187-9B27-20A8FD60A71D'), [
      op(0x07, [...qh(4, 5, 1, 1, 0x43), 0x40 | 5, ...dw(0), ...dw(31), ...dw(1)]), checkbox(2, 0, undefined, 0x47),
    ]), checkbox(3, 0, undefined, 0x47));
    expect(questions(r).map((q) => q.storage)).toEqual([
      { varStoreId: `${FS}/1`, offset: 8, bitOffset: 3, bitWidth: 5, width: 1 },
      { varStoreId: `${FS}/1`, offset: 8, bitOffset: 7, bitWidth: 1, width: 1 },
      { varStoreId: `${FS}/1`, offset: 0x47, width: 1 },
    ]);
    expect(questions(r)[0]).toMatchObject({ radix: 'dec', range: { min: 0, max: 31, step: 1 } });
  });
});

describe('conditions', () => {
  it('flattens nested conditions and ends them with their scope', () => {
    const r = inForm(
      suppressIf(eqIdVal(1, 0), [grayOutIf(TRUE, [checkbox(2), suppressIf(op(0x47), [op(0x02, [...w(4), ...w(0), 0])])]), disableIf(TRUE, [op(0x03, [...w(5), ...w(6), ...w(7)])])]),
      checkbox(3),
    );
    const [cb, sub, text, last] = r.formSets[0]!.forms[0]!.items;
    const a = [{ op: 'eqIdVal', questionId: 1, value: 0 }];
    expect(cb!.visibility).toEqual({ suppressIf: [a], grayOutIf: [[{ op: 'true' }]], disableIf: [] });
    expect(sub!.visibility.suppressIf).toEqual([a, [{ op: 'false' }]]);
    expect(text!.visibility).toEqual({ suppressIf: [a], grayOutIf: [], disableIf: [[{ op: 'true' }]] });
    expect(last!.visibility).toEqual({ suppressIf: [], grayOutIf: [], disableIf: [] });
  });

  it('attaches validators, refresh, value expressions and conditional defaults to the question', () => {
    const r = inForm(checkbox(1, 0, [
      op(0x10, w(8), [eqIdVal(1, 1)]), op(0x11, w(9), [TRUE]), op(0x63, [...w(10), 5], [op(0x47)]), op(0x1d, [2]), op(0x62, guid(OTHER_GUID)),
      op(0x2d, [], [op(0x58)]), op(0x2e, [], [op(0x52)]), op(0x5a, [], [op(0x53)]), op(0x0b),
      suppressIf(TRUE, [dflt(0, 4, [1])]), op(0x5b, [...w(1), 8], [op(0x5a, [], [op(0x54)])]), dflt(0x1000, 4, [1]),
    ]));
    const q = first(r);
    expect(r.warnings).toEqual([]);
    expect(q.validators).toEqual([
      { kind: 'noSubmitIf', condition: [{ op: 'eqIdVal', questionId: 1, value: 1 }], messageId: 8 },
      { kind: 'inconsistentIf', condition: [{ op: 'true' }], messageId: 9 }, { kind: 'warningIf', condition: [{ op: 'false' }], messageId: 10 },
    ]);
    expect(q.refreshSeconds).toBe(2);
    expect(r.extras.refreshEvents).toEqual([{ itemKey: q.key, eventGuid: OTHER_GUID }]);
    expect(r.extras.valueExpressions.map((v) => [v.kind, v.expr[0]!.op])).toEqual([['read', 'this'], ['write', 'zero'], ['value', 'one']]);
    expect(r.extras.lockedItems).toEqual([{ itemKey: q.key }]);
    expect(q.defaults.computed).toEqual([
      { cls: 'standard', value: true, suppressIf: [[{ op: 'true' }]] }, { cls: 'failsafe', expr: [{ op: 'ones' }], suppressIf: [] },
    ]);
    expect(r.extras.otherDefaults).toEqual([{ itemKey: q.key, defaultId: 0x1000, value: true, suppressIf: [] }]);
    expect(q.defaults.candidates).toEqual([]);
  });

  const other = (id: number, value: Bytes): Bytes => op(0x5b, [...w(id), 8], [op(0x5a, [], [value])]);

  it('treats a default expression that is one constant as a fixed value', () => {
    expect(first(inForm(op(0x07, [...qh(4, 5, 9), 0x11, ...w(0), ...w(500), ...w(5)], [other(0, op(0x43, w(65000)))]))).defaults)
      .toEqual({ standard: 65000, source: 'ifr-default', candidates: [{ source: 'ifr-default', cls: 'standard', value: 65000 }] });
    expect(first(inForm(op(0x07, [...qh(4, 5, 9), 0x01, ...w(-500), ...w(500), ...w(5)], [other(0, op(0x43, w(-50)))]))).defaults.standard).toBe(-50);
    expect(first(inForm(checkbox(1, 0, [other(1, op(0x42, [1]))]))).defaults).toMatchObject({ failsafe: true });
  });

  it('lists all defaults in order when one of them has a condition', () => {
    const q = first(inForm(checkbox(1, 0, [suppressIf(TRUE, [dflt(0, 4, [1])]), dflt(0, 4, [0])])));
    expect(q.defaults).toEqual({
      standard: false, source: 'ifr-default', candidates: [{ source: 'ifr-default', cls: 'standard', value: false }],
      computed: [{ cls: 'standard', value: true, suppressIf: [[{ op: 'true' }]] }, { cls: 'standard', value: false, suppressIf: [] }],
    });
  });

  it('resolves conditional text defaults and drops those without a text', () => {
    const q = first(inForm(op(0x1c, [...qh(4, 5, 1), 2, 10, 0], [suppressIf(TRUE, [dflt(0, 7, w(6))]), dflt(0, 7, w(999))])));
    expect(q.defaults).toEqual({ source: 'none', candidates: [], computed: [{ cls: 'standard', value: 'text 6', suppressIf: [[{ op: 'true' }]] }] });
  });

  it('keeps 64-bit limits exact', () => {
    const wide = (...v: bigint[]): Question => first(inForm(op(0x07, [...qh(4, 5, 9), 0x13, ...v.flatMap((x) => [...qw(x)])])));
    expect(wide(0n, 0xffffffffffffffffn, 1n).range).toEqual({ min: 0, max: 2 ** 64, step: 1, exact: { min: '0', max: '18446744073709551615', step: '1' } });
    expect(wide(0n, 500n, 1n).range).toEqual({ min: 0, max: 500, step: 1 });
  });

  it('names the section of a module with several', () => {
    const m = moduleOf([...formPackage(formSet([form(1, 3, [checkbox(1)])])), ...strings('en-US', TEXTS)]);
    const r = parseFormSets({ modules: [{ ...m, sections: [{ ...m.sections[0]!, data: new Uint8Array(64) }, m.sections[0]!] }] });
    const [fs, table] = [r.formSets[0]!, r.stringTables[0]!];
    expect([fs, fs.forms[0]!, fs.forms[0]!.items[0]!, table].map((x) => x.origin.section)).toEqual([1, 1, 1, 1]);
    expect(run([form(1, 3, [])]).formSets[0]!.origin).not.toHaveProperty('section');
  });

  it('reads a write expression that has no scope around it', () => {
    const r = inForm(checkbox(1, 0, [op(0x2e), op(0x58, [], [op(0x2c, [...w(1), ...w(9), 0])]), dflt(0, 4, [1])]));
    expect(r.warnings).toEqual([]);
    expect(r.extras.valueExpressions).toEqual([{ itemKey: `${FS}/q1`, kind: 'write', expr: [{ op: 'this' }, { op: 'set', varStoreId: `${FS}/1`, offset: 9, valueType: 0 }] }]);
    expect(first(r).defaults.standard).toBe(true);
  });

  it('keeps GUIDed opcodes as bytes', () => {
    const r = inForm(op(0x5f, [...guid('0F0B1735-87A0-4193-B266-538C38AF48CE'), 0, ...w(0x1234)]), op(0x5f, [...guid(OTHER_GUID), 1, 2, 3], [checkbox(1)]), checkbox(2));
    expect(r.extras.guidOpcodes.map((g) => [g.guid.slice(0, 8), g.name, g.data])).toEqual([['0F0B1735', 'label', '003412'], ['11223344', undefined, '010203']]);
    expect(questions(r)).toHaveLength(2);
  });
});

describe('expressions', () => {
  const simple: [number, ExprToken['op']][] = [
    [0x15, 'and'], [0x16, 'or'], [0x17, 'not'], [0x20, 'toLower'], [0x21, 'toUpper'], [0x28, 'version'], [0x2a, 'match'], [0x2f, 'equal'], [0x30, 'notEqual'],
    [0x31, 'greaterThan'], [0x32, 'greaterEqual'], [0x33, 'lessThan'], [0x34, 'lessEqual'], [0x35, 'bitwiseAnd'], [0x36, 'bitwiseOr'], [0x37, 'bitwiseNot'],
    [0x38, 'shiftLeft'], [0x39, 'shiftRight'], [0x3a, 'add'], [0x3b, 'subtract'], [0x3c, 'multiply'], [0x3d, 'divide'], [0x3e, 'modulo'], [0x41, 'questionRef2'],
    [0x46, 'true'], [0x47, 'false'], [0x48, 'toUint'], [0x4a, 'toBoolean'], [0x4b, 'mid'], [0x4f, 'stringRef2'], [0x50, 'conditional'], [0x52, 'zero'],
    [0x53, 'one'], [0x54, 'ones'], [0x55, 'undefined'], [0x56, 'length'], [0x57, 'dup'], [0x58, 'this'], [0x5e, 'catenate'],
  ];
  it.each(simple)('opcode 0x%s is %s', (code, name) => { expect(expr(op(code))).toEqual([{ op: name }]); });

  const withData: [Bytes, ExprToken][] = [
    [op(0x13, [...w(5), ...w(6)]), { op: 'eqIdId', questionId: 5, otherId: 6 }],
    [op(0x14, [...w(5), ...w(2), ...w(7), ...w(9)]), { op: 'eqIdValList', questionId: 5, values: [7, 9] }],
    [op(0x2b, [...w(1), ...w(0x20), 1]), { op: 'get', varStoreId: `${FS}/1`, offset: 0x20, valueType: 1 }],
    [op(0x2c, [...w(1), ...w(0x20), 1]), { op: 'set', varStoreId: `${FS}/1`, offset: 0x20, valueType: 1 }],
    [op(0x3f, [4]), { op: 'ruleRef', ruleId: 4 }],
    [op(0x40, w(77)), { op: 'questionRef1', questionId: 77 }],
    [op(0x42, [200]), { op: 'uint', value: 200 }],
    [op(0x43, w(60000)), { op: 'uint', value: 60000 }],
    [op(0x44, dw(0xffffffff)), { op: 'uint', value: 0xffffffff }],
    [op(0x45, qw(1n << 60n)), { op: 'uint', value: (1n << 60n).toString() }],
    [op(0x4e, w(5)), { op: 'stringRef1', stringId: 5 }],
    [op(0x51), { op: 'questionRef3' }],
    [op(0x51, [...w(3), ...guid(OTHER_GUID)]), { op: 'questionRef3', devicePathId: 3, formSetGuid: OTHER_GUID }],
    [op(0x60, guid(OTHER_GUID)), { op: 'security', permissionGuid: OTHER_GUID }],
    [op(0x49, [2]), { op: 'unknown', opcode: 0x49, bytes: '02' }],
    [op(0x4c, [1]), { op: 'unknown', opcode: 0x4c, bytes: '01' }],
    [op(0x4d), { op: 'unknown', opcode: 0x4d, bytes: '' }],
    [op(0x59, [1]), { op: 'unknown', opcode: 0x59, bytes: '01' }],
    [op(0x64, guid(OTHER_GUID)), { op: 'unknown', opcode: 0x64, bytes: '4433221166558877' + '99AABBCCDDEEFF00' }],
  ];
  it.each(withData)('opcode with data %#', (bytes, token) => { expect(expr(bytes)).toEqual([token]); });

  it('keeps postfix order inside a scope', () => {
    expect(expr(eqIdVal(1, 2), eqIdVal(3, 4), op(0x16), op(0x17)).map((t) => t.op)).toEqual(['eqIdVal', 'eqIdVal', 'or', 'not']);
  });

  it('follows nested scopes', () => {
    const inner = eqIdVal(3, 4, [eqIdVal(5, 6), op(0x15)]);
    expect(expr(eqIdVal(1, 2), inner, op(0x16)).map((t) => t.op)).toEqual(['eqIdVal', 'eqIdVal', 'eqIdVal', 'and', 'or']);
  });

  it('collects an expression without a scope of its own', () => {
    const r = inForm(suppressIf([...eqIdVal(1, 2), ...eqIdVal(3, 4), ...op(0x16)], [checkbox(9)]));
    expect(first(r).visibility.suppressIf[0]!.map((t) => t.op)).toEqual(['eqIdVal', 'eqIdVal', 'or']);
  });
});
