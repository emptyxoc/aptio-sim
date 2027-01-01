import type { Expr, FirmwareModel, HardwareState, Question, SetupSession, Variant } from '@aptio/contracts';
import type { SimulatedBoard } from '@aptio/hardware-sim';
import { findAodBytes } from './aod-amd.ts';
import { findAsrockAm4Bytes, findAsrockBytes } from './asrock-amd.ts';
import { findGigabyteBytes } from './gigabyte-amd.ts';
import { findDetectedBytes, findPermissionBytes } from './asus-amd.ts';
import { findXmpBytes, profilesOf } from './asus-profiles.ts';
import { countValue, featureValue, findCountBytes, findFeatureBytes, findSlotBytes, slotValue } from './intel-features.ts';
import { findProfileCopies } from './profile-copies.ts';
import { findMsiBytes } from './msi-amd.ts';
import { asrockMemory } from './asrock-memory.ts';
import { asusLines } from './asus-lines.ts';
import { alternativeValue, amdFamily, findAlternatives, findFamilyBytes } from './alternatives.ts';
import { slotByName } from './computed.ts';
import { englishTable } from './rows.ts';

/**
 * Bytes that drivers write before the setup starts. Conditions in the forms read them, so without them
 * pages are missing or one setting appears twice. Always addressed by variable and offset: question ids
 * differ from board to board.
 */
export interface MachineByte { varStoreId: string; offset: number; value: number }

interface Named {
  store: string;
  offset: number;
  /** Null leaves the byte as the firmware has it. */
  value: (state: HardwareState, variantId: string | null) => number | null;
}

/** The processor type of AMI's AMD setup code. AM5: the menu of AMD CBS, by setup variant (the same on all AM5 images seen). */
const CBS: Record<string, number> = { 'cpu-rpl': 2, 'cpu-phx': 3, 'cpu-stxkrk': 4 };
/**
 * The same byte by processor, for images without such variants. AM4 is inferred from the rows, which agree on all 17
 * images: 0 has the pages of the old chipset inside Bristol Ridge, 1 and 8 have no graphics, 8 has the second SATA
 * controller and CCD Control, 9 has graphics and full PCIe lanes, 2 to 5 graphics and fewer lanes. The split of 2 to 4 is a guess.
 */
const AMD_TYPES: Record<string, number> = { '660F': 0, '800F': 1, '810F': 2, '820F': 3, '870F': 8, A20F: 8, '860F': 9, A50F: 9, A60F: 2, B40F: 2, A70F: 3 };
const amdType = (cpuid: string): number | null => (/^810F[89]/i.test(cpuid) ? 4 : AMD_TYPES[cpuid.slice(0, 4).toUpperCase()] ?? null);

const familyKey = (s: string): string => s.replace(/\([^)]*\)/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** The one setup variant that names the processor's family, or null. "Kaby Lake / Coffee Lake" names two. */
export function variantOf(variants: readonly Variant[], state: HardwareState): string | null {
  const family = familyKey(state.cpu.family);
  const hits = variants.filter((v) => family !== '' && (v.cpuFamilies ?? []).some((f) => f.split('/').map(familyKey).includes(family)));
  return hits.length === 1 ? hits[0]!.id : null;
}
const board = (s: HardwareState): SimulatedBoard => s.board;
const serial = (n: number) => (s: HardwareState): number | null => { const have = board(s).serialPorts; return have === undefined ? null : have >= n ? 1 : 0; };

const NAMED: readonly Named[] = [
  { store: 'AmiAmdSbSuppressIfSetupData', offset: 0, value: (s, variant) => CBS[variant ?? ''] ?? amdType(s.cpu.cpuid) },
  // Seen in the conditions of the MB10-DS1: serial port pages and USB hand-off rows.
  { store: 'PNP0501_0_VV', offset: 0, value: serial(1) },
  { store: 'PNP0501_1_VV', offset: 0, value: serial(2) },
  { store: 'SerialPortsEnabledVar', offset: 0, value: serial(1) },
  { store: 'SerialPortsEnabledVar', offset: 1, value: serial(2) },
  { store: 'UsbControllerNum', offset: 2, value: (s) => board(s).usb?.ehci ?? null },
  { store: 'UsbControllerNum', offset: 3, value: (s) => board(s).usb?.xhci ?? null },
];

