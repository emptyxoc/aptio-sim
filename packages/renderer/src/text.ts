/** Anything that knows how wide a text is. All fonts of the toolkit do. */
export interface Measure { width(text: string): number }

export interface WrapRule {
  /** Words (default) or any character. */
  mode?: 'word' | 'char';
  /** A word longer than the line: cut it (default) or let it run over the edge. */
  longWord?: 'break' | 'overflow';
  /** Further characters after which a line may end, e.g. '-/'. Spaces always count in word mode. */
  breakAfter?: string;
  /** Drop spaces at the start of a wrapped line (default true). Vendors that count cells keep them. */
  trimStart?: boolean;
  /** The space at which a line ends needs room on that line too, as in AMI's text setup. */
  spaceMustFit?: boolean;
  /** At most this many lines. The last one gets `ellipsis` when text was cut. */
  maxLines?: number;
  ellipsis?: string;
}

export interface WrappedLine {
  text: string;
  /** Position of the first character in the input, for copying and search marks. */
  start: number;
  /** True when a line break in the text ended the line, not the width. */
  hard: boolean;
}

/** Breaks text at `\n` and at `maxWidth`. The same input always gives the same lines. */
export function wrapText(text: string, font: Measure, maxWidth: number, rule: WrapRule = {}): WrappedLine[] {
  const out: WrappedLine[] = [];
  const limit = rule.maxLines ?? Infinity;
  const breaks = rule.breakAfter ?? '';
  const trim = rule.trimStart ?? true;
  let base = 0;
  const paragraphs = text.split('\n');
  for (let i = 0; i < paragraphs.length && out.length <= limit; i++) {
    const raw = paragraphs[i]!;
    const para = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    let start = 0;
    do {
      let end = fitChars(para, start, font, maxWidth);
      let next = end;
      if (end < para.length && rule.mode !== 'char') {
        let cut = -1;
        for (let k = rule.spaceMustFit ? end - 1 : end; k > start; k--) {
          if (para[k] === ' ' || (k < para.length && breaks.includes(para[k - 1]!) && k - 1 > start)) { cut = k; break; }
        }
        if (cut > start) {
          end = cut;
          next = cut;
        } else if (rule.longWord === 'overflow') {
          while (end < para.length && para[end] !== ' ') end++;
          next = end;
        }
      }
      if (trim && next < para.length) while (para[next] === ' ') next++;
      if (next <= start && next < para.length) next = start + charLength(para, start);
      const line = para.slice(start, Math.max(end, start));
      out.push({ text: next < para.length || end < para.length ? line.trimEnd() : line, start: base + start, hard: next >= para.length });
      start = next;
    } while (start < para.length && out.length <= limit);
    base += raw.length + 1;
  }
  if (out.length > limit) {
    out.length = limit;
    const last = out[limit - 1];
    if (last) last.text = rule.ellipsis === undefined ? last.text : cutText(last.text + rule.ellipsis, font, maxWidth, rule.ellipsis);
  }
  return out;
}

/** The text, or its longest beginning plus `ellipsis` that fits. */
export function cutText(text: string, font: Measure, maxWidth: number, ellipsis = '...'): string {
  if (font.width(text) <= maxWidth) return text;
  const room = maxWidth - font.width(ellipsis);
  if (room <= 0) return text.slice(0, fitChars(text, 0, font, maxWidth));
  return text.slice(0, fitChars(text, 0, font, room)).trimEnd() + ellipsis;
}

/** Index after the last character that still fits, starting at `start`. */
function fitChars(text: string, start: number, font: Measure, maxWidth: number): number {
  if (font.width(text.slice(start)) <= maxWidth) return text.length;
  let lo = start;
  let hi = text.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (font.width(text.slice(start, mid)) <= maxWidth) lo = mid;
    else hi = mid;
  }
  if (lo > start && isHighSurrogate(text.charCodeAt(lo - 1))) lo--;
  return Math.max(lo, Math.min(start + charLength(text, start), text.length));
}

function charLength(text: string, at: number): number {
  return isHighSurrogate(text.charCodeAt(at)) && at + 1 < text.length ? 2 : 1;
}

function isHighSurrogate(code: number): boolean { return code >= 0xd800 && code < 0xdc00; }
