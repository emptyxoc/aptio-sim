import type { AnalysisResult } from '@aptio/contracts';

export const REMOVED = '[removed]';

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Forms in which the same value may appear elsewhere, such as a MAC address without colons. */
function spellings(value: string): string[] {
  const trimmed = value.trim();
  const plain = trimmed.replace(/[^0-9a-z]/gi, '');
  const out = [trimmed];
  if (/^[0-9a-f]{12}$/i.test(plain)) {
    const pairs = plain.match(/../g)!;
    out.push(plain, pairs.join(':'), pairs.join('-'));
  } else if (plain.length >= 16) out.push(plain);
  // Very short values would remove unrelated text.
  return [...new Set(out)].filter((s) => s.length >= 5);
}

/** Returns a function that removes every known private value from a text. */
export function scrubber(privateData: AnalysisResult['privateData']): (text: string) => string {
  const all = privateData.flatMap((p) => spellings(p.value)).sort((a, b) => b.length - a.length);
  if (all.length === 0) return (text) => text;
  const pattern = new RegExp(all.map(escape).join('|'), 'gi');
  return (text) => text.replace(pattern, REMOVED);
}

/** JSON without private values, binary data or functions. */
export function safeJson(value: unknown, privateData: AnalysisResult['privateData'], indent?: number): string {
  const scrub = scrubber(privateData);
  return JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === 'string') return scrub(v);
    if (ArrayBuffer.isView(v)) return { bytes: v.byteLength };
    return v;
  }, indent);
}