type Place = { varStoreId: string; offset: number };
type Role = 'supported' | 'both' | 'no-xmp' | 'no-expo';
type Kind = 'XMP' | 'EXPO';
const PROFILE_PROMPT = /^(?:Extreme Memory Profile|A-XMP|XMP|EXPO|Load (?:XMP|EXPO) Setting)(?: ?\([^)]*\))?$/i;

/** `kinds`: what the settings behind this byte offer. MSI has one byte for A-XMP and one for EXPO. */
interface Switch { place: Place; role: Role; kinds: Set<Kind> }

const at = (p: Place): string => `${p.varStoreId}+${p.offset}`;

/** "a = x or b = y" as its terms, or null for every other condition. */
function terms(expr: Expr): { questionId: number; value: number }[] | null {
  const out: { questionId: number; value: number }[] = [];
  for (const op of expr) {
    if (op.op === 'eqIdVal') out.push({ questionId: op.questionId, value: op.value });
    else if (op.op !== 'or') return null;
  }
  return out.length > 0 ? out : null;
}

/**
 * Boards hold one memory profile setting several times, with "XMP 1", with "EXPO 1" and with both, and
 * show the one that fits the modules. Which bytes decide is read from the conditions themselves:
 *   both kinds: hidden while B = 0; one kind: hidden while X = 1 or B = 1; any: hidden while S = 0.
 */
function profileBytes(model: Pick<FirmwareModel, 'formSets' | 'stringTables'>): Switch[] {
  const roles = new Map<string, Switch>();
  const add = (place: Place, role: Role, kinds: Iterable<Kind>): void => {
    const have = roles.get(at(place));
    if (!have) roles.set(at(place), { place, role, kinds: new Set(kinds) });
    else if (have.role === role) for (const k of kinds) have.kinds.add(k);
  };
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const places = new Map<number, Place>();
    const same = new Map<string, { kinds: Set<Kind>; clauses: { questionId: number; value: number }[][] }[]>();
    for (const form of formSet.forms) for (const item of form.items) {
      if (item.kind === 'subtitle' || item.kind === 'text' || !item.storage) continue;
      // Only bytes without a visible setting are the drivers' own.
      if ((text[item.promptId] ?? '').trim() === '' && item.storage.width === 1) places.set(item.questionId, item.storage);
      if (item.kind !== 'oneOf') continue;
      const kinds = new Set((item.options ?? []).flatMap((o): Kind[] => {
        const m = /^(XMP|EXPO|DOCP)\b/i.exec((text[o.textId] ?? '').trim());
        return m ? [m[1]!.toUpperCase() === 'EXPO' ? 'EXPO' : 'XMP'] : [];
      }));
      // "Profile 1" under "Extreme Memory Profile(XMP)" (MSI).
      if (kinds.size === 0) { const p = PROFILE_PROMPT.exec((text[item.promptId] ?? '').trim()); if (p) kinds.add(/EXPO/i.test(p[0]) ? 'EXPO' : 'XMP'); }
      if (kinds.size === 0) continue;
      const key = at(item.storage);
      const entry = { kinds, clauses: (item as Question).visibility.suppressIf.flatMap((e) => { const t = terms(e); return t ? [t] : []; }) };
      const list = same.get(key);
      if (list) list.push(entry); else same.set(key, [entry]);
    }
    for (const alternatives of same.values()) {
      const all = alternatives.flatMap((a) => a.clauses.flat());
      const isSwitch = (q: number): boolean => all.some((t) => t.questionId === q && t.value === 1);
      const both = new Set(alternatives.filter((a) => a.kinds.size === 2).flatMap((a) => a.clauses.filter((c) => c.length === 1 && c[0]!.value === 0 && isSwitch(c[0]!.questionId)).map((c) => c[0]!.questionId)));
      for (const a of alternatives) for (const clause of a.clauses) for (const t of clause) {
        const place = places.get(t.questionId);
        if (!place) continue;
        if (both.has(t.questionId)) add(place, 'both', a.kinds);
        else if (clause.length === 1 && t.value === 0 && !isSwitch(t.questionId)) add(place, 'supported', a.kinds);
        else if (clause.length > 1 && t.value === 1 && a.kinds.size === 1 && clause.some((x) => both.has(x.questionId))) add(place, a.kinds.has('XMP') ? 'no-xmp' : 'no-expo', a.kinds);
      }
    }
  }
  return [...roles.values()];
}

