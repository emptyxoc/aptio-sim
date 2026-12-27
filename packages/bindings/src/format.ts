/**
 * Formatting mini-language of binding rules. Text with placeholders:
 *   {v}         the value
 *   {v:0.000}   fixed decimals, {v:0} whole number
 *   {v:X}       hexadecimal, {v:X8} padded to 8 digits, {v:x8} in small letters
 *   {v:4d}      whole number, filled with spaces to 4 characters
 *   {v*1000:0}  arithmetic before formatting, left to right: * / + -
 *   {{ and }}   braces
 */
export type Formatter = (value: string | number) => string;

const MAX_FORMAT = 200;
const PLACEHOLDER = /^v((?:[*/+-]\d{1,9}(?:\.\d{1,6})?){0,4})(?::(0(?:\.0{1,6})?|[Xx]\d?|\d{1,2}d))?$/;

export class RuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuleError';
  }
}

function plain(v: number): string {
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
}

function part(source: string): Formatter {
  const m = PLACEHOLDER.exec(source);
  if (!m) throw new RuleError(`Unknown placeholder {${source}}.`);
  const steps = [...(m[1] ?? '').matchAll(/([*/+-])([\d.]+)/g)].map((s) => [s[1]!, Number(s[2])] as const);
  if (steps.some(([op, n]) => op === '/' && n === 0)) throw new RuleError('Division by zero in a format.');
  const spec = m[2];
  return (value) => {
    let n = typeof value === 'number' ? value : Number(value);
    if (typeof value === 'string' && (steps.length === 0 && !spec)) return value;
    if (!Number.isFinite(n)) return String(value);
    for (const [op, x] of steps) n = op === '*' ? n * x : op === '/' ? n / x : op === '+' ? n + x : n - x;
    if (!spec) return plain(n);
    if (/^x/i.test(spec)) {
      const hex = Math.max(0, Math.round(n)).toString(16).padStart(Number(spec.slice(1) || 1), '0');
      return spec[0] === 'X' ? hex.toUpperCase() : hex;
    }
    if (spec.endsWith('d')) return n.toFixed(0).padStart(Number(spec.slice(0, -1)), ' ');
    const fixed = n.toFixed(spec.length > 1 ? spec.length - 2 : 0);
    return /^-0(?:\.0+)?$/.test(fixed) ? fixed.slice(1) : fixed;
  };
}

/** Throws RuleError when the format is wrong, so drawing never fails. */
export function compileFormat(format: string): Formatter {
  if (typeof format !== 'string' || format.length > MAX_FORMAT) throw new RuleError(`A format is at most ${MAX_FORMAT} characters long.`);
  const parts: (string | Formatter)[] = [];
  let text = '';
  for (let i = 0; i < format.length; i++) {
    const c = format[i]!;
    if ((c === '{' || c === '}') && format[i + 1] === c) { text += c; i++; continue; }
    if (c === '}') throw new RuleError('A format has a } without a {.');
    if (c !== '{') { text += c; continue; }
    const end = format.indexOf('}', i);
    if (end < 0) throw new RuleError('A format has a { without a }.');
    if (text) parts.push(text);
    text = '';
    parts.push(part(format.slice(i + 1, end)));
    i = end;
  }
  if (text) parts.push(text);
  return (value) => parts.map((p) => (typeof p === 'string' ? p : p(value))).join('');
}
