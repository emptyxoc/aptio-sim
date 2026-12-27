import type { Expr, ExprToken } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { UNDEFINED, UNKNOWN, evaluate, evaluateCondition } from '../src/index.ts';
import type { ExprContext, ExprValue } from '../src/index.ts';

const values = new Map<number, ExprValue>([[1, 5n], [2, 5n], [3, true], [4, 'Text'], [5, UNDEFINED], [6, 0x1_0005n], [7, Uint8Array.of(1, 2)], [8, 0xffff_ffff_ffff_ffffn]]);
const strings: Record<number, string> = { 1: 'Yes', 2: 'y*', 3: '0x1F', 4: '12 apples', 5: 'true' };
const ctx: ExprContext = {
  question: (id, guid) => (guid === 'OTHER' ? 77n : values.has(id) ? values.get(id)! : UNKNOWN),
  self: () => 9n,
  string: (id) => strings[id] ?? null,
  security: (guid) => (guid === 'NO' ? 'unknown' : true),
  store: (_id, offset) => (offset === 0 ? 3n : UNKNOWN),
};

const u = (value: number | string): ExprToken => ({ op: 'uint', value });
const str = (stringId: number): ExprToken => ({ op: 'stringRef1', stringId });
const q = (questionId: number): ExprToken => ({ op: 'questionRef1', questionId });
const T: ExprToken = { op: 'true' };
const F: ExprToken = { op: 'false' };
const U: ExprToken = { op: 'undefined' };
const Q: ExprToken = q(999);
const run = (...e: Expr): ExprValue => evaluate(e, ctx);
const op = (name: string): ExprToken => ({ op: name }) as ExprToken;

