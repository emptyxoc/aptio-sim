import type { FormRef, HardwareState, MemoryProfile, Origin, PageRow, SetupSession } from '@aptio/contracts';
import { plainText } from '@aptio/renderer';

/** What the windows "Smart Fan" and "SPD Info" show. Both take their texts and settings from ordinary forms of the image. */

export const WINDOW: Record<'fan' | 'spd' | 'flash', Origin> = {
  fan: { tag: 'inferred', rule: 'gigabyte-smart-fan-window' },
  spd: { tag: 'inferred', rule: 'gigabyte-spd-window' },
  flash: { tag: 'simulated' },
};

/** Which window a row, button or key asks for, by its English text. */
export function windowOf(english: string): 'fan' | 'spd' | 'flash' | null {
  const text = english.trim();
  if (/^smart fan( \d)?( settings)?( \(F6\))?$/i.test(text)) return 'fan';
  if (/^spd info$/i.test(text)) return 'spd';
  return /^q-?flash$/i.test(text) ? 'flash' : null;
}

function englishOf(session: SetupSession, formSetId: string): (id: number) => string {
  const { model } = session;
  const table = model.stringTables.find((t) => t.id === model.formSets.find((s) => s.id === formSetId)?.stringTableId);
  const texts = table?.languages[Object.keys(table.languages).find((l) => /^en/i.test(l)) ?? ''] ?? {};
  return (id) => (texts[id] ?? '').trim();
}

const found = new WeakMap<SetupSession, Map<string, Found | null>>();
type Found = { text: string; origin: Origin };

/** A text of the main menus, found by its English wording, in the chosen language. */
export function findText(session: SetupSession, english: RegExp): Found | null {
  let known = found.get(session);
  if (!known) found.set(session, known = new Map());
  const key = `${session.language}\n${String(english)}`;
  let result = known.get(key);
  if (result === undefined) known.set(key, result = searchText(session, english));
  return result;
}

function searchText(session: SetupSession, english: RegExp): Found | null {
  const { model } = session;
  const own = model.formSets.find((s) => s.id === model.rootMenu[0]?.formSetId)?.stringTableId;
  for (const table of [...model.stringTables].sort((a, b) => Number(b.id === own) - Number(a.id === own))) {
    const name = Object.keys(table.languages).find((l) => /^en/i.test(l));
    for (const [id, text] of Object.entries((name ? table.languages[name] : undefined) ?? {})) {
      if (english.test(text)) return { text: plainText(table.languages[session.language]?.[Number(id)] || text), origin: table.origin };
    }
  }
  return null;
}

// ----- Smart Fan

export interface FanForms {
  fans: { name: string; form: FormRef }[];
  /** Page with the board's temperatures. */
  status: FormRef | null;
  warnings: { title: string; form: FormRef } | null;
}

/** A fan page has a "... Fan Speed Control" list and a "Fan Speed" reading; the page that leads to them names the fans. */
export function readFanForms(session: SetupSession): FanForms | null {
  for (const set of session.model.formSets) {
    const en = englishOf(session, set.id);
    const ids = new Set(set.forms.filter((f) => f.items.length < 40 && f.items.some((i) => i.kind === 'oneOf' && /speed control$/i.test(en(i.promptId))) && f.items.some((i) => i.kind === 'text' && /^fan speed$/i.test(en(i.promptId)))).map((f) => f.formId));
    if (ids.size === 0) continue;
    const parent = set.forms.find((f) => f.items.filter((i) => 'target' in i && i.target && ids.has(i.target.formId)).length === ids.size)
      ?? set.forms.find((f) => f.items.some((i) => 'target' in i && i.target && ids.has(i.target.formId)));
    if (!parent) continue;
    // The normal page hides these links, so they are read from the form itself.
    const own = session.model.stringTables.find((t) => t.id === set.stringTableId)?.languages[session.language] ?? {};
    const refs = parent.items.flatMap((i) => ('target' in i && i.target ? [{ prompt: own[i.promptId] || en(i.promptId), target: { formSetId: set.id, formId: i.target.formId } }] : []));
    const titled = (re: RegExp): (typeof refs)[number] | undefined => refs.find((r) => re.test(en(set.forms.find((f) => f.formId === r.target.formId)?.titleId ?? 0)));
    const status = titled(/^status$/i);
    const warnings = titled(/^temperature warning/i);
    const fans = refs.filter((r) => ids.has(r.target.formId)).map((r) => ({ name: plainText(r.prompt).trim(), form: r.target }));
    if (fans.length === 0) continue;
    return { fans, status: status?.target ?? null, warnings: warnings ? { title: plainText(warnings.prompt).trim(), form: warnings.target } : null };
  }
  return null;
}

