import type { FirmwareModel, NumberEntry, Origin, Question } from '@aptio/contracts';

/**
 * EVGA's setup does not use the upper limit of a number as a limit: FF00 to FF06 say how the number is written.
 * Read from the function that writes numbers in AMITSE (Z590 Dark 2.07 at 64568h, X299 Dark XOC_X004 at 5B8DCh):
 * FF00 plain, FF01 hundredths, FF02 fan speed, FF03 and FF04 thousandths, FF05 and FF06 with a sign in bit 15.
 * FF00 and FF03 write the lower limit as "Auto", FF06 writes 0 so.
 */
const CODE = { plain: 0xff00, hundredths: 0xff01, fan: 0xff02, thousandths: 0xff03, thousandthsNoAuto: 0xff04, signed: 0xff05, signedAuto: 0xff06 } as const;
const SIGN = 0x8000;

/** The limits a user is told in the help text; "Extreme" ones where both are given. In stored units. */
export function limitsFromHelp(help: string, divisor: number): { min: number; max: number } | null {
  const text = help.replace(/\s+/g, ' ');
  const n = String.raw`([+-]?\d+(?:\.\d+)?)`;
  const unit = String.raw`\s*(mV|V|MHz|ms|%)?`;
  const found = new RegExp(`Extreme : ${n}${unit} ~ ${n}${unit}`).exec(text)
    ?? new RegExp(`Normal : ${n}${unit} ~ ${n}${unit}`).exec(text)
    ?? new RegExp(`\\brange[a-z ]*${n}${unit} ?(?:~|-|to) ?${n}${unit}`, 'i').exec(text)
    ?? new RegExp(`, ${n}${unit} ?(?:~|-|to) ?${n}${unit}\\.?$`).exec(text.trim());
  if (!found) return null;
  // Whole millivolts are stored as they are.
  const scale = (found[4] ?? found[2]) === 'mV' ? 1 : divisor;
  const [a, b] = [Math.round(Number(found[1]) * scale), Math.round(Number(found[3]) * scale)];
  return a === b ? null : { min: Math.min(a, b), max: Math.max(a, b) };
}

export function codedEntry(code: number, lowest: number, step: number, limits: { min: number; max: number }, origin: Origin): NumberEntry {
  const divisor = code === CODE.hundredths ? 100 : code === CODE.thousandths || code === CODE.thousandthsNoAuto ? 1000 : 1;
  const signed = code === CODE.signed || code === CODE.signedAuto;
  const auto = code === CODE.plain || code === CODE.thousandths ? lowest : code === CODE.signedAuto ? 0 : null;
  const decode = (v: number): number => (signed && (v & SIGN) !== 0 ? -(v & (SIGN - 1)) : v);
  const encode = (v: number): number => (v < 0 ? SIGN | -v : v);
  const number = (v: number): string => (divisor === 1 ? String(v) : (v / divisor).toFixed(divisor === 100 ? 2 : 3));
  const named = (v: number): string | null => {
    if (v === auto) return 'Auto';
    if (code !== CODE.fan) return null;
    return v === 0 ? 'OFF' : v === 100 ? 'MAX' : v === 101 ? 'SMART' : null;
  };
  const { min, max } = limits;
  const clamp = (n: number): number => Math.max(min, Math.min(max, n));
  const s = Math.max(1, step);
  return {
    format(v) {
      const name = named(v);
      if (name !== null) return name;
      const n = decode(v);
      return signed ? `${n < 0 || (v & SIGN) !== 0 ? '-' : '+'}${Math.abs(n)}` : `${number(n)}${code === CODE.fan ? '%' : ''}`;
    },
    edit: (v) => named(v) ?? number(decode(v)),
    parse(text) {
      const t = text.trim();
      if (/^a/i.test(t)) return auto;
      if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(t)) return null;
      return encode(clamp(Math.round(Number(t) * divisor)));
    },
    next(v, direction) {
      const n = decode(v);
      if (v === auto && !signed) return direction > 0 ? Math.max(min, lowest + s) : max;
      const to = n + direction * s;
      if (to >= min && to <= max) return encode(to);
      if (auto !== null && to < min) return auto;
      return encode(clamp(to));
    },
    valid: (v) => v === auto || (Number.isInteger(v) && decode(v) >= Math.min(min, lowest) && decode(v) <= max),
    decimals: divisor > 1, signed, origin,
  };
}

export function createEvgaEntries(model: FirmwareModel): (key: string) => NumberEntry | null {
  const made = new Map<string, NumberEntry>();
  for (const set of model.formSets) {
    const table = model.stringTables.find((t) => t.id === set.stringTableId);
    const english = table?.languages[Object.keys(table.languages).find((l) => /^en/i.test(l)) ?? ''] ?? {};
    for (const form of set.forms) for (const i of form.items) {
      if (i.kind !== 'numeric' || !(i as Question).range) continue;
      const { min, max, step } = (i as Question).range!;
      if (max < CODE.plain || max > CODE.signedAuto) continue;
      const divisor = max === CODE.hundredths ? 100 : max === CODE.thousandths || max === CODE.thousandthsNoAuto ? 1000 : 1;
      const told = max === CODE.fan ? { min: 0, max: /101 is SMART|Smart fan/.test(english[i.helpId] ?? '') ? 101 : 100 } : limitsFromHelp(english[i.helpId] ?? '', divisor);
      const guess = divisor === 100 ? { min, max: 65000 } : divisor === 1000 ? { min, max: 3000 } : max >= CODE.signed ? { min: -127, max: 127 } : { min, max: Math.max(255, 2 * min) };
      made.set(i.key, codedEntry(max, min, step, told ?? guess, told ? i.origin : { tag: 'inferred', rule: 'evga-limits-not-in-help' }));
    }
  }
  return (key) => made.get(key) ?? null;
}
