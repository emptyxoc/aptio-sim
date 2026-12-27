import type { Expr, Tri } from '@aptio/contracts';

/** The specification's Undefined value: a normal operand that makes most operators undefined. */
export const UNDEFINED = null;
/** Not a specification value: we cannot know what the board would compute. */
export const UNKNOWN: unique symbol = Symbol('unknown');

/** Integers are unsigned 64-bit, as in the specification. */
export type ExprValue = boolean | bigint | string | Uint8Array | typeof UNDEFINED | typeof UNKNOWN;

export interface ExprContext {
  /** UNKNOWN when the question does not exist in the model, UNDEFINED when it carries no value. */
  question(questionId: number, formSetGuid?: string): ExprValue;
  /** Value of the question the expression belongs to. */
  self(): ExprValue;
  /** Null when the string does not exist. */
  string(stringId: number): string | null;
  security(permissionGuid: string): Tri;
  store(varStoreId: string, offset: number, valueType: number): ExprValue;
}

export const MAX_STEPS = 10_000;
export const MAX_STACK = 256;
export const MAX_TEXT = 4096;

const ONES = 0xffff_ffff_ffff_ffffn;

/** Boolean and integer operands compare and calculate as 64-bit numbers. */
function asUint(v: ExprValue): bigint | null {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'boolean') return v ? 1n : 0n;
  return null;
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = a[i]! - b[i]!;
    if (d !== 0) return d;
  }
  return a.length - b.length;
}

/** Negative, zero or positive; null when the types cannot be compared. */
function compare(a: ExprValue, b: ExprValue): number | null {
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  if (a instanceof Uint8Array && b instanceof Uint8Array) return compareBytes(a, b);
  const x = asUint(a);
  const y = asUint(b);
  if (x === null || y === null) return null;
  return x < y ? -1 : x > y ? 1 : 0;
}

export function textToUint(text: string): bigint {
  const t = text.trim();
  const hex = /^0x([0-9a-f]+)/i.exec(t);
  if (hex) return BigInt.asUintN(64, BigInt(`0x${hex[1]!.slice(0, 64)}`));
  const dec = /^\d+/.exec(t);
  return dec ? BigInt.asUintN(64, BigInt(dec[0].slice(0, 64))) : 0n;
}

function bytesToUint(b: Uint8Array): bigint {
  let v = 0n;
  for (let i = b.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[i]!);
  return v;
}

function toUint(v: ExprValue): ExprValue {
  if (typeof v === 'string') return textToUint(v);
  if (v instanceof Uint8Array) return v.length <= 8 ? bytesToUint(v) : UNDEFINED;
  return asUint(v);
}

function toBoolean(v: ExprValue): ExprValue {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'bigint') return v !== 0n;
  if (typeof v === 'string') {
    const t = v.toUpperCase();
    return t === 'TRUE' ? true : t === 'FALSE' ? false : UNDEFINED;
  }
  if (v instanceof Uint8Array) return v.some((b) => b !== 0);
  return UNDEFINED;
}

/** One `[...]` set of the collation protocol's pattern language. Returns the index after it. */
function matchSet(pattern: string, start: number, ch: string): { hit: boolean; next: number } {
  let i = start + 1;
  let hit = false;
  while (i < pattern.length && pattern[i] !== ']') {
    const from = pattern[i]!;
    if (pattern[i + 1] === '-' && i + 2 < pattern.length && pattern[i + 2] !== ']') {
      if (ch >= from && ch <= pattern[i + 2]!) hit = true;
      i += 3;
    } else {
      if (ch === from) hit = true;
      i++;
    }
  }
  return { hit, next: i + 1 };
}