const cases: [string, Expr, ExprValue][] = [
  ['true', [T], true], ['false', [F], false], ['zero', [op('zero')], 0n], ['one', [op('one')], 1n],
  ['ones', [op('ones')], 0xffff_ffff_ffff_ffffn], ['undefined', [U], UNDEFINED], ['version', [op('version')], UNKNOWN],
  ['dup', [u(3), op('dup'), op('add')], 6n], ['this', [op('this')], 9n],
  ['uint text', [u('18446744073709551615')], 0xffff_ffff_ffff_ffffn], ['uint damaged', [u('zz')], UNKNOWN],
  ['eqIdVal hit', [{ op: 'eqIdVal', questionId: 1, value: 5 }], true], ['eqIdVal miss', [{ op: 'eqIdVal', questionId: 1, value: 6 }], false],
  ['eqIdVal boolean', [{ op: 'eqIdVal', questionId: 3, value: 1 }], true], ['eqIdVal text', [{ op: 'eqIdVal', questionId: 4, value: 1 }], UNDEFINED],
  ['eqIdVal keeps the full width', [{ op: 'eqIdVal', questionId: 6, value: 5 }], false], ['eqIdVal missing', [{ op: 'eqIdVal', questionId: 999, value: 5 }], UNKNOWN],
  ['eqIdVal 64-bit', [{ op: 'eqIdVal', questionId: 8, value: 0xffff }], false],
  ['eqIdId', [{ op: 'eqIdId', questionId: 1, otherId: 2 }], true], ['eqIdId types differ', [{ op: 'eqIdId', questionId: 1, otherId: 4 }], UNDEFINED],
  ['eqIdId missing', [{ op: 'eqIdId', questionId: 1, otherId: 999 }], UNKNOWN],
  ['eqIdValList', [{ op: 'eqIdValList', questionId: 1, values: [1, 5] }], true], ['eqIdValList empty', [{ op: 'eqIdValList', questionId: 1, values: [] }], false],
  ['questionRef1', [q(1)], 5n], ['questionRef1 missing', [Q], UNKNOWN], ['questionRef2', [u(1), op('questionRef2')], 5n], ['questionRef2 on text', [str(1), op('questionRef2')], UNDEFINED],
  ['questionRef3 plain', [u(1), op('questionRef3')], 5n], ['questionRef3 form set', [u(1), { op: 'questionRef3', formSetGuid: 'OTHER' }], 77n], ['questionRef3 device path', [u(1), { op: 'questionRef3', devicePathId: 3 }], UNKNOWN],
  ['stringRef1', [str(1)], 'Yes'], ['stringRef1 missing', [str(99)], UNKNOWN], ['stringRef2', [u(1), op('stringRef2')], 'Yes'],
  ['ruleRef', [{ op: 'ruleRef', ruleId: 1 }], UNKNOWN], ['security', [{ op: 'security', permissionGuid: 'ANY' }], true], ['security unknown', [{ op: 'security', permissionGuid: 'NO' }], UNKNOWN],
  ['get', [{ op: 'get', varStoreId: '1', offset: 0, valueType: 0 }], 3n], ['get outside', [{ op: 'get', varStoreId: '1', offset: 9, valueType: 0 }], UNKNOWN], ['set', [u(1), { op: 'set', varStoreId: '1', offset: 0, valueType: 0 }], UNKNOWN],
  ['unknown opcode', [T, { op: 'unknown', opcode: 0xee, bytes: 'EE02' }], UNKNOWN],
  ['equal', [u(2), u(2), op('equal')], true], ['equal boolean and number', [T, u(1), op('equal')], true], ['equal text and number', [str(1), u(1), op('equal')], UNDEFINED],
  ['equal text keeps case', [str(1), str(2), op('equal')], false], ['equal bytes', [q(7), q(7), op('equal')], true], ['notEqual', [u(2), u(3), op('notEqual')], true],
  ['greaterThan takes the first pushed as left', [u(3), u(2), op('greaterThan')], true], ['greaterEqual', [u(2), u(2), op('greaterEqual')], true], ['lessThan', [u(3), u(2), op('lessThan')], false],
  ['lessEqual', [u(2), u(2), op('lessEqual')], true], ['compare is unsigned', [op('ones'), u(1), op('greaterThan')], true],
  ['add wraps', [op('ones'), u(2), op('add')], 1n], ['subtract wraps', [u(1), u(2), op('subtract')], 0xffff_ffff_ffff_ffffn], ['multiply wraps', [op('ones'), op('ones'), op('multiply')], 1n],
  ['divide', [u(7), u(2), op('divide')], 3n], ['divide by zero', [u(7), u(0), op('divide')], UNDEFINED], ['modulo', [u(7), u(4), op('modulo')], 3n], ['modulo by zero', [u(7), u(0), op('modulo')], UNDEFINED],
  ['shiftLeft', [u(1), u(4), op('shiftLeft')], 16n], ['shiftLeft far', [u(1), op('ones'), op('shiftLeft')], 0n], ['shiftRight', [u(16), u(4), op('shiftRight')], 1n], ['shiftRight far', [op('ones'), u(64), op('shiftRight')], 0n],
  ['bitwiseAnd', [u(6), u(3), op('bitwiseAnd')], 2n], ['bitwiseOr', [u(6), u(3), op('bitwiseOr')], 7n], ['bitwiseNot', [u(0), op('bitwiseNot')], 0xffff_ffff_ffff_ffffn], ['arithmetic on text', [str(1), u(1), op('add')], UNDEFINED],
  ['toBoolean number', [u(2), op('toBoolean')], true], ['toBoolean text', [str(5), op('toBoolean')], true], ['toBoolean other text', [str(1), op('toBoolean')], UNDEFINED], ['toBoolean bytes', [q(7), op('toBoolean')], true],
  ['toUint hex text', [str(3), op('toUint')], 31n], ['toUint decimal text', [str(4), op('toUint')], 12n], ['toUint boolean', [T, op('toUint')], 1n], ['toUint bytes', [q(7), op('toUint')], 0x0201n],
  ['toUpper', [str(1), op('toUpper')], 'YES'], ['toLower', [str(1), op('toLower')], 'yes'], ['toUpper number', [u(1), op('toUpper')], UNDEFINED],
  ['length', [str(1), op('length')], 3n], ['length bytes', [q(7), op('length')], 2n], ['length number', [u(1), op('length')], UNDEFINED],
  ['conditional true gives the last pushed', [T, u(10), u(20), op('conditional')], 20n], ['conditional false', [F, u(10), u(20), op('conditional')], 10n],
  ['conditional number', [u(1), u(10), u(20), op('conditional')], UNDEFINED], ['conditional unknown', [Q, u(10), u(20), op('conditional')], UNKNOWN],
  ['match', [str(2), str(1), op('match')], true], ['match no', [str(3), str(1), op('match')], false], ['match number', [u(1), str(1), op('match')], UNDEFINED],
  ['catenate', [str(1), str(2), op('catenate')], 'Yesy*'], ['catenate mixed', [str(1), u(1), op('catenate')], UNDEFINED],
  ['mid', [str(1), u(1), u(1), op('mid')], 'e'], ['mid past the end', [str(1), u(9), u(1), op('mid')], ''], ['mid huge', [str(1), u(1), op('ones'), op('mid')], 'es'], ['mid number', [u(1), u(1), u(1), op('mid')], UNDEFINED],
  ['not', [T, op('not')], false], ['not number', [u(1), op('not')], UNDEFINED],
];

