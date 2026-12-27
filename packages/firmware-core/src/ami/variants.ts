import type { FirmwareModule, FormSet, VarStore, Variant } from '@aptio/contracts';
import { u32 } from '../forms/bytes.ts';

export interface VariantResult {
  variants: Variant[];
  /** Form set id → variant id. Form sets that belong to every variant are absent. */
  variantOf: Map<string, string>;
  /** Form sets that occur more than once with the same content, by id of the first copy. */
  copies: { first: string; others: string[] }[];
}

/**
 * CPUID family and model without the low digit of the model and the stepping, as AMD's drivers compare them
 * (mask 0FFF0F00h). Names from AMD's public revision guides. Server and unknown values stay unnamed.
 */
const AMD_NAMES: Record<number, string> = {
  0x800f: 'Summit Ridge / Pinnacle Ridge (Zen)', 0x810f: 'Raven Ridge / Picasso (Zen)', 0x820f: 'Dali (Zen)', 0x860f: 'Renoir (Zen 2)',
  0x870f: 'Matisse (Zen 2)', 0xa20f: 'Vermeer (Zen 3)', 0xa50f: 'Cezanne (Zen 3)', 0xa60f: 'Raphael (Zen 4)', 0xa70f: 'Phoenix (Zen 4)',
  0xb20f: 'Strix Point (Zen 5)', 0xb40f: 'Granite Ridge (Zen 5)', 0xb60f: 'Krackan Point (Zen 5)',
};

/** Name for a value of cpuIdsIn(). */
export const amdFamilyName = (cpuId: number): string | undefined => AMD_NAMES[cpuId];

/** AMD's reference setups: one per processor family, named by the variable (AM5) or only by the module (AM4). */
const STORE = /^A(?:md|od)Setup([A-Za-z0-9_]*)$/;
const MODULE = /(?:Setup|SetupDxe|Cbs)([A-Z]{2,8})$/;

const SETUP_GUID = '899407D7-99FE-43D8-9A21-79EC328CAC21';

/** CPUID values a module compares with or passes on: immediate operands of cmp and mov, read as bytes. */
export function cpuIdsIn(module: FirmwareModule): number[] {
  const found = new Set<number>();
  for (const s of module.sections) {
    if (s.kind !== 'pe32' && s.kind !== 'te') continue;
    const d = s.data;
    for (let o = 2; o + 4 <= d.length; o++) {
      if (d[o] !== 0 || d[o + 1] !== 0x0f || d[o + 3] !== 0) continue;
      const p = d[o - 1]!;
      if (p !== 0x3d && !(p >= 0xb8 && p <= 0xbf) && !(d[o - 2] === 0x81 && p >= 0xf8)) continue;
      found.add(u32(d, o) >>> 8);
    }
  }
  return [...found].sort((a, b) => a - b);
}

/**
 * Two kinds of variants:
 * - AMD images carry one CBS and one overclocking form set per processor family; the board shows those of its processor.
 * - An image may hold two setups in different volumes, for example a second BIOS inside one file.
 * Exact copies of one form set are no variants. Fewer than two variants give none.
 */
export function findVariants(modules: FirmwareModule[], formSets: FormSet[], varStores: VarStore[]): VariantResult {
  const moduleById = new Map(modules.map((m) => [m.id, m]));
  const copies = findCopies(formSets);
  const isCopy = new Map(copies.flatMap((c) => c.others.map((o) => [o, c.first])));
  const amd = byProcessor(moduleById, formSets, varStores, isCopy);
  const result = amd.variants.length > 1 ? amd : byVolume(moduleById, formSets, isCopy);
  return { ...result, copies };
}