/** Case-insensitive `*`, `?` and `[a-z]` matching without recursion. */
export function wildcardMatch(text: string, pattern: string): boolean {
  const t = text.toUpperCase();
  const p = pattern.toUpperCase();
  let ti = 0;
  let pi = 0;
  let starP = -1;
  let starT = 0;
  while (ti < t.length) {
    const pc = p[pi];
    if (pc === '*') {
      starP = pi++;
      starT = ti;
      continue;
    }
    if (pc !== undefined) {
      if (pc === '[') {
        const set = matchSet(p, pi, t[ti]!);
        if (set.hit) { ti++; pi = set.next; continue; }
      } else if (pc === '?' || pc === t[ti]) {
        ti++;
        pi++;
        continue;
      }
    }
    if (starP < 0) return false;
    pi = starP + 1;
    ti = ++starT;
  }
  while (p[pi] === '*') pi++;
  return pi >= p.length;
}

/**
 * Runs a postfix expression. Never throws. Operand order, type rules and the handling of undefined
 * operands follow the open EDK II browser (MdeModulePkg/Universal/SetupBrowserDxe/Expression.c),
 * read as the reference for the HII chapter of the UEFI specification: the right-hand operand is
 * popped first, and operands of different types give Undefined.
 * Two kinds of "no answer" are kept apart:
 * Undefined follows the specification (any operator with an undefined operand is undefined), and
 * unknown follows three-valued logic, so `false AND unknown` is still a certain false.
 */
export function evaluate(expr: Expr, ctx: ExprContext): ExprValue {
  if (expr.length === 0 || expr.length > MAX_STEPS) return UNKNOWN;
  const stack: ExprValue[] = [];
  for (const token of expr) {
    let out: ExprValue;
    switch (token.op) {
      case 'true': out = true; break;
      case 'false': out = false; break;
      case 'zero': out = 0n; break;
      case 'one': out = 1n; break;
      case 'ones': out = ONES; break;
      case 'undefined': out = UNDEFINED; break;
      // The value is the board's UEFI revision, which the token does not carry.
      case 'version': out = UNKNOWN; break;
      case 'dup': {
        if (stack.length < 1) return UNKNOWN;
        out = stack[stack.length - 1]!;
        break;
      }
      case 'this': out = ctx.self(); break;

      case 'uint': {
        try { out = BigInt.asUintN(64, BigInt(token.value)); } catch { return UNKNOWN; }
        break;
      }
      case 'eqIdVal': out = equalsAny(ctx.question(token.questionId), [token.value]); break;
      case 'eqIdValList': out = equalsAny(ctx.question(token.questionId), token.values); break;
      case 'eqIdId': {
        const a = ctx.question(token.questionId);
        const b = ctx.question(token.otherId);
        if (a === UNKNOWN || b === UNKNOWN) { out = UNKNOWN; break; }
        const c = compare(a, b);
        out = c === null ? UNDEFINED : c === 0;
        break;
      }
      case 'questionRef1': out = ctx.question(token.questionId); break;
      case 'questionRef2':
      case 'questionRef3': {
        if (stack.length < 1) return UNKNOWN;
        const id = stack.pop()!;
        // A device path selects a form set of a running driver, which a file cannot name.
        if (id === UNKNOWN || (token.op === 'questionRef3' && token.devicePathId)) { out = UNKNOWN; break; }
        const n = asUint(id);
        if (n === null || n > 0xffffn) { out = UNDEFINED; break; }
        out = ctx.question(Number(n), token.op === 'questionRef3' ? token.formSetGuid : undefined);
        break;
      }
      case 'stringRef1': out = ctx.string(token.stringId) ?? UNKNOWN; break;
      case 'stringRef2': {
        if (stack.length < 1) return UNKNOWN;
        const id = stack.pop()!;
        if (id === UNKNOWN) { out = UNKNOWN; break; }
        const n = asUint(id);
        out = n === null || n > 0xffffn ? UNDEFINED : ctx.string(Number(n)) ?? UNKNOWN;
        break;
      }
      // Rules are not part of the form model.
      case 'ruleRef': out = UNKNOWN; break;
      case 'security': {
        const s = ctx.security(token.permissionGuid);
        out = s === 'unknown' ? UNKNOWN : s;
        break;
      }
      case 'get': out = ctx.store(token.varStoreId, token.offset, token.valueType); break;
      case 'set': {
        // Looking at a page must not write settings, so the operand is only consumed.
        if (stack.length < 1) return UNKNOWN;
        stack.pop();
        out = UNKNOWN;
        break;
      }

      case 'not': case 'bitwiseNot': case 'toBoolean': case 'toUint': case 'toUpper': case 'toLower': case 'length': {
        if (stack.length < 1) return UNKNOWN;
        out = unary(token.op, stack.pop()!);
        break;
      }
      case 'and': case 'or': {
        if (stack.length < 2) return UNKNOWN;
        const b = stack.pop()!;
        const a = stack.pop()!;
        out = logic(token.op, a, b);
        break;
      }
      case 'equal': case 'notEqual': case 'greaterThan': case 'greaterEqual': case 'lessThan': case 'lessEqual':
      case 'add': case 'subtract': case 'multiply': case 'divide': case 'modulo': case 'shiftLeft': case 'shiftRight':
      case 'bitwiseAnd': case 'bitwiseOr': case 'match': case 'catenate': {
        if (stack.length < 2) return UNKNOWN;
        const b = stack.pop()!;
        const a = stack.pop()!;
        out = a === UNKNOWN || b === UNKNOWN ? UNKNOWN : a === UNDEFINED || b === UNDEFINED ? UNDEFINED : binary(token.op, a, b);
        break;
      }
      case 'conditional': {
        if (stack.length < 3) return UNKNOWN;
        // EDK II takes the last pushed value for true. Real images agree: GB-Z890-TACHYON-F2 grays
        // "First Point Frequency" with `(mask & 1) == 0, 0, 1, conditional`, so a clear bit must give 1.
        const ifTrue = stack.pop()!;
        const ifFalse = stack.pop()!;
        const cond = stack.pop()!;
        out = cond === UNKNOWN ? UNKNOWN : typeof cond !== 'boolean' ? UNDEFINED : cond ? ifTrue : ifFalse;
        break;
      }
      case 'mid': {
        if (stack.length < 3) return UNKNOWN;
        const length = stack.pop()!;
        const base = stack.pop()!;
        const source = stack.pop()!;
        out = mid(source, base, length);
        break;
      }
      // Its effect on the stack is not known, so nothing after it can be trusted.
      default: return UNKNOWN;
    }
    if (stack.length >= MAX_STACK) return UNKNOWN;
    stack.push(out);
  }
  return stack.length === 1 ? stack[0]! : UNKNOWN;
}

