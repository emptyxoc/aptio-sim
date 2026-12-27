import { RuleError } from './format.ts';

/**
 * Matcher for expressions from user rules. A browser RegExp can take exponential time on some
 * expressions, and that would hang the page. This one visits every (instruction, position) pair at
 * most once, so its work is bounded by program length x text length. Same leftmost-first result and
 * captures as RegExp with the flag "i", for the supported subset: literals, . [] \d \w \s \b ^ $,
 * groups, |, * + ? {m,n} and their lazy forms. Not supported: lookaround and back references.
 */
export interface Matcher {
  /** Whole match first, then the groups; undefined for a group that took no part. */
  exec(text: string): (string | undefined)[] | null;
}

export const MAX_PATTERN = 200;
export const MAX_SUBJECT = 160;
const MAX_PROGRAM = 2000;
const MAX_GROUPS = 9;

type CharTest = (code: number) => boolean;
type Node =
  | { t: 'char'; test: CharTest }
  | { t: 'seq'; items: Node[] }
  | { t: 'alt'; items: Node[] }
  | { t: 'repeat'; item: Node; min: number; max: number; lazy: boolean }
  | { t: 'group'; item: Node; index: number }
  | { t: 'assert'; kind: '^' | '$' | 'b' | 'B' };

type Instruction =
  | { op: 'char'; test: CharTest }
  | { op: 'split'; first: number; second: number }
  | { op: 'jump'; to: number }
  | { op: 'save'; slot: number }
  | { op: 'assert'; kind: '^' | '$' | 'b' | 'B' }
  | { op: 'match' };

const isWord: CharTest = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isDigit: CharTest = (c) => c >= 48 && c <= 57;
const isSpace: CharTest = (c) => c === 32 || (c >= 9 && c <= 13) || c === 0xa0 || c === 0x2028 || c === 0x2029 || c === 0xfeff;
const not = (t: CharTest): CharTest => (c) => !t(c);
const fold = (c: number): number => {
  const upper = String.fromCharCode(c).toUpperCase();
  return upper.length === 1 ? upper.charCodeAt(0) : c;
};

class Parser {
  private at = 0;
  groups = 0;
  private readonly source: string;
  constructor(source: string) { this.source = source; }

  parse(): Node {
    const node = this.alternatives(0);
    if (this.at < this.source.length) throw new RuleError('An expression has a ) without a (.');
    return node;
  }

  private peek(): string | undefined { return this.source[this.at]; }

  private alternatives(depth: number): Node {
    if (depth > 10) throw new RuleError('An expression has too many nested groups.');
    const items = [this.sequence(depth)];
    while (this.peek() === '|') { this.at++; items.push(this.sequence(depth)); }
    return items.length === 1 ? items[0]! : { t: 'alt', items };
  }

  private sequence(depth: number): Node {
    const items: Node[] = [];
    for (let c = this.peek(); c !== undefined && c !== '|' && c !== ')'; c = this.peek()) items.push(this.quantified(depth));
    return { t: 'seq', items };
  }

