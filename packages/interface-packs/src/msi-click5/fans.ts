import type { FormRef, HardwareState, PageRow, SetupSession } from '@aptio/contracts';
import { plainText } from '@aptio/renderer';

/**
 * MSI keeps the settings of its fan window in a form no menu leads to ("Hardware Monitor"): "CPU Fan1 Smart Fan Control",
 * "SYS Fan2 level 3 Temperature" and so on. Names, limits, choices and defaults of every fan come from there.
 */
interface Place { ref: FormRef; key: string }
interface Item { text: string; set: string; form: number; promptId: number; nth: number }
export interface FanPlaces {
  name: string;
  kind: 'cpu' | 'pump' | 'system';
  /** Position among the fans of its kind. */
  nth: number;
  smart: Place | null; type: Place | null; source: Place | null; up: Place | null; down: Place | null;
  /** Fixed speed while Smart Fan is off; in percent, and in steps of 10 mV. */
  fixed: Place | null; fixedVolts: Place | null;
  levels: { t: Place | null; duty: Place | null; volts: Place | null }[];
}
export interface Point { t: number; duty: number; volts: number | null }

const FAN = /^(CPU|PUMP|SYS|PUMP_SYS|EZCONN|EXS|OPT|CHIPSET|MOS|PCH)\s?(?:Fan)?\s?(\d*)\s+(.+)$/i;
const PARTS: [RegExp, keyof FanPlaces][] = [
  [/^smart fan control$/i, 'smart'], [/^(?:fan type select|current fan control mode)$/i, 'type'], [/^temperature source(?: select)?$/i, 'source'],
  [/^step up time$/i, 'up'], [/^step down time$/i, 'down'], [/^control \(10mV\)$/i, 'fixedVolts'], [/^control$/i, 'fixed'],
];
const NAMES: Record<string, string> = { CPU: 'CPU', PUMP: 'PUMP', SYS: 'System', PUMP_SYS: 'PUMP_SYS', EZCONN: 'EZ Conn', EXS: 'EXS', OPT: 'OPT', CHIPSET: 'Chipset', MOS: 'MOS', PCH: 'PCH' };

/** Finds settings in every form of the main setup, also in forms no menu leads to. */
export class HiddenSettings {
  readonly #session: SetupSession;
  #all: Item[] | null = null;
  readonly #known = new Map<string, Place | null>();

