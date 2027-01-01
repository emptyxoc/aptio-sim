import type { FormRef, HardwareState, HardwareStore, QuestionValue, SetupSession } from '@aptio/contracts';
import { cpuInfo, HardwareValidationError } from '@aptio/hardware-sim';
import { applyMachineBytes, createMachineBytes, variantOf } from './machine.ts';
import { compileMatch } from './match.ts';
import type { MatchFields } from './match.ts';
import { trustedPattern } from './pattern.ts';
import { cleanText, createRowIndex, englishTable } from './rows.ts';
import type { RowInfo } from './rows.ts';

const TIMINGS = ['cl', 'rcd', 'rp', 'ras'] as const;
type Timing = (typeof TIMINGS)[number];

/** What a setting changes in the virtual hardware. */
export type EffectName = 'cpuRatio' | 'bclk' | 'memoryProfile' | 'memoryMode' | 'memorySpeed' | `timing.${Timing}` | 'fanFullSpeed';

export interface EffectRule {
  id: string;
  match: MatchFields;
  effect: EffectName;
}

const OC_PAGE = '^(?:Extreme Tweaker|Ai Tweaker|Tweaker|OC Tweaker|Overclocking|M\\.I\\.T\\.|Advanced (?:Frequency|Memory|CPU) Settings|DRAM (?:Timing Control|Configuration)|Memory Subtimings|Advanced DRAM Configuration|DRAM Profile Configuration)$';
const oc = (prompt: string): MatchFields => ({ prompt, formTitle: OC_PAGE });

/**
 * All other settings can be changed and saved, but change nothing else. Not here because the unit of the
 * stored number is not proven: Gigabyte's memory multiplier and all voltages.
 */
export const EFFECT_RULES: readonly EffectRule[] = [
  { id: 'effect.profile', match: oc('^(?:XMP\\/EXPO Profile|Extreme Memory Profile ?\\(X\\.?M\\.?P\\.?\\)|A-XMP|EXPO|XMP|X\\.M\\.P\\.|Load XMP Setting|DRAM Profile Setting|D\\.O\\.C\\.P\\.|(?:XMP|EXPO|DOCP)(?: Profile)?)$'), effect: 'memoryProfile' },
  { id: 'effect.profile.mode', match: oc('^Ai Overclock Tuner$'), effect: 'memoryMode' },
  { id: 'effect.memory.speed', match: oc('^DRAM Frequency$'), effect: 'memorySpeed' },
  { id: 'effect.bclk', match: oc('^BCLK Frequency$'), effect: 'bclk' },
  { id: 'effect.ratio', match: oc('^(?:CPU Clock Ratio|CPU Ratio|(?:1|All|ALL)-Core Ratio Limit)$'), effect: 'cpuRatio' },
  { id: 'effect.cl', match: oc('^(?:DRAM CAS# Latency|CAS Latency|CAS Latency \\(tCL\\)|tCL)$'), effect: 'timing.cl' },
  { id: 'effect.rcd', match: oc('^(?:DRAM RAS# to CAS# Delay|tRCD|RAS# to CAS# Delay \\(tRCD\\))$'), effect: 'timing.rcd' },
  { id: 'effect.rp', match: oc('^(?:DRAM RAS# PRE Time|DRAM RAS# Precharge Time|tRP)$'), effect: 'timing.rp' },
  { id: 'effect.ras', match: oc('^(?:DRAM RAS# ACT Time|DRAM RAS# Active Time|tRAS)$'), effect: 'timing.ras' },
  { id: 'effect.fan', match: { prompt: '^(CPU|Chassis Fan \\d|SYS_FAN\\d)(?: Fan)? (?:Profile|Speed Control)$' }, effect: 'fanFullSpeed' },
];

/** First number of a text: 3600 from "DDR4-3600MHz", 100.5 from "100.5000". Null for "Auto" and the like. */
function numberOf(text: string): number | null {
  const m = /(?:^|[^\w.])(\d{1,5}(?:\.\d{1,4})?)(?![\d.])/.exec(text.replace(/\bDDR\d?-?/i, ' '));
  return m ? Number(m[1]) : null;
}

const within = (n: number | null, min: number, max: number): number | null => (n !== null && n >= min && n <= max ? n : null);