describe('expression opcodes', () => {
  it.each(cases)('%s', (_name, expr, expected) => {
    expect(run(...expr)).toEqual(expected);
  });

  it('match handles stars, sets and hostile patterns quickly', () => {
    const match = (pattern: string, text: string): ExprValue =>
      evaluate([str(1), str(2), op('match')], { ...ctx, string: (id) => (id === 1 ? pattern : text) });
    expect(match('*b*d', 'abcd')).toBe(true);
    expect(match('a?c', 'ABC')).toBe(true);
    expect(match('[a-c]x', 'bx')).toBe(true);
    expect(match('[a-c]x', 'dx')).toBe(false);
    expect(match('[', 'a')).toBe(false);
    const start = performance.now();
    expect(match(`${'*a'.repeat(1000)}b`, 'a'.repeat(4000))).toBe(false);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('three-valued logic', () => {
  const table: [string, ExprToken, ExprToken, ExprValue, ExprValue][] = [
    // name, left, right, and, or
    ['true true', T, T, true, true], ['true false', T, F, false, true], ['false false', F, F, false, false],
    ['true unknown', T, Q, UNKNOWN, true], ['unknown true', Q, T, UNKNOWN, true], ['false unknown', F, Q, false, UNKNOWN],
    ['unknown false', Q, F, false, UNKNOWN], ['unknown unknown', Q, Q, UNKNOWN, UNKNOWN],
    // The specification's Undefined is contagious, also against a deciding operand.
    ['true undefined', T, U, UNDEFINED, UNDEFINED], ['false undefined', F, U, UNDEFINED, UNDEFINED],
    ['undefined unknown', U, Q, UNDEFINED, UNDEFINED], ['number true', u(1), T, UNDEFINED, UNDEFINED],
  ];
  it.each(table)('%s', (_name, a, b, and, or) => {
    expect(run(a, b, op('and'))).toBe(and);
    expect(run(a, b, op('or'))).toBe(or);
  });

  it('unknown stays unknown through every other operator', () => {
    expect(run(Q, op('not'))).toBe(UNKNOWN);
    expect(run(Q, u(1), op('add'))).toBe(UNKNOWN);
    expect(run(u(1), Q, op('equal'))).toBe(UNKNOWN);
    expect(run(U, op('not'))).toBe(UNDEFINED);
  });

  it('only a true result acts', () => {
    expect(evaluateCondition([T], ctx)).toBe(true);
    expect(evaluateCondition([u(2)], ctx)).toBe(true);
    expect(evaluateCondition([u(0)], ctx)).toBe(false);
    expect(evaluateCondition([U], ctx)).toBe(false);
    expect(evaluateCondition([str(1)], ctx)).toBe(false);
    expect(evaluateCondition([Q], ctx)).toBe('unknown');
  });
});

describe('damaged expressions', () => {
  it('never throw and give unknown', () => {
    expect(run()).toBe(UNKNOWN);
    expect(run(T, T)).toBe(UNKNOWN);
    for (const name of ['and', 'not', 'add', 'conditional', 'mid', 'dup', 'match', 'questionRef2', 'questionRef3', 'stringRef2', 'toUint']) expect(run(op(name))).toBe(UNKNOWN);
    expect(run({ op: 'set', varStoreId: '', offset: 0, valueType: 0 })).toBe(UNKNOWN);
    expect(run(...Array.from({ length: 300 }, () => T))).toBe(UNKNOWN);
    expect(run(...Array.from({ length: 10_001 }, () => T))).toBe(UNKNOWN);
  });

  it('text cannot grow without limit', () => {
    const grow: Expr = [str(1)];
    for (let i = 0; i < 4000; i++) grow.push({ op: 'dup' }, { op: 'catenate' });
    const start = performance.now();
    expect(run(...grow)).toBe(UNKNOWN);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