  private quantified(depth: number): Node {
    let item = this.atom(depth);
    const c = this.peek();
    let min = 1;
    let max = 1;
    if (c === '*') { min = 0; max = Infinity; this.at++; }
    else if (c === '+') { max = Infinity; this.at++; }
    else if (c === '?') { min = 0; this.at++; }
    else if (c === '{') {
      const m = /^\{(\d{1,3})(,(\d{0,3}))?\}/.exec(this.source.slice(this.at, this.at + 12));
      if (!m) throw new RuleError('Write \\{ for a brace in an expression.');
      this.at += m[0].length;
      min = Number(m[1]);
      max = m[2] === undefined ? min : m[3] ? Number(m[3]) : Infinity;
      if (min > 100 || (max !== Infinity && (max > 100 || max < min))) throw new RuleError('A repeat count in an expression must be between 0 and 100.');
    } else return item;
    if (item.t === 'assert') throw new RuleError('Nothing to repeat in an expression.');
    const lazy = this.peek() === '?';
    if (lazy) this.at++;
    if (/[*+?{]/.test(this.peek() ?? '')) throw new RuleError('An expression has two repeats in a row.');
    item = { t: 'repeat', item, min, max, lazy };
    return item;
  }

  private atom(depth: number): Node {
    const c = this.source[this.at++]!;
    switch (c) {
      case '(': {
        let index = 0;
        if (this.peek() === '?') {
          if (this.source[this.at + 1] !== ':') throw new RuleError('An expression uses a group type that is not supported.');
          this.at += 2;
        } else {
          index = ++this.groups;
          if (index > MAX_GROUPS) throw new RuleError(`An expression has at most ${MAX_GROUPS} groups.`);
        }
        const item = this.alternatives(depth + 1);
        if (this.source[this.at++] !== ')') throw new RuleError('An expression has a ( without a ).');
        return index ? { t: 'group', item, index } : item;
      }
      case '[': return { t: 'char', test: this.charClass() };
      case '.': return { t: 'char', test: (x) => x !== 10 && x !== 13 && x !== 0x2028 && x !== 0x2029 };
      case '^': case '$': return { t: 'assert', kind: c };
      case '\\': {
        const e = this.source[this.at++];
        if (e === undefined) throw new RuleError('An expression ends with a \\.');
        if (e === 'b' || e === 'B') return { t: 'assert', kind: e };
        return { t: 'char', test: this.escape(e) };
      }
      case '*': case '+': case '?': case '{': throw new RuleError('Nothing to repeat in an expression.');
      default: return { t: 'char', test: this.literal(c) };
    }
  }

  private literal(c: string): CharTest {
    const want = fold(c.charCodeAt(0));
    return (x) => fold(x) === want;
  }

  private escape(e: string): CharTest {
    switch (e) {
      case 'd': return isDigit;
      case 'D': return not(isDigit);
      case 'w': return isWord;
      case 'W': return not(isWord);
      case 's': return isSpace;
      case 'S': return not(isSpace);
      case 't': return (x) => x === 9;
      default:
        if (/[A-Za-z0-9]/.test(e)) throw new RuleError(`An expression uses \\${e}, which is not supported.`);
        return this.literal(e);
    }
  }

  private charClass(): CharTest {
    const negate = this.peek() === '^';
    if (negate) this.at++;
    const tests: CharTest[] = [];
    for (;;) {
      const c = this.source[this.at++];
      if (c === undefined) throw new RuleError('An expression has a [ without a ].');
      if (c === ']') break;
      let lo = c;
      if (c === '\\') {
        const e = this.source[this.at++];
        if (e === undefined) throw new RuleError('An expression has a [ without a ].');
        if (/[dDwWsS]/.test(e)) { tests.push(this.escape(e)); continue; }
        this.escape(e);
        lo = e;
      }
      if (this.peek() === '-' && this.source[this.at + 1] !== ']' && this.source[this.at + 1] !== undefined) {
        this.at++;
        let hi = this.source[this.at++]!;
        if (hi === '\\') hi = this.source[this.at++] ?? '';
        const a = lo.charCodeAt(0);
        const b = hi.charCodeAt(0);
        if (!(b >= a)) throw new RuleError('An expression has a range that runs backwards.');
        tests.push((x) => {
          if (x >= a && x <= b) return true;
          const s = String.fromCharCode(x);
          const up = s.toUpperCase().charCodeAt(0);
          const low = s.toLowerCase().charCodeAt(0);
          return (up >= a && up <= b) || (low >= a && low <= b);
        });
      } else tests.push(this.literal(lo));
    }
    return (x) => tests.some((t) => t(x)) !== negate;
  }
}

function compile(node: Node, program: Instruction[]): void {
  const emit = (i: Instruction): number => {
    if (program.length >= MAX_PROGRAM) throw new RuleError('An expression is too large.');
    return program.push(i) - 1;
  };
  switch (node.t) {
    case 'char': emit({ op: 'char', test: node.test }); return;
    case 'assert': emit({ op: 'assert', kind: node.kind }); return;
    case 'seq': for (const i of node.items) compile(i, program); return;
    case 'group':
      emit({ op: 'save', slot: node.index * 2 });
      compile(node.item, program);
      emit({ op: 'save', slot: node.index * 2 + 1 });
      return;
    case 'alt': {
      const ends: number[] = [];
      node.items.forEach((item, i) => {
        if (i === node.items.length - 1) { compile(item, program); return; }
        const split = emit({ op: 'split', first: 0, second: 0 });
        compile(item, program);
        ends.push(emit({ op: 'jump', to: 0 }));
        program[split] = { op: 'split', first: split + 1, second: program.length };
      });
      for (const e of ends) program[e] = { op: 'jump', to: program.length };
      return;
    }
    case 'repeat': {
      for (let i = 0; i < node.min; i++) compile(node.item, program);
      const branch = (body: number, exit: number): Instruction =>
        node.lazy ? { op: 'split', first: exit, second: body } : { op: 'split', first: body, second: exit };
      if (node.max === Infinity) {
        const split = emit({ op: 'split', first: 0, second: 0 });
        compile(node.item, program);
        emit({ op: 'jump', to: split });
        program[split] = branch(split + 1, program.length);
        return;
      }
      const splits: number[] = [];
      for (let i = node.min; i < node.max; i++) {
        splits.push(emit({ op: 'split', first: 0, second: 0 }));
        compile(node.item, program);
      }
      for (const s of splits) program[s] = branch(s + 1, program.length);
    }
  }
}

export function compilePattern(source: string): Matcher {
  if (typeof source !== 'string' || source.length > MAX_PATTERN) throw new RuleError(`An expression is at most ${MAX_PATTERN} characters long.`);
  const parser = new Parser(source);
  const node = parser.parse();
  const program: Instruction[] = [];
  compile(node, program);
  program.push({ op: 'match' });
  const slots = (parser.groups + 1) * 2;

  return {
    exec(full) {
      const text = full.slice(0, MAX_SUBJECT);
      const width = text.length + 1;
      // Shared by all start positions: a pair that failed once fails again.
      const visited = new Uint8Array(program.length * width);
      for (let start = 0; start < width; start++) {
        // Entries with pc < 0 restore a capture slot when the search backs out of it.
        const stack: { pc: number; at: number }[] = [{ pc: 0, at: start }];
        const saved = new Array<number>(slots).fill(-1);
        while (stack.length > 0) {
          let { pc, at } = stack.pop()!;
          if (pc < 0) { saved[-pc - 1] = at; continue; }
          for (;;) {
            const mark = pc * width + at;
            if (visited[mark]) break;
            visited[mark] = 1;
            const i = program[pc]!;
            if (i.op === 'match') {
              saved[0] = start;
              saved[1] = at;
              const out: (string | undefined)[] = [];
              for (let g = 0; g < slots; g += 2) out.push(saved[g]! >= 0 && saved[g + 1]! >= 0 ? text.slice(saved[g], saved[g + 1]) : undefined);
              return out;
            }
            if (i.op === 'char') {
              if (at >= text.length || !i.test(text.charCodeAt(at))) break;
              pc++; at++;
            } else if (i.op === 'jump') pc = i.to;
            else if (i.op === 'split') { stack.push({ pc: i.second, at }); pc = i.first; }
            else if (i.op === 'save') { stack.push({ pc: -i.slot - 1, at: saved[i.slot]! }); saved[i.slot] = at; pc++; }
            else {
              const before = at > 0 && isWord(text.charCodeAt(at - 1));
              const after = at < text.length && isWord(text.charCodeAt(at));
              const holds = i.kind === '^' ? at === 0 : i.kind === '$' ? at === text.length : i.kind === 'b' ? before !== after : before === after;
              if (!holds) break;
              pc++;
            }
          }
        }
      }
      return null;
    },
  };
}

/** For the rules shipped with the app, which are tested against `compilePattern`. */
export function trustedPattern(source: string): Matcher {
  const re = new RegExp(source, 'i');
  return { exec: (text) => re.exec(text.slice(0, MAX_SUBJECT)) };
}