/** The board's temperatures. The "Status" page of the 100 series lists voltages; there every fan page names its own sensor. */
export function readTemperatures(session: SetupSession, { fans, status }: FanForms): PageRow[] {
  const own = status ? session.page(status).rows.filter((r) => r.kind === 'text' && r.visible) : [];
  if (own.length > 0 && !own.some((r) => /\d\s*V$/.test(plainText(r.valueText).trim()))) return own.slice(0, 14);
  const seen = new Map<string, PageRow>();
  for (const fan of fans) {
    const row = readFanRows(session, fan.form).temperature;
    const name = row?.prompt.trim();
    if (row && name && !seen.has(name)) seen.set(name, row);
  }
  return [...seen.values()].slice(0, 14);
}

export interface FanRows {
  temperature: PageRow | null;
  speed: PageRow | null;
  fail: PageRow | null;
  /** A temperature warning that belongs to this fan alone (100 series). */
  warning: PageRow | null;
  /** The lists and numbers, first the speed control. */
  settings: PageRow[];
}

export function readFanRows(session: SetupSession, form: FormRef): FanRows {
  const rows = session.page(form).rows.filter((r) => r.visible);
  const readings = rows.filter((r) => r.kind === 'text');
  const asked = rows.filter((r) => r.question && !r.grayed);
  const fail = asked.find((r) => r.kind === 'checkbox') ?? null;
  const warning = asked.find((r) => r.kind === 'oneOf' && r.options?.some((o) => /\d\s*°C/.test(o.text))) ?? null;
  const settings = asked.filter((r) => r !== fail && r !== warning && (r.kind === 'oneOf' || r.kind === 'numeric'));
  return { temperature: readings[0] ?? null, speed: readings[1] ?? null, fail, warning, settings };
}

/** A sensor nothing is connected to still has its unit. */
export const degrees = (row: PageRow): string => {
  const text = plainText(row.valueText).trim();
  return /\d/.test(text) ? text : '-°C';
};

/** Choices of a row for a drop-down list. Small number ranges are lists in these windows. */
export function choicesOf(row: PageRow): { value: number | string | boolean | bigint; text: string }[] {
  if (row.entry?.options) return row.entry.options;
  if (row.options?.length) return row.options as { value: number; text: string }[];
  const { min, max, step } = row.range ?? { min: 0, max: -1, step: 1 };
  const by = Math.max(1, step);
  if (row.kind !== 'numeric' || (max - min) / by > 100) return [];
  return Array.from({ length: Math.max(0, Math.floor((max - min) / by) + 1) }, (_, i) => ({ value: min + i * by, text: String(min + i * by) }));
}

export const choiceText = (row: PageRow): string => {
  const own = plainText(row.valueText).trim();
  return own !== '' ? own : choicesOf(row).find((c) => c.value === row.value)?.text ?? (row.value === null ? '' : String(row.value));
};

export interface CurvePoint { t: number; duty: number }
export type FanMode = 'normal' | 'silent' | 'manual' | 'full';

/** Read off pictures of a Z490 AORUS MASTER (5 points) and an X870 AORUS ELITE (7 points). */
const NORMAL: Record<5 | 7, CurvePoint[]> = {
  5: [{ t: 20, duty: 27 }, { t: 30, duty: 41 }, { t: 40, duty: 55 }, { t: 50, duty: 68 }, { t: 65, duty: 100 }],
  7: [{ t: 20, duty: 24 }, { t: 30, duty: 43 }, { t: 40, duty: 62 }, { t: 45, duty: 71 }, { t: 50, duty: 81 }, { t: 55, duty: 90 }, { t: 60, duty: 100 }],
};
export const CURVE_ORIGIN: Origin = { tag: 'inferred', rule: 'gigabyte-fan-curve-from-pictures' };

/** Curves of the fans while the setup runs. Hand-made ones are kept per fan. */
export class FanCurves {
  readonly #own = new Map<string, CurvePoint[]>();
  readonly #count: 5 | 7;

