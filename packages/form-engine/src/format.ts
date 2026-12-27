import type { Question, QuestionValue } from '@aptio/contracts';
import { bitsOf, toRaw } from './stores.ts';

/** Shown for a password that is set. Its length says nothing about the real one. */
export const PASSWORD_MASK = '********';

const two = (n: number): string => String(n).padStart(2, '0');

/**
 * Right-hand column as plain text. The firmware does not store number, date or time formats: these
 * follow the open EDK II browser, and a pack can format `value` itself with `question.radix`.
 */
export function formatValue(q: Question, value: QuestionValue, optionText: (value: number | string | boolean) => string | null): string {
  if (value === null) return '';
  switch (q.kind) {
    case 'checkbox': return value === true ? 'X' : ' ';
    case 'oneOf': return Array.isArray(value) ? '' : optionText(value) ?? '';
    case 'numeric': {
      if (q.radix !== 'hex') return String(value);
      const raw = Array.isArray(value) ? null : toRaw(value);
      if (raw === null) return String(value);
      return `0x${raw.toString(16).toUpperCase().padStart(Math.ceil(Math.min(64, bitsOf(q)) / 4), '0')}`;
    }
    case 'orderedList':
      return Array.isArray(value) ? value.map((v) => optionText(v) ?? '').filter((t) => t !== '').join(', ') : '';
    case 'date':
      return Array.isArray(value) ? `${two(value[1] ?? 0)}/${two(value[2] ?? 0)}/${String(value[0] ?? 0).padStart(4, '0')}` : '';
    case 'time':
      return Array.isArray(value) ? value.slice(0, 3).map(two).join(':') : '';
    case 'string': return String(value);
    default: return '';
  }
}

/** Texts that firmware files hold where a driver writes the real value at run time. */
export function isPlaceholder(text: string): boolean {
  return /^(?:[\s.\-_?*]*|n\/?a|unknown|unavailable|not available|x+|to be filled by o\.?e\.?m\.?)$/i.test(text.trim());
}
