/**
 * What the keys do to a number that is being typed in MSI's setup. Read from AMITSE of the PRO Z790-A (7ceb0, 7d330) and the B450
 * Tomahawk Max (6c9e0): the point of a voltage or clock is put in by the setup itself.
 * Each function returns the new text, or null for a key the field does not take. An empty text means that the old value is replaced.
 */
type Typing = (text: string, key: string) => string | null;

/** The number at the start of a text, without its point. Anything else ends it, such as the blank before a unit. */
export function asciiDigits(text: string): { value: number; count: number; decimals: number } {
  const head = /^[\d.]*/.exec(text)![0];
  const all = head.replaceAll('.', '').slice(0, 12);
  const point = head.indexOf('.');
  return { value: Number(all || '0'), count: all.length, decimals: point < 0 ? 0 : all.length - point };
}

const digit = (key: string): boolean => /^[0-9]$/.test(key);
const removeLast = (text: string): string => text.slice(0, -1);

/** "Auto" letter by letter, in the right case. Null when the letter does not fit. */
function autoLetter(text: string, key: string): string | null {
  const now = /^a/i.test(text) ? text : '';
  const wanted = 'Auto'[now.length];
  return wanted !== undefined && key.toLowerCase() === wanted.toLowerCase() ? now + wanted : /^[auto]$/i.test(key) ? text : null;
}

export function typePlain(length: number, auto: boolean): Typing {
  return (text, key) => {
    if (key === 'Backspace') return removeLast(text);
    if (key === 'Delete') return text.slice(1);
    if (digit(key)) { const now = /^a/i.test(text) ? '' : text; return now.length < length ? now + key : now; }
    return auto ? autoLetter(text, key) : null;
  };
}

/** AMD boards: as many digits as the record says, and "Auto" at the first letter. */
export function typeFlags(decimals: number, digits: number, auto: boolean): Typing {
  const whole = Math.max(digits - decimals, 1);
  const length = decimals === 0 ? digits : whole + 1 + decimals;
  return (text, key) => {
    if (key === 'Backspace' || key === 'Delete') return removeLast(text);
    if (/^[a-z]$/i.test(key)) return !auto || !/^[auto]$/i.test(key) ? null : /^a$/i.test(key) ? 'Auto' : text;
    const now = /^a/i.test(text) ? '' : text;
    if (key === '.') return decimals === 0 ? null : now === '' ? '0.' : now.includes('.') || now.length >= length ? now : `${now}.`;
    if (!digit(key)) return null;
    if (now.length >= length) return now;
    const next = now + key;
    return decimals > 0 && !next.includes('.') && next.length >= whole ? `${next}.` : next;
  };
}

/** Intel boards: the point always stands after the first digit. */
export function typeVolts(fine: boolean): Typing {
  return (text, key) => {
    if (key === 'Backspace' || key === 'Delete') return removeLast(text);
    const now = /^a/i.test(text) ? '' : text;
    if (key === '.') return now;
    if (!digit(key)) return autoLetter(text, key);
    const next = now + key;
    return `${next[0]}.${next.slice(2)}`.slice(0, fine ? 6 : 5);
  };
}

/** Clocks: the point comes after the third digit, or where it was typed after the second. `short`: after the first digit. */
export function typeClock(short: boolean, auto: boolean): Typing {
  return (text, key) => {
    if (key === 'Backspace' || key === 'Delete') return removeLast(text);
    const now = /^a/i.test(text) ? '' : text;
    if (key === '.' ? now.includes('.') : !digit(key)) return key === '.' ? now : auto ? autoLetter(text, key) : null;
    const next = now + key;
    if (short) return key === '.' ? now : `${next[0]}.${next.slice(2)}`.slice(0, 4);
    if (next[2] === '.') return next.slice(0, 5);
    return next.length >= 3 && /^[1-9]/.test(next) ? `${next.slice(0, 3)}.${next.slice(4)}`.slice(0, 6) : next.slice(0, 6);
  };
}