/** The *_VAL opcodes carry 16-bit constants; the question value is not cut to 16 bits. */
function equalsAny(value: ExprValue, constants: number[]): ExprValue {
  if (value === UNKNOWN) return UNKNOWN;
  const v = asUint(value);
  if (v === null) return UNDEFINED;
  if (v > 0xffff_ffffn) return false;
  const n = Number(v);
  for (const c of constants) if (c === n) return true;
  return false;
}

function unary(op: 'not' | 'bitwiseNot' | 'toBoolean' | 'toUint' | 'toUpper' | 'toLower' | 'length', v: ExprValue): ExprValue {
  if (v === UNKNOWN) return UNKNOWN;
  if (v === UNDEFINED) return UNDEFINED;
  switch (op) {
    case 'not': return typeof v === 'boolean' ? !v : UNDEFINED;
    case 'bitwiseNot': {
      const n = asUint(v);
      return n === null ? UNDEFINED : BigInt.asUintN(64, ~n);
    }
    case 'toBoolean': return toBoolean(v);
    case 'toUint': return toUint(v);
    case 'toUpper': return typeof v === 'string' ? v.toUpperCase() : UNDEFINED;
    case 'toLower': return typeof v === 'string' ? v.toLowerCase() : UNDEFINED;
    case 'length': return typeof v === 'string' || v instanceof Uint8Array ? BigInt(v.length) : UNDEFINED;
  }
}