function change(d: HardwareState, effect: EffectName, text: string, start: HardwareState, groups: readonly string[], base: string | null): void {
  // The store drops the active profile as soon as a speed or timing is set by hand; Auto means the last one.
  const profile = d.memory.profiles.find((p) => p.id === (d.memory.activeProfile ?? base));
  const backToProfile = (): void => {
    const { speedMTs, timings } = d.memory;
    if (profile && speedMTs === profile.speedMTs && TIMINGS.every((k) => timings[k] === profile.timings[k])) d.memory.activeProfile = profile.id;
  };
  switch (effect) {
    case 'cpuRatio': {
      // Auto gives the processor's own ratio back. A stored number outside this range has another unit.
      const ratio = within(numberOf(text), 4, 120);
      if (ratio !== null) d.cpu.currentRatio = ratio;
      else if (/^(?:auto|0)?$/i.test(text)) d.cpu.currentRatio = cpuInfo(d.cpu.model)?.turboRatio ?? start.cpu.currentRatio;
      return;
    }
    case 'bclk': d.cpu.bclkMHz = within(numberOf(text), 40, 1000) ?? start.cpu.bclkMHz; return;
    case 'memoryMode':
    case 'memoryProfile': {
      const m = /^(?:(XMP|EXPO|DOCP)(?: Profile)?|Profile)\s*#?(III|II|I|\d)?\b/i.exec(text.replace(/^D\.O\.C\.P\./i, 'DOCP').replace(/^X\.M\.P\./i, 'XMP').replace(/^XMP %d\.%d Profile (\d).*$/, 'XMP $1'));
      const kinds = !m?.[1] ? ['XMP', 'DOCP', 'EXPO'] : m[1].toUpperCase() === 'EXPO' ? ['EXPO'] : ['XMP', 'DOCP'];
      // "XMP I" and "XMP II" on ASUS are two ways to load the same profile; the row below chooses the profile.
      const nth = m?.[2] && effect === 'memoryProfile' ? (/^\d$/.test(m[2]) ? Number(m[2]) : m[2].length) : 1;
      // A kit has at most a few profiles; a choice it does not have changes nothing.
      const wanted = m ? d.memory.profiles.filter((p) => kinds.includes(p.kind))[nth - 1] : d.memory.profiles.find((p) => p.kind === 'JEDEC');
      if (wanted && (m || /^(?:auto|disabled|manual)$/i.test(text))) d.memory.activeProfile = wanted.id;
      return;
    }
    case 'memorySpeed': {
      const speed = within(numberOf(text), 800, 12000);
      if (speed !== null) d.memory.speedMTs = speed;
      else if (profile) { d.memory.speedMTs = profile.speedMTs; backToProfile(); }
      return;
    }
    case 'fanFullSpeed': {
      const want = /cpu/i.test(groups[0] ?? '') ? 'cpu_fan' : `cha_fan${/\d/.exec(groups[0] ?? '')?.[0] ?? ''}`;
      const fan = d.cooling.find((f) => f.id === want);
      const before = start.cooling.find((f) => f.id === want);
      if (!fan || !before) return;
      // Only this choice has a known curve. The others go back to the curve the hardware started with.
      fan.curve = /^full speed$/i.test(text) ? [{ t: 0, duty: 100 }, { t: 100, duty: 100 }] : structuredClone(before.curve);
      return;
    }
    default: {
      const key = effect.slice(7) as Timing;
      const v = within(numberOf(text), 3, 250);
      if (v !== null) d.memory.timings[key] = v;
      else if (profile) { d.memory.timings[key] = profile.timings[key]; backToProfile(); }
    }
  }
}

export interface EffectOptions {
  rules?: readonly EffectRule[];
  /**
   * 'save' (default): as on a board, where a setting works after saving and the restart.
   * 'change': at once.
   */
  when?: 'save' | 'change';
}

interface Bound { rule: EffectRule; ref: FormRef; row: RowInfo; groups: string[]; options: Map<QuestionValue, string> | null;
  /** Value that has its effect already. Undefined: work it out again. */
  last: QuestionValue | undefined;
  /** This setting has changed the hardware before. */
  used: boolean;
}

/**
 * Connects a setup session with the virtual hardware, both ways:
 * - bytes that drivers set on a real board, and the setup variant, follow the hardware (processor type, memory
 *   profiles). A variant that somebody else chose stays;
 * - settings named in the rules change the hardware. Settings as they are at the start have no effect.
 * Returns a function that ends the connection.
 */