function byProcessor(moduleById: Map<string, FirmwareModule>, formSets: FormSet[], varStores: VarStore[], isCopy: Map<string, string>): Omit<VariantResult, 'copies'> {
  const storeNames = new Map<string, string[]>();
  for (const v of varStores) {
    const id = v.id.slice(0, v.id.lastIndexOf('/'));
    storeNames.set(id, [...(storeNames.get(id) ?? []), v.name]);
  }
  interface Member { formSet: FormSet; code: string; cpuIds: number[] }
  const members: Member[] = [];
  for (const formSet of formSets) {
    const store = (storeNames.get(formSet.id) ?? []).map((n) => STORE.exec(n)).find((x) => x);
    if (!store) continue;
    const module = moduleById.get(formSet.moduleId);
    const alone = formSets.filter((f) => f.moduleId === formSet.moduleId && (storeNames.get(f.id) ?? []).some((n) => STORE.test(n))).length === 1;
    const cpuIds = module && alone && !isCopy.has(formSet.id) ? cpuIdsIn(module).filter((c) => AMD_NAMES[c]) : [];
    const code = (store[1] || MODULE.exec(module?.name ?? '')?.[1] || '').toUpperCase();
    members.push({ formSet, code, cpuIds });
  }
  // Without any code (names stripped, AM4) the CPUIDs of the module tell the families apart
  for (const m of members) if (!m.code) m.code = isCopy.has(m.formSet.id) ? '' : m.cpuIds.map((c) => c.toString(16).toUpperCase()).join('_');
  for (const m of members) if (!m.code) m.code = members.find((x) => x.formSet.id === isCopy.get(m.formSet.id))?.code ?? '';

  const groups: { code: string; members: Member[] }[] = [];
  for (const m of [...members].sort((a, b) => b.code.length - a.code.length)) {
    if (!m.code) continue;
    // STX, KRK and STXKRK name the same setup
    const group = groups.find((g) => g.code === m.code || (/^[A-Z]{3,}$/.test(m.code) && (g.code.startsWith(m.code) || g.code.endsWith(m.code))));
    if (group) group.members.push(m); else groups.push({ code: m.code, members: [m] });
  }
  const order = (g: { members: Member[] }): number => Math.min(...g.members.map((m) => formSets.indexOf(m.formSet)));
  groups.sort((a, b) => order(a) - order(b));

  // Some drivers also name families of other groups: a family belongs to the driver that names the fewest
  const owner = new Map<number, { code: string; size: number }>();
  for (const g of groups) for (const m of g.members) for (const c of m.cpuIds) {
    if (m.cpuIds.length < (owner.get(c)?.size ?? Infinity)) owner.set(c, { code: g.code, size: m.cpuIds.length });
  }
  const variantOf = new Map<string, string>();
  const variants = groups.map(({ code, members: list }): Variant => {
    const id = `cpu-${code.toLowerCase()}`;
    for (const m of list) variantOf.set(m.formSet.id, id);
    const cpuFamilies = [...owner].filter(([, o]) => o.code === code).map(([c]) => c).sort((a, b) => a - b).map((c) => AMD_NAMES[c]!);
    return { id, label: cpuFamilies.length > 0 ? cpuFamilies.join(', ') : `Processor group ${code}`, ...(cpuFamilies.length > 0 ? { cpuFamilies } : {}), formSetIds: list.map((m) => m.formSet.id) };
  });
  return { variants, variantOf };
}

function byVolume(moduleById: Map<string, FirmwareModule>, formSets: FormSet[], isCopy: Map<string, string>): Omit<VariantResult, 'copies'> {
  const setups = new Map<number, FormSet[]>();
  for (const f of formSets) {
    const m = moduleById.get(f.moduleId);
    if (!m || m.guid !== SETUP_GUID || isCopy.has(f.id)) continue;
    const twin = formSets.some((x) => x.id !== f.id && x.guid === f.guid && !isCopy.has(x.id) && moduleById.get(x.moduleId)?.guid === SETUP_GUID && moduleById.get(x.moduleId)?.volumeIndex !== m.volumeIndex);
    if (twin) setups.set(m.volumeIndex, [...(setups.get(m.volumeIndex) ?? []), f]);
  }
  const variantOf = new Map<string, string>();
  if (setups.size < 2) return { variants: [], variantOf };
  const variants = [...setups].sort(([a], [b]) => a - b).map(([volume, list], i): Variant => {
    const id = `volume-${volume}`;
    for (const f of list) variantOf.set(f.id, id);
    return { id, label: `Setup ${i + 1} (volume ${volume})`, formSetIds: list.map((f) => f.id) };
  });
  return { variants, variantOf };
}

/** Same GUID, same forms, same questions and conditions. */
function findCopies(formSets: FormSet[]): VariantResult['copies'] {
  const out: VariantResult['copies'] = [];
  const byGuid = new Map<string, FormSet[]>();
  for (const f of formSets) byGuid.set(f.guid, [...(byGuid.get(f.guid) ?? []), f]);
  for (const list of byGuid.values()) {
    if (list.length < 2) continue;
    const byContent = new Map<string, FormSet[]>();
    for (const f of list) {
      const content = JSON.stringify(f.forms.map((form) => [form.formId, form.items.map((i) => ('questionId' in i ? [i.kind, i.questionId, i.visibility.suppressIf, i.visibility.grayOutIf] : i.kind))]));
      byContent.set(content, [...(byContent.get(content) ?? []), f]);
    }
    for (const same of byContent.values()) if (same.length > 1) out.push({ first: same[0]!.id, others: same.slice(1).map((f) => f.id) });
  }
  return out;
}