  constructor(session: SetupSession) { this.#session = session; }

  #items(): Item[] {
    if (this.#all) return this.#all;
    const { model } = this.#session;
    const root = model.rootMenu[0]?.formSetId;
    this.#all = [];
    for (const set of [...model.formSets].sort((a, b) => Number(b.id === root) - Number(a.id === root))) {
      const table = model.stringTables.find((t) => t.id === set.stringTableId)?.languages ?? {};
      const en = table[Object.keys(table).find((l) => /^en/i.test(l)) ?? ''] ?? {};
      for (const f of set.forms) {
        const count = new Map<number, number>();
        for (const i of f.items) {
          if (i.kind !== 'oneOf' && i.kind !== 'numeric' && i.kind !== 'checkbox') continue;
          const nth = count.get(i.promptId) ?? 0;
          count.set(i.promptId, nth + 1);
          this.#all.push({ text: (en[i.promptId] ?? '').trim(), set: set.id, form: f.formId, promptId: i.promptId, nth });
        }
      }
    }
    return this.#all;
  }

  names(): string[] { return this.#items().map((i) => i.text); }

  /** `own`: only in the manufacturer's main form set, not in those of the chip vendor. */
  find(name: RegExp, own = false): Place | null {
    const id = `${own}${name}`;
    const root = this.#session.model.rootMenu[0]?.formSetId;
    let place = this.#known.get(id);
    if (place === undefined) this.#known.set(id, place = this.#place(this.#items().filter((i) => name.test(i.text) && (!own || i.set === root))));
    return place;
  }

  /** Every place in the manufacturer's main form set where this setting stands. */
  all(name: RegExp): Place[] {
    const root = this.#session.model.rootMenu[0]?.formSetId;
    return this.#items().filter((i) => i.set === root && name.test(i.text)).flatMap((i) => this.#place([i]) ?? []);
  }

  #place(items: Item[]): Place | null {
    for (const i of items) {
      const ref = { formSetId: i.set, formId: i.form };
      const rows = this.#session.page(ref).rows.filter((r) => r.question?.promptId === i.promptId);
      // The same setting may stand there several times, under different conditions.
      const row = rows.find((r) => r.visible) ?? rows[i.nth] ?? rows[0];
      if (row) return { ref, key: row.key };
    }
    return null;
  }

  row(place: Place | null | undefined): PageRow | null {
    return place ? this.#session.page(place.ref).rows.find((r) => r.key === place.key) ?? null : null;
  }

  fans(): FanPlaces[] {
    const out = new Map<string, FanPlaces>();
    const counts = { cpu: 0, pump: 0, system: 0 };
    const seen = new Set<string>();
    for (const item of this.#items()) {
      const m = FAN.exec(item.text);
      if (!m || seen.has(item.text)) continue;
      const head = m[1]!.toUpperCase();
      const what = m[3]!;
      const level = /^level (\d) (?:(temperature)|fan speed( \(10mV\))?)$/i.exec(what);
      const ends = /^(min|max)\. (target temperature|fan speed)$/i.exec(what);
      const part = PARTS.find(([re]) => re.test(what))?.[1];
      if (!level && !ends && !part) continue;
      seen.add(item.text);
      const id = `${head}${m[2] || 1}`;
      let fan = out.get(id);
      if (!fan) {
        // "Control" alone is also said of other things; a fan starts with its Smart Fan switch.
        if (part !== 'smart') continue;
        const kind = head === 'CPU' ? 'cpu' : head === 'PUMP' ? 'pump' : 'system';
        out.set(id, fan = { name: `${NAMES[head]} ${m[2] || 1}`, kind, nth: counts[kind]++, smart: null, type: null, source: null, up: null, down: null, fixed: null, fixedVolts: null, levels: [] });
      }
      const place = this.#place([item]);
      if (part) (fan[part] as Place | null) = place;
      else {
        const n = level ? Number(level[1]) - 1 : /min/i.test(ends![1]!) ? 0 : 1;
        while (fan.levels.length <= n) fan.levels.push({ t: null, duty: null, volts: null });
        if (level?.[2] || /temperature/i.test(ends?.[2] ?? '')) fan.levels[n]!.t = place;
        else if (level?.[3]) fan.levels[n]!.volts = place;
        else fan.levels[n]!.duty = place;
      }
    }
    return [...out.values()];
  }
}

/** A number, also for lists like "55°C" and "12.5%%". */
export function numberOf(row: PageRow | null): number | null {
  if (!row) return null;
  const text = row.options?.length ? row.options.find((o) => o.value === row.value)?.text : String(row.value ?? '');
  const n = parseFloat(text ?? '');
  return Number.isFinite(n) ? n : null;
}

/** The value of a row nearest to `wanted`. */
export function nearest(row: PageRow, wanted: number): PageRow['value'] {
  if (row.options?.length) return [...row.options].sort((a, b) => Math.abs(parseFloat(a.text) - wanted) - Math.abs(parseFloat(b.text) - wanted))[0]!.value;
  const { min, max, step } = row.range ?? { min: 0, max: 100, step: 1 };
  const by = Math.max(1, step);
  return Math.min(max, Math.max(min, min + Math.round((wanted - min) / by) * by));
}

export const isOn = (row: PageRow | null): boolean => {
  if (!row) return false;
  if (row.kind === 'checkbox') return row.value === true || row.value === 1;
  return !/^\[?(?:disabled?|off|none|ahci.*|ide.*)\]?$/i.test(row.options?.find((o) => o.value === row.value)?.text.trim() ?? 'Disabled');
};

export const optionText = (row: PageRow | null): string => plainText(row?.options?.find((o) => o.value === row.value)?.text ?? row?.valueText ?? '').trim();

export function pointsOf(fan: FanPlaces, settings: HiddenSettings): Point[] {
  return fan.levels.flatMap((l) => {
    const t = numberOf(settings.row(l.t));
    const duty = numberOf(settings.row(l.duty));
    const volts = numberOf(settings.row(l.volts));
    return t === null || duty === null ? [] : [{ t, duty, volts: volts === null ? null : volts / 100 }];
  });
}

/** Stand-in reading: which simulated sensor a name of this board means. */
export function sensorOf(name: string, hw: HardwareState): number {
  const id = /^(pch|chipset)/i.test(name) ? 'chipset' : /^mos/i.test(name) ? 'vrm' : /^cpu/i.test(name) ? 'cpu' : 'board';
  return Math.round(hw.temperatures[id] ?? hw.temperatures['board'] ?? 30);
}

/** Stand-in reading: the simulated fan of the same kind, at the speed the settings ask for. */
export function speedOf(fan: FanPlaces, settings: HiddenSettings, hw: HardwareState): { rpm: number; duty: number; volts: number | null } {
  const own = hw.cooling.filter((c) => (fan.kind === 'system' ? c.kind === 'chassis' || c.kind === 'system' : c.kind === fan.kind))[fan.nth];
  const points = pointsOf(fan, settings);
  let duty = numberOf(settings.row(fan.fixed)) ?? 100;
  let volts = numberOf(settings.row(fan.fixedVolts));
  if (volts !== null) volts /= 100;
  if (isOn(settings.row(fan.smart)) && points.length > 0) {
    const t = sensorOf(optionText(settings.row(fan.source)) || 'CPU', hw);
    const next = points.findIndex((p) => p.t >= t);
    const a = points[Math.max(0, next - 1)]!;
    const b = points[next < 0 ? points.length - 1 : next]!;
    const k = next < 0 ? 1 : b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
    const part = Math.max(0, Math.min(1, k));
    duty = next < 0 ? b.duty : a.duty + (b.duty - a.duty) * part;
    if (a.volts !== null && b.volts !== null) volts = next < 0 ? b.volts : a.volts + (b.volts - a.volts) * part;
  }
  return { rpm: own?.connected ? Math.round(own.maxRpm * duty / 100) : 0, duty: Math.round(duty), volts };
}