/** Gigabyte's drivers describe the processor in these two variables: one byte for each ability, or a count. */
const ABILITIES = /^(?:Proc|Hsw)MitAttrib$/;
/** Rows of a paid or listed service, and rows that need more than the processor. Nothing says when a board shows them. */
const NOT_AN_ABILITY = /biscuits|recommend me/i;

interface Ability { place: Place; prompts: string[]; count: 'cores' | 'efficiency-groups' | 'c-state' | null }

/**
 * An ability is a byte of those variables that hides or locks rows while it is 0 and none while it is 1. A count is
 * compared with the number in the row's name: "Turbo Ratio (4-Core Active)" is hidden while the count is below 4.
 * On a Z97X-SOC (pictures of a review) every such row of the frequency page is there with a 4790K.
 */
function abilities(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores' | 'driverFlags'>): Ability[] {
  const stores = new Set(model.varStores.filter((v) => ABILITIES.test(v.name ?? '')).map((v) => v.id));
  if (stores.size === 0) return [];
  const found = new Map<string, Ability & { other: boolean }>();
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const places = new Map<number, Place>();
    for (const form of formSet.forms) for (const item of form.items) {
      if (item.kind !== 'subtitle' && item.kind !== 'text' && item.storage?.width === 1 && stores.has(item.storage.varStoreId)) places.set(item.questionId, item.storage);
    }
    for (const form of formSet.forms) for (const item of form.items) {
      const prompt = (text[item.promptId] ?? '').trim();
      for (const expr of [...item.visibility.suppressIf, ...item.visibility.grayOutIf]) expr.forEach((op, i) => {
        if (op.op !== 'eqIdVal' && op.op !== 'eqIdValList' && op.op !== 'questionRef1') return;
        const place = places.get(op.questionId);
        if (!place) return;
        const byte = found.get(at(place)) ?? { place, prompts: [], count: null, other: false };
        found.set(at(place), byte);
        if (op.op === 'eqIdVal' && op.value === 0 && expr[i + 1]?.op !== 'not') { byte.prompts.push(prompt); return; }
        if (op.op !== 'questionRef1') { byte.other = true; return; }
        // Comparisons that only lock a row leave the ability as it is.
        if (!item.visibility.suppressIf.includes(expr)) return;
        const limit = expr[i + 1];
        const name = /^(?:Turbo (?:Ratio \(|E-Core R\w+ )|C)(\d+)/.exec(prompt);
        if (name && limit?.op === 'uint' && Number(limit.value) === Number(name[1]) && expr[i + 2]?.op === 'lessThan') {
          byte.count = prompt.startsWith('C') ? 'c-state' : /E-Core/.test(prompt) ? 'efficiency-groups' : 'cores';
        } else byte.other = true;
      });
    }
  }
  return [...found.values()].filter((b) => b.count !== null || (!b.other && b.prompts.length > 0 && !b.prompts.some((p) => NOT_AN_ABILITY.test(p))));
}

