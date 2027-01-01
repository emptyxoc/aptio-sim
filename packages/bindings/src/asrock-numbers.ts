import type { FirmwareModel, NumberEntry, NumberRules, Origin, Question } from '@aptio/contracts';

/** Page name of the lists interface-assets reads from older ASRock images (number-items.ts there). */
const NUMBER_ITEMS = 'asrock/number-items';

/**
 * ASRock's numbers. Newer images mark the name of a setting: `{a1#` = its default is written "Auto", `{fN#` = N decimals. Older ones
 * list the question ids in the setup browser. A typed letter gives the default, missing decimals count as 0 and more than N are
 * cut off (Z490 Taichi 889a0 to 89078 and 88c90, 970 Extreme3 29c10 and 2a380). Limits and steps are those of the form.
 */
export function createAsrockEntries(model: FirmwareModel, rules: NumberRules | null): (key: string) => NumberEntry | null {
  const auto = new Map<number, Origin>();
  const digits = new Map<number, { value: number; origin: Origin }>();
  for (const g of model.resources.geometry) {
    if (g.page !== NUMBER_ITEMS) continue;
    if (g.property === 'auto') auto.set(Number(g.widget), g.origin);
    else digits.set(Number(g.widget), { value: g.value, origin: g.origin });
  }
  const entries = new Map<string, NumberEntry>();
  for (const set of model.formSets) {
    const languages = model.stringTables.find((t) => t.id === set.stringTableId)?.languages ?? {};
    const texts = languages['en-US'] ?? languages['eng'] ?? Object.values(languages)[0] ?? {};
    for (const form of set.forms) {
      for (const q of form.items) {
        if (q.kind !== 'numeric' || entries.has(q.key)) continue;
        const prompt = texts[q.promptId] ?? '';
        const named = prompt.includes('\x1b{a1#');
        const decimals = Number(/\x1b\{f([1-6])#/.exec(prompt)?.[1] ?? digits.get(q.questionId)?.value ?? 0);
        const isAuto = named || auto.has(q.questionId);
        if (!isAuto && decimals === 0) continue;
        entries.set(q.key, entry(q, isAuto, decimals, rules, named || decimals > 0 && !digits.has(q.questionId) ? { ...q.origin, rule: 'asrock-number-marks' } : auto.get(q.questionId) ?? digits.get(q.questionId)?.origin ?? q.origin));
      }
    }
  }
  return (key) => entries.get(key) ?? null;
}

function entry(q: Question, auto: boolean, decimals: number, rules: NumberRules | null, origin: Origin): NumberEntry {
  const standard = q.defaults.standard;
  const normal = typeof standard === 'number' ? standard : 0;
  const { min, max, step } = q.range ?? { min: 0, max: 0, step: 0 };
  const scale = 10 ** decimals;
  const hex = q.radix === 'hex';
  const plain = (v: number): string => {
    if (decimals === 0) return hex ? v.toString(16).toUpperCase() : String(v);
    const size = Math.abs(v);
    return `${v < 0 ? '-' : ''}${Math.trunc(size / scale)}.${String(size % scale).padStart(decimals, '0')}`;
  };
  const format = (v: number): string => (auto && v === normal ? 'Auto' : plain(v));
  return {
    format, edit: format, decimals: decimals > 0, signed: q.radix === 'signed', ranged: true, origin,
    parse(text) {
      const t = text.trim();
      if (t === '') return min;
      if (auto && /^a/i.test(t)) return normal;
      if (hex) return /^[0-9a-f]+$/i.test(t) ? Number.parseInt(t, 16) : null;
      const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(t);
      if (!m) return auto && /[a-z]/i.test(t) ? normal : null;
      const size = Number(m[2] || 0) * scale + Number((m[3] ?? '').slice(0, decimals).padEnd(decimals, '0') || 0);
      return m[1] ? -size : size;
    },
    next(value, direction) {
      const end = direction > 0 ? max : min;
      if (value === end) return rules?.wraps ? (direction > 0 ? min : max) : value;
      const n = value + direction * step;
      return n < min || n > max ? value : n;
    },
    valid: (v) => Number.isInteger(v) && v >= min && v <= max,
  };
}
