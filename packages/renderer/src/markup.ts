/**
 * Codes inside firmware strings. They follow ESC (1Bh), which ASUS boards from Z170 on store as the
 * four characters `\x1b`. Without either, no code was found in 36 images, so none is assumed. Seen:
 * - `[1;37;m`, `[;;m`: colours in the style of a terminal (ASRock, ASUS).
 * - `{p200#`, `{a1#`: one letter and a number, for placing what follows (ASRock).
 * What a code does is up to the vendor's browser, so it is handed over as it is.
 */
const CODE = /(?:\u001b|\\x1b(?=[[{]))(\[[0-9;]{0,24}[A-Za-z]|\{[A-Za-z][^#\u001b\r\n]{0,24}#)?/;
/** Other control characters except line feed and carriage return, and the UEFI markers for glyph width. */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001a\u001c-\u001f\u007f-\u009f\ufff0-\ufff2]/g;
const ANY = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f-\u009f\ufff0-\ufff2]|\\x1b[[{]/;

export interface MarkupRun {
  /** Codes directly before this text, in order and without ESC: '[1;37;m', '{p200#'. */
  codes: string[];
  text: string;
}

/** Splits a string at its codes. The texts of all runs together are `plainText`. */
export function splitMarkup(text: string): MarkupRun[] {
  if (!ANY.test(text)) return text === '' ? [] : [{ codes: [], text }];
  const out: MarkupRun[] = [];
  let codes: string[] = [];
  let from = 0;
  const add = (part: string): void => {
    const clean = part.replaceAll('\t', ' ').replace(CONTROL, '');
    if (clean === '') return;
    out.push({ codes, text: clean });
    codes = [];
  };
  for (const m of text.matchAll(new RegExp(CODE, 'g'))) {
    add(text.slice(from, m.index));
    if (m[1]) codes.push(m[1]);
    from = m.index + m[0].length;
  }
  add(text.slice(from));
  if (codes.length > 0) out.push({ codes, text: '' });
  return out;
}

/** The text without codes and control characters. Line breaks stay. */
export function plainText(text: string): string {
  if (!ANY.test(text)) return text;
  return splitMarkup(text).map((r) => r.text).join('');
}