function abilityValue(a: Ability, { cpu }: HardwareState): number | null {
  const efficient = cpu.efficiencyCores ?? 0;
  if (a.count === 'cores') return Math.min(255, cpu.cores - efficient);
  // Eight ratio groups, as on the processors with these cores.
  if (a.count === 'efficiency-groups') return efficient > 0 ? 8 : 0;
  if (a.count === 'c-state') return 10;
  if (a.prompts.some((p) => /^hyper-threading technology$/i.test(p))) return cpu.threads > cpu.cores ? 1 : 0;
  if (a.prompts.some((p) => /^efficiency cpu/i.test(p))) return efficient > 0 ? 1 : 0;
  // AM4 processors without graphics; all later desktop ones have some.
  if (a.prompts.every((p) => /^GFX /i.test(p)) && /^(?:800F|870F|A20F)/i.test(cpu.cpuid)) return 0;
  // Ratios, base clock and voltages are locked on the other Intel processors.
  return cpu.manufacturer === 'AMD' || /\d(?:K[FS]?|XE?)\b/.test(cpu.model) ? 1 : null;
}

/** ASRock: the text row "XMP 2.0 Profile 1: DDR4-3200 ..." is hidden while a byte of the drivers is 0, one byte for each profile. */
function profileRows(model: Pick<FirmwareModel, 'formSets' | 'stringTables'>): { place: Place; kind: Kind; nth: number }[] {
  const out = new Map<string, { place: Place; kind: Kind; nth: number }>();
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const items = formSet.forms.flatMap((f) => f.items);
    for (const item of items) {
      const m = item.kind === 'subtitle' || item.kind === 'text' ? /^(XMP|EXPO)\b.*\bProfile (\d):/i.exec((text[item.promptId] ?? '').trim()) : null;
      if (!m) continue;
      for (const e of item.visibility.suppressIf) {
        const op = e.length === 1 ? e[0] : undefined;
        if (op?.op !== 'eqIdVal' || op.value !== 0) continue;
        const by = items.find((q) => q.kind !== 'subtitle' && q.kind !== 'text' && q.questionId === op.questionId);
        if (by && by.kind !== 'subtitle' && by.kind !== 'text' && by.storage?.width === 1 && (text[by.promptId] ?? '').trim() === '') out.set(at(by.storage), { place: by.storage, kind: m[1]!.toUpperCase() as Kind, nth: Number(m[2]) });
      }
    }
  }
  return [...out.values()];
}

/**
 * ASUS: a driver notes for each monitoring chip and fan header whether it is there (1), not there (0) or switched off (2), and the
 * readings of the Monitor pages are hidden while it is 0. Left at 0: coolers sold apart (ROG RYUJIN) and the raw inputs of the chip
 * ("SIO VIN6 Voltage"), which stand beside the named voltages.
 */
const MONITOR_STORES = /^(?:AsusHwmDeviceStatus|SetupHWMFeatures)$/;
function monitorBytes(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores'>): Place[] {
  const stores = new Set(model.varStores.filter((v) => MONITOR_STORES.test(v.name ?? '')).map((v) => v.id));
  if (stores.size === 0) return [];
  const found = new Map<string, { place: Place; prompts: string[] }>();
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const places = new Map<number, Place>();
    const items = formSet.forms.flatMap((f) => f.items);
    for (const item of items) if (item.kind !== 'subtitle' && item.kind !== 'text' && item.storage && stores.has(item.storage.varStoreId)) places.set(item.questionId, item.storage);
    for (const item of items) for (const e of item.visibility.suppressIf) {
      const op = e.length === 1 ? e[0] : undefined;
      const place = op?.op === 'eqIdVal' && op.value === 0 ? places.get(op.questionId) : undefined;
      if (!place) continue;
      const byte = found.get(at(place)) ?? { place, prompts: [] };
      found.set(at(place), byte);
      byte.prompts.push((text[item.promptId] ?? '').trim());
    }
  }
  return [...found.values()].filter((b) => !b.prompts.some((p) => /^(?:ROG|SIO|EC) /.test(p))).map((b) => b.place);
}

