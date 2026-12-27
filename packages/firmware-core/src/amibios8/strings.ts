import type { FontRef, Origin } from '@aptio/contracts';
import { asciiAt, u16 } from '../containers/bytes.ts';

/** cp437, the character set of the text screen and of the 8x19 font. */
const HIGH = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
const LOW = '\0☺☻♥♦♣♠•◘○◙♂♀♪♫☼►◄↕‼¶§▬↨↑↓→←∟↔▲▼';
export const CP437: string = LOW + Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('') + '⌂' + HIGH;

/** Place inside a label where a reading appears: blank figures, so that it takes room but is no text. */
export const SLOT = '\u2007';

/** `$A` or `$E` and two characters set a colour; digits in the colour of the ground ("$A7712345") keep room for a reading. */
const COLOURED = /((?:\$[AE][^\0]{2})+)((?:12(?:3(?:4(?:5(?:6(?:7(?:8(?:9(?:ab)?)?)?)?)?)?)?)?)*)/g;

export function cleanLabel(text: string): string {
  return text.replace(COLOURED, (_m, _codes: string, slot: string | undefined) => SLOT.repeat(slot?.length ?? 0));
}

const MAX_STRINGS = 16_384;

/** `GNAL`, the language as two letters, then at 18h the offsets of all strings, counted from 18h. */
export function readLanguage(b: Uint8Array): { code: string; strings: string[] } | null {
  if (asciiAt(b, 0, 4) !== 'GNAL') return null;
  const code = asciiAt(b, 4, 2).split('').reverse().join('');
  const count = u16(b, 0x18) >> 1;
  if (code.length !== 2 || count < 1 || count > MAX_STRINGS || 0x18 + count * 2 > b.length) return null;
  const strings: string[] = [];
  let budget = b.length * 4;
  for (let i = 0; i < count; i++) {
    let s = '';
    for (let o = 0x18 + u16(b, 0x18 + i * 2); o < b.length && b[o] !== 0 && budget > 0; o++, budget--) {
      // E0h only says that the next byte is one plain cell ("40 E0 F8 C" = "40°C"); the display code skips it.
      if (b[o] === 0xe0 && b[o + 1]) o++;
      s += b[o] === 0x0d ? '\n' : b[o] === 0x0a ? '' : CP437[b[o]!]!;
    }
    strings.push(s);
  }
  return { code, strings };
}

const GLYPHS = 256;
const ROWS = 19;

/** `TNOF` and 256 glyphs of 8x19, rewritten as a UEFI simple font package, which the renderer reads. */
export function readFont(b: Uint8Array, origin: Origin): FontRef | null {
  if (asciiAt(b, 0, 4) !== 'TNOF' || b.length < 4 + GLYPHS * ROWS) return null;
  const out = new Uint8Array(4 + (GLYPHS - 1) * 22);
  const v = new DataView(out.buffer);
  v.setUint16(0, GLYPHS - 1, true);
  for (let i = 1; i < GLYPHS; i++) {
    const o = 4 + (i - 1) * 22;
    v.setUint16(o, CP437.charCodeAt(i), true);
    out.set(b.subarray(4 + i * ROWS, 4 + (i + 1) * ROWS), o + 3);
  }
  return { id: 'amibios8:text', kind: 'uefi-simple', pixelHeight: ROWS, bytes: out, origin };
}