  constructor(count: 5 | 7) { this.#count = count; }

  static mode(speed: PageRow | undefined): FanMode {
    const at = speed?.options?.findIndex((o) => o.value === speed.value) ?? 0;
    return (['normal', 'silent', 'manual', 'full'] as const)[at] ?? 'normal';
  }

  get(fan: string, mode: FanMode): CurvePoint[] {
    const normal = NORMAL[this.#count];
    if (mode === 'manual') return this.#own.get(fan) ?? normal;
    if (mode === 'full') return normal.map((p) => ({ t: p.t, duty: 100 }));
    return mode === 'silent' ? normal.map((p, i) => ({ t: p.t + 10, duty: i === normal.length - 1 ? 100 : Math.round(p.duty * 0.8) })) : normal;
  }

  /** Points stay in order in both directions. */
  move(fan: string, index: number, to: CurvePoint): void {
    const points = this.get(fan, 'manual').map((p) => ({ ...p }));
    if (!points[index]) return;
    const low = points[index - 1] ?? { t: 0, duty: 0 };
    const high = points[index + 1] ?? { t: 100, duty: 100 };
    points[index] = { t: Math.min(high.t, Math.max(low.t, Math.round(to.t))), duty: Math.min(high.duty, Math.max(low.duty, Math.round(to.duty))) };
    this.#own.set(fan, points);
  }

  copy(from: string, to: readonly string[]): void {
    const points = this.get(from, 'manual');
    for (const fan of to) this.#own.set(fan, points.map((p) => ({ ...p })));
  }
}

// ----- SPD Info

export interface SpdTable {
  head: string;
  slots: number;
  left: { label: string; value: string }[];
  /** First line: names of the columns. */
  right: { label: string; values: string[] }[];
  origin: Origin;
}

const chip = (name: string): string => ({ 'G.Skill': 'SK hynix', Corsair: 'Micron', Kingston: 'SK hynix', Crucial: 'Micron' })[name] ?? 'Samsung';

/** The form gives the labels, down to the headings of the profiles; the values are those of the simulated modules. */
export function readSpd(session: SetupSession, hardware: HardwareState, slot: number): SpdTable | null {
  for (const set of session.model.formSets) {
    const en = englishOf(session, set.id);
    const form = set.forms.find((f) => /^spd info$/i.test(en(f.titleId)) && f.items.some((i) => /^spd rev/i.test(en(i.promptId))));
    if (!form) continue;
    const rows = session.page({ formSetId: set.id, formId: form.formId }).rows;
    const items = form.items.filter((i) => en(i.promptId) !== '').map((i, n) => ({ english: en(i.promptId), label: plainText(rows.filter((r) => r.prompt.trim() !== '')[n]?.prompt ?? en(i.promptId)).trim() }));
    const first = items.findIndex((i) => /^prof/i.test(i.english));
    const { memory } = hardware;
    const module = memory.slots[slot];
    const jedec = memory.profiles.find((p) => p.kind === 'JEDEC') ?? null;
    const fast = memory.profiles.filter((p) => p.kind !== 'JEDEC');
    const columns: (MemoryProfile | null)[] = [jedec, fast[0] ?? null, fast[1] ?? null];
    const used = module?.populated === true;
    const five = memory.generation === 'DDR5';
    const gigabytes = (module?.capacityMB ?? 0) / 1024;
    const perRank = gigabytes / (module?.ranks ?? 1);
    const serial = [...`${module?.part}${module?.label}`].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(16).toUpperCase().padStart(8, '0');
    const about: [RegExp, string][] = [
      [/^spd rev/i, five ? '1.0' : memory.generation === 'DDR4' ? '1.1' : '1.3'],
      [/organization/i, `${perRank >= 1 ? `${perRank}G` : `${perRank * 1024}M`} x 64 (${module?.ranks ?? 1} rank)`],
      [/capacity/i, `${module?.capacityMB ?? 0} MB`],
      [/^module mfg id/i, module?.manufacturer ?? ''],
      [/mfg date/i, 'Week 12 / 2025'],
      [/serial/i, serial],
      [/part/i, module?.part ?? ''],
      [/chip technology/i, `${perRank >= 1 ? perRank : perRank * 1024} ${perRank >= 1 ? 'Gb' : 'Mb'}`],
      [/^dram mfg/i, chip(module?.manufacturer ?? '')],
      [/^pmic mfg/i, 'Richtek'],
      [/^(xmp|xmp\/expo|expo) rev/i, fast.length === 0 ? '-' : five ? '3.0' : memory.generation === 'DDR4' ? '2.0' : '1.3'],
    ];
    const cell = (label: string, p: MemoryProfile | null): string => {
      if (!p || !used) return '-';
      if (/^frequency/i.test(label)) return String(p.speedMTs);
      if (/^vpp/i.test(label)) return '1.80';
      if (/^(voltage|vdd)/i.test(label)) return p.voltage.toFixed(2);
      const t = p.timings;
      const times: Record<string, number> = { tcl: t.cl, trcd: t.rcd, trp: t.rp, tras: t.ras, trc: t.ras + t.rp };
      return String(times[label.toLowerCase()] ?? '-');
    };
    const split = first < 0 ? items.length : first;
    return {
      // A fixed text in the code of the Setup driver, the same in every language.
      head: 'DIMM(s)',
      slots: memory.slots.length,
      left: items.slice(1, split).map((i) => ({ label: i.label, value: used ? about.find(([re]) => re.test(i.english))?.[1] || '-' : '-' })),
      right: items.slice(split).map((i, n) => ({ label: i.label, values: n === 0 ? ['JEDEC', 'XMP1', 'XMP2'] : columns.map((p) => cell(i.english, p)) })),
      origin: form.origin,
    };
  }
  return null;
}