export function applySettingEffects(session: SetupSession, hardware: HardwareStore, options: EffectOptions = {}): () => void {
  const { model } = session;
  const onSave = (options.when ?? 'save') === 'save';
  const machine = createMachineBytes(model);
  const bound: Bound[] = [];
  let busy = false;
  let written = '';
  let variant: string | null = null;
  const writeMachine = (): void => {
    const outer = busy;
    busy = true;
    try {
      const wanted = variantOf(model.variants, hardware.get());
      if (wanted !== null && wanted !== session.variantId && session.variantId === variant) session.variantId = wanted;
      if (session.variantId === wanted) variant = wanted;
      const bytes = machine(hardware.get(), session.variantId);
      const now = JSON.stringify(bytes);
      if (now === written) return;
      written = now;
      const before = bound.map((b) => session.getValue(b.row.key));
      applyMachineBytes(session, bytes);
      // A default that followed the new bytes is not a change by the user.
      for (const [i, b] of bound.entries()) if (b.last === before[i]) b.last = session.getValue(b.row.key);
    } finally {
      busy = outer;
    }
  };
  writeMachine();

  const index = createRowIndex(model);
  const rules = (options.rules ?? EFFECT_RULES).map((rule) => ({ rule, test: compileMatch(rule.match, trustedPattern) }));
  let start = hardware.get();
  let base = start.memory.activeProfile;
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const rows = new Map(index.formSet(formSet.id).map((r) => [`${r.formId}|${r.key}`, r]));
    for (const form of formSet.forms) for (const item of form.items) {
      if (item.kind !== 'oneOf' && item.kind !== 'numeric' && item.kind !== 'string') continue;
      const row = rows.get(`${form.formId}|${item.key}`);
      if (!row) continue;
      for (const { rule, test } of rules) {
        const groups = test(row);
        if (!groups) continue;
        const texts = item.kind === 'oneOf' ? new Map((item.options ?? []).map((o): [QuestionValue, string] => [o.value as QuestionValue, cleanText(text[o.textId] ?? '')])) : null;
        bound.push({ rule, ref: { formSetId: formSet.id, formId: form.formId }, row, groups, options: texts, last: session.getValue(item.key), used: false });
        break;
      }
    }
  }

  const check = (): void => {
    if (busy) return;
    const moved = bound.filter((b) => session.getValue(b.row.key) !== b.last);
    if (moved.length === 0) return;
    const pending = onSave ? new Set(session.changes().map((c) => c.key)) : null;
    busy = true;
    try {
      const done = new Set<string>();
      // In the order of the rules: a profile first, then speed and timings, which refine it.
      for (const { rule } of rules) for (const b of moved) {
        if (b.rule !== rule || pending?.has(b.row.key)) continue;
        const value = session.getValue(b.row.key);
        // One setting on two pages works once. A hidden one of several alternatives does not work at all.
        if (done.has(b.row.key)) { b.last = value; continue; }
        const shown = session.page(b.ref).rows.some((r) => r.key === b.row.key && r.visible);
        b.last = value;
        if (!shown) continue;
        done.add(b.row.key);
        b.used = true;
        const shownText = b.options ? b.options.get(value) ?? '' : typeof value === 'number' && value === 0xffff ? '' : String(value ?? '').trim();
        base = hardware.get().memory.activeProfile ?? base;
        try {
          hardware.update((d) => change(d, rule.effect, shownText, start, b.groups, base));
        } catch (e) {
          // Hardware that cannot exist stays as it was. The setting keeps its value.
          if (!(e instanceof HardwareValidationError)) throw e;
        }
      }
    } finally {
      busy = false;
    }
  };

  const onHardware = (): void => {
    writeMachine();
    if (hardware.get().presetId === start.presetId) return;
    // Other parts in the same board: the saved settings work on them too.
    start = hardware.get();
    base = start.memory.activeProfile;
    for (const b of bound) if (b.used) b.last = undefined;
    check();
  };
  const stops = [session.subscribe(() => { if (!busy) writeMachine(); check(); }), hardware.subscribe(onHardware)];
  return () => { for (const stop of stops) stop(); };
}