/** MSI: the page of a memory socket ("DIMM1 Memory SPD", "DIMMA1 Memory SPD") is hidden while a byte of the drivers is 0. */
function socketBytes(model: Pick<FirmwareModel, 'formSets' | 'stringTables'>): { place: Place; name: string }[] {
  const out = new Map<string, { place: Place; name: string }>();
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const items = formSet.forms.flatMap((f) => f.items);
    for (const item of items) {
      const name = item.kind === 'ref' ? /^(DIMM(?:[A-D][12]|\d)) Memory SPD$/.exec((text[item.promptId] ?? '').trim())?.[1] : undefined;
      if (!name) continue;
      for (const e of item.visibility.suppressIf) {
        const op = e.length === 1 ? e[0] : undefined;
        if (op?.op !== 'eqIdVal' || op.value !== 0) continue;
        const by = items.find((q) => q.kind !== 'subtitle' && q.kind !== 'text' && q.questionId === op.questionId);
        if (by && by.kind !== 'subtitle' && by.kind !== 'text' && by.storage?.width === 1) out.set(at(by.storage), { place: by.storage, name });
      }
    }
  }
  return [...out.values()];
}

const uintAt = (expr: Expr, i: number): number | null => { const op = expr[i]; return op?.op === 'uint' ? Number(op.value) : null; };

/**
 * Gigabyte before DDR5 has three XMP settings for the same byte: both profiles while it is 3 or more, only the
 * first at 2, only the second at 3.
 */
function profileCounts(model: Pick<FirmwareModel, 'formSets' | 'stringTables'>): Place[] {
  const out = new Map<string, Place>();
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const items = formSet.forms.flatMap((f) => f.items);
    for (const item of items) {
      if (item.kind !== 'oneOf' || !/^Extreme Memory Profile ?\(/i.test((text[item.promptId] ?? '').trim())) continue;
      for (const e of item.visibility.suppressIf) {
        const first = e[0];
        if (e.length !== 3 || first?.op !== 'questionRef1' || uintAt(e, 1) !== 3 || e[2]?.op !== 'lessThan') continue;
        const by = items.find((q) => q.kind !== 'subtitle' && q.kind !== 'text' && q.questionId === first.questionId);
        if (by && by.kind !== 'subtitle' && by.kind !== 'text' && by.storage?.width === 1 && (text[by.promptId] ?? '').trim() === '') out.set(at(by.storage), by.storage);
      }
    }
  }
  return [...out.values()];
}