function logic(op: 'and' | 'or', a: ExprValue, b: ExprValue): ExprValue {
  for (const v of [a, b]) if (v !== UNKNOWN && typeof v !== 'boolean') return UNDEFINED;
  const decides = op === 'or';
  if (a === decides || b === decides) return decides;
  return a === UNKNOWN || b === UNKNOWN ? UNKNOWN : !decides;
}

type BinaryOp =
  | 'equal' | 'notEqual' | 'greaterThan' | 'greaterEqual' | 'lessThan' | 'lessEqual'
  | 'add' | 'subtract' | 'multiply' | 'divide' | 'modulo' | 'shiftLeft' | 'shiftRight'
  | 'bitwiseAnd' | 'bitwiseOr' | 'match' | 'catenate';

function binary(op: BinaryOp, a: ExprValue, b: ExprValue): ExprValue {
  switch (op) {
    case 'match': {
      // The text is pushed last and the pattern first.
      if (typeof a !== 'string' || typeof b !== 'string') return UNDEFINED;
      return a.length > MAX_TEXT || b.length > MAX_TEXT ? UNKNOWN : wildcardMatch(b, a);
    }
    case 'catenate': {
      if (typeof a === 'string' && typeof b === 'string') return a.length + b.length > MAX_TEXT ? UNKNOWN : a + b;
      if (a instanceof Uint8Array && b instanceof Uint8Array) {
        if (a.length + b.length > MAX_TEXT) return UNKNOWN;
        const joined = new Uint8Array(a.length + b.length);
        joined.set(a);
        joined.set(b, a.length);
        return joined;
      }
      return UNDEFINED;
    }
    case 'equal': case 'notEqual': case 'greaterThan': case 'greaterEqual': case 'lessThan': case 'lessEqual': {
      const c = compare(a, b);
      if (c === null) return UNDEFINED;
      switch (op) {
        case 'equal': return c === 0;
        case 'notEqual': return c !== 0;
        case 'greaterThan': return c > 0;
        case 'greaterEqual': return c >= 0;
        case 'lessThan': return c < 0;
        case 'lessEqual': return c <= 0;
      }
    }
  }
  const x = asUint(a);
  const y = asUint(b);
  if (x === null || y === null) return UNDEFINED;
  switch (op) {
    case 'add': return BigInt.asUintN(64, x + y);
    case 'subtract': return BigInt.asUintN(64, x - y);
    case 'multiply': return BigInt.asUintN(64, x * y);
    case 'divide': return y === 0n ? UNDEFINED : x / y;
    case 'modulo': return y === 0n ? UNDEFINED : x % y;
    case 'shiftLeft': return y >= 64n ? 0n : BigInt.asUintN(64, x << y);
    case 'shiftRight': return y >= 64n ? 0n : x >> y;
    case 'bitwiseAnd': return x & y;
    case 'bitwiseOr': return x | y;
  }
}

function mid(source: ExprValue, base: ExprValue, length: ExprValue): ExprValue {
  if (source === UNKNOWN || base === UNKNOWN || length === UNKNOWN) return UNKNOWN;
  const from = asUint(base);
  const count = asUint(length);
  if (from === null || count === null) return UNDEFINED;
  const start = from > 0xffff_ffffn ? 0xffff_ffff : Number(from);
  const end = count > 0xffff_ffffn ? Infinity : start + Number(count);
  if (typeof source === 'string' || source instanceof Uint8Array) return source.slice(start, end);
  return UNDEFINED;
}

/** What a condition means for the item it controls: only a true result acts. */
export function evaluateCondition(expr: Expr, ctx: ExprContext): Tri {
  const v = evaluate(expr, ctx);
  if (v === UNKNOWN) return 'unknown';
  if (typeof v === 'boolean') return v;
  if (typeof v === 'bigint') return v !== 0n;
  return false;
}
