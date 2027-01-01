import type { FirmwareModel, NumberEntry, Origin, Question } from '@aptio/contracts';

/**
 * The upper limit of a number on EVGA boards is a code, FF00 to FF06, that says how the number is written.
 * Read from the function that writes numbers in AMITSE (Z590 Dark 2.07 at 64568h, X299 Dark XOC_X004 at 5B8DCh):
 * FF00 plain, FF01 hundredths, FF02 fan speed, FF03 and FF04 thousandths, FF05 and FF06 with a sign in bit 15.
 * FF00 and FF03 write the lower limit as "Auto", FF06 writes 0 so.
 *
 * Keys (Z590 Dark 63F60h to 6439Eh, 63A64h): the code is also the only upper limit, so the ranges told in the help texts are advice and
 * nothing is checked against them. Zero, and text without digits, is the lowest value. A number outside goes to the nearest end.
 * + and - do nothing when the step would leave the range. Numbers with a sign step without limits, and keep the sign at 0.
 */
const CODE = { plain: 0xff00, hundredths: 0xff01, fan: 0xff02, thousandths: 0xff03, thousandthsNoAuto: 0xff04, signed: 0xff05, signedAuto: 0xff06 } as const;
const SIGN = 0x8000;

export function codedEntry(code: number, lowest: number, step: number, origin: Origin): NumberEntry {
  const divisor = code === CODE.hundredths ? 100 : code === CODE.thousandths || code === CODE.thousandthsNoAuto ? 1000 : 1;
  const signed = code === CODE.signed || code === CODE.signedAuto;
  const auto = code === CODE.plain || code === CODE.thousandths ? lowest : code === CODE.signedAuto ? 0 : null;
  const decode = (v: number): number => (signed && (v & SIGN) !== 0 ? -(v & (SIGN - 1)) : v);
  const number = (v: number): string => (divisor === 1 ? String(v) : (v / divisor).toFixed(divisor === 100 ? 2 : 3));
  const named = (v: number): string | null => {
    if (v === auto) return 'Auto';
    if (code !== CODE.fan) return null;
    return v === 0 ? 'OFF' : v === 100 ? 'MAX' : v === 101 ? 'SMART' : null;
  };
  const settle = (v: number): number => Math.max(lowest, Math.min(code, v === 0 ? lowest : v));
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
      if (code === CODE.fan && /^[OMS]/.test(t)) return settle(t[0] === 'O' ? 0 : t[0] === 'M' ? 100 : 101);
      const sign = signed && t.startsWith('-') ? SIGN : 0;
      const [, whole = '', part = ''] = /^(\d*)(?:\.(\d*))?/.exec(signed ? t.replace(/^[+-]/, '') : t) ?? [];
      const places = divisor === 1 ? 0 : divisor === 100 ? 2 : 3;
      const digits = `${whole}${part.slice(0, places).padEnd(places, '0')}`.slice(0, 12);
      return settle(sign + Math.min(Number(digits || 0), 0xff_ffff));
    },
    next(v, direction) {
      if (signed) {
        const size = v & (SIGN - 1);
        const away = (v & SIGN) !== 0 === direction < 0;
        if (away) return v + s;
        return size >= s ? v - s : (v & SIGN ? 0 : SIGN) | (s - size);
      }
      const to = v + direction * s;
      return to < lowest || to > code ? v : to;
    },
    valid: (v) => Number.isInteger(v) && v >= lowest && v <= code,
    decimals: divisor > 1, signed, origin,
  };
}

export function createEvgaEntries(model: FirmwareModel): (key: string) => NumberEntry | null {
  const made = new Map<string, NumberEntry>();
  for (const set of model.formSets) {
    for (const form of set.forms) for (const i of form.items) {
      if (i.kind !== 'numeric' || !(i as Question).range) continue;
      const { min, max, step } = (i as Question).range!;
      if (max < CODE.plain || max > CODE.signedAuto) continue;
      made.set(i.key, codedEntry(max, min, step, i.origin));
    }
  }
  return (key) => made.get(key) ?? null;
}