/** All bytes for this firmware and hardware. */
export function createMachineBytes(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores' | 'driverFlags' | 'interface'>): (state: HardwareState, variantId?: string | null) => MachineByte[] {
  const named = NAMED.flatMap((n) => model.varStores.filter((v) => v.name === n.store).map((v) => ({ varStoreId: v.id, offset: n.offset, value: n.value })));
  const profile = profileBytes(model);
  const able = abilities(model);
  const counts = profileCounts(model);
  const rows = profileRows(model);
  const sockets = socketBytes(model);
  const monitors = monitorBytes(model);
  const xmpBytes = findXmpBytes(model);
  const features = findFeatureBytes(model);
  const coreCounts = findCountBytes(model);
  const slotBytes = findSlotBytes(model);
  const copies = findProfileCopies(model);
  const alternatives = findAlternatives(model);
  const module = asusLines(model).module;
  const modules = asrockMemory(model).present;
  const families = findFamilyBytes(model);
  const detected = [...findDetectedBytes(model), ...findPermissionBytes(model), ...findMsiBytes(model), ...findAodBytes(model), ...findGigabyteBytes(model), ...findAsrockBytes(model), ...findAsrockAm4Bytes(model)];
  return (state, variantId = null) => {
    const out: MachineByte[] = [];
    // First, so that the bytes below, which are better known, win.
    for (const a of alternatives) out.push({ varStoreId: a.varStoreId, offset: a.offset, value: alternativeValue(a, state) });
    for (const p of monitors) out.push({ varStoreId: p.varStoreId, offset: p.offset, value: 1 });
    for (const f of features) { const value = featureValue(f, state); if (value !== null) out.push({ varStoreId: f.varStoreId, offset: f.offset, value }); }
    for (const c of coreCounts) { const value = countValue(c, state); if (value !== null) out.push({ varStoreId: c.varStoreId, offset: c.offset, value }); }
    for (const b of slotBytes) out.push({ varStoreId: b.varStoreId, offset: b.offset, value: slotValue(b, state) });
    for (const p of xmpBytes) out.push({ varStoreId: p.varStoreId, offset: p.offset, value: (1 << Math.min(profilesOf(state, 'XMP').length, 3)) - 1 });
    const family = amdFamily(state);
    if (family !== null) for (const p of families) out.push({ ...p, value: family });
    if (state.cpu.manufacturer === 'AMD') for (const d of detected) { const value = d.value(state); if (value !== null) out.push({ varStoreId: d.varStoreId, offset: d.offset, value }); }
    for (const n of named) { const value = n.value(state, variantId); if (value !== null) out.push({ varStoreId: n.varStoreId, offset: n.offset, value }); }
    for (const a of able) { const value = abilityValue(a, state); if (value !== null) out.push({ varStoreId: a.place.varStoreId, offset: a.place.offset, value }); }
    if (state.memory.slots.some((s) => s.populated)) for (const p of module) out.push({ varStoreId: p.varStoreId, offset: p.offset, value: p.value(state) });
    if (state.memory.slots.length > 0) {
      for (const s of sockets) out.push({ varStoreId: s.place.varStoreId, offset: s.place.offset, value: slotByName(state, s.name)?.populated ? 1 : 0 });
      const xmp = state.memory.profiles.filter((p) => p.kind === 'XMP' || p.kind === 'DOCP').length;
      const expo = state.memory.profiles.filter((p) => p.kind === 'EXPO').length;
      for (const p of counts) out.push({ varStoreId: p.varStoreId, offset: p.offset, value: xmp === 0 ? 0 : xmp === 1 ? 2 : 4 });
      for (const r of rows) out.push({ varStoreId: r.place.varStoreId, offset: r.place.offset, value: r.nth <= (r.kind === 'EXPO' ? expo : xmp) ? 1 : 0 });
      // Only "not 0" is known to matter. One bit per profile is our choice.
      const mask = (kinds: Set<Kind>): number => (1 << Math.min((kinds.has('XMP') ? xmp : 0) + (kinds.has('EXPO') ? expo : 0), 5)) - 1;
      const value: Record<Exclude<Role, 'supported'>, number> = { both: xmp && expo ? 1 : 0, 'no-xmp': xmp ? 0 : 1, 'no-expo': expo ? 0 : 1 };
      for (const p of profile) out.push({ varStoreId: p.place.varStoreId, offset: p.place.offset, value: p.role === 'supported' ? mask(p.kinds) : value[p.role] });
      for (const p of modules) out.push({ varStoreId: p.varStoreId, offset: p.offset, value: profilesOf(state, p.kind).length >= p.nth ? 1 : 0 });
      for (const c of copies) out.push({ varStoreId: c.varStoreId, offset: c.offset, value: c.values[Math.min(xmp, 2)]! });
    }
    return out;
  };
}

export function applyMachineBytes(session: SetupSession, bytes: readonly MachineByte[]): void {
  for (const b of bytes) session.setMachineBytes?.(b.varStoreId, b.offset, Uint8Array.of(b.value));
}
