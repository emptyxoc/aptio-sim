import type { Expr, FirmwareModule, Form, FormSet, Question, VarStore } from '@aptio/contracts';
import { AMITSE_GUID } from './rootmenu.ts';

/** Class of the form sets that AMITSE takes over from drivers (its filter compares the class GUID with this one). */
const PLATFORM_SETUP_CLASS = '93039971-8545-4B04-B45E-32EB8326040E';
/** AMITSE counts the pages that drivers added in this variable. */
const PAGE_COUNT = 'DynamicPageCount';
/**
 * AMD's reference setups: processor options, platform options, overclocking. Their drivers publish them on every
 * start. Whether other drivers do (network, RAID, card firmware) depends on devices and settings, so those stay out.
 */
const AMD_STORE = /^(?:AmdSetup|AMD_PBS_SETUP$|AOD_SETUP$|AodSetup)/;
/** Number of the extra page that holds the link; form numbers of the firmware have 16 bits. */
export const LINK_FORM = 0x10001;
const MAX_LINKS = 64;

export interface DriverLink { setupId: string; formId: number; before: number; formSetId: string }
/** `places`: keys of the nameless links, which are never shown themselves. */
export interface DriverPlaces { links: DriverLink[]; places: Set<string> }

function guidBytes(guid: string): Uint8Array {
  const hex = guid.replace(/-/g, '');
  const b = Array.from({ length: 16 }, (_, i) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  return Uint8Array.from([b[3]!, b[2]!, b[1]!, b[0]!, b[5]!, b[4]!, b[7]!, b[6]!, ...b.slice(8)]);
}

function contains(data: Uint8Array, wanted: Uint8Array): boolean {
  for (let o = data.indexOf(wanted[0]!); o >= 0 && o + wanted.length <= data.length; o = data.indexOf(wanted[0]!, o + 1)) {
    let i = 1;
    while (i < wanted.length && data[o + i] === wanted[i]) i++;
    if (i === wanted.length) return true;
  }
  return false;
}

const comparesOneOf = (e: Expr, questions: Set<number>): boolean => e.some((op) => op.op === 'eqIdValList' && questions.has(op.questionId));

/**
 * The Setup form of every Aptio image holds a nameless link that is hidden while DynamicPageCount is FFFFh. There
 * AMITSE lists the form sets of other drivers that no page links to, each under the title of its form set. Form sets
 * that AMITSE itself names are skipped or handled apart (its lists of page GUIDs), as MSI does with AMD's.
 */
export function findDriverLinks(modules: FirmwareModule[], formSets: FormSet[], varStores: VarStore[]): DriverPlaces {
  const moduleById = new Map(modules.map((m) => [m.id, m]));
  const volumeOf = (f: FormSet): number | undefined => moduleById.get(f.moduleId)?.volumeIndex;
  const ownStores = (f: FormSet): VarStore[] => varStores.filter((v) => v.id.startsWith(`${f.id}/`));
  const isAmd = new Map<string, boolean>();
  const linked = new Set(formSets.flatMap((f) => f.forms.flatMap((p) => p.items.flatMap((i) => ('target' in i && i.target?.formSetGuid && i.target.formSetGuid !== f.guid ? [i.target.formSetGuid.toUpperCase()] : [])))));
  const out: DriverLink[] = [];
  const places = new Set<string>();

  for (const setup of formSets) {
    const counters = new Set(ownStores(setup).filter((v) => v.name === PAGE_COUNT).map((v) => v.id));
    if (counters.size === 0) continue;
    const questions = new Set(setup.forms.flatMap((p) => p.items.flatMap((i) => ('questionId' in i && i.storage && counters.has(i.storage.varStoreId) ? [i.questionId] : []))));
    const volume = volumeOf(setup);
    const menu = modules.find((m) => m.guid === AMITSE_GUID && m.volumeIndex === volume);
    if (questions.size === 0 || !menu) continue;
    const code = menu.sections.filter((s) => s.kind === 'pe32' || s.kind === 'te').map((s) => s.data);
    const seen = new Set<string>();
    const pages = formSets.filter((f) => {
      if (f === setup || volumeOf(f) !== volume || f.forms.length === 0 || linked.has(f.guid.toUpperCase())) return false;
      if (!f.classGuids.some((g) => g.toUpperCase() === PLATFORM_SETUP_CLASS)) return false;
      let amd = isAmd.get(f.id);
      if (amd === undefined) isAmd.set(f.id, amd = ownStores(f).some((v) => AMD_STORE.test(v.name)));
      if (!amd) return false;
      const once = `${f.guid}/${f.variantId ?? ''}`;
      if (seen.has(once)) return false;
      seen.add(once);
      const guid = guidBytes(f.guid);
      return !code.some((d) => contains(d, guid));
    });
    for (const form of setup.forms) {
      const before = form.items.findIndex((i) => i.kind === 'ref' && i.visibility.suppressIf.some((e) => comparesOneOf(e, questions)));
      if (before < 0) continue;
      places.add(form.items[before]!.key);
      for (const f of pages) if (out.length < MAX_LINKS) out.push({ setupId: setup.id, formId: form.formId, before, formSetId: f.id });
    }
  }
  return { links: out, places };
}

/** The link belongs to the driver's form set, so that it follows its texts and its processor family. */
export function placeDriverLinks(formSets: FormSet[], { links, places }: DriverPlaces): FormSet[] {
  if (places.size === 0) return formSets;
  const keyOf = (id: string): string => `${id}/driver-page`;
  const wanted = new Set(links.map((l) => l.formSetId));
  return formSets.map((f): FormSet => {
    const own = links.filter((l) => l.setupId === f.id);
    let forms = f.forms;
    if (forms.some((p) => p.items.some((i) => places.has(i.key)))) {
      forms = forms.map((form): Form => {
        const here = own.filter((l) => l.formId === form.formId);
        const items = form.items.filter((i) => !places.has(i.key));
        if (items.length === form.items.length) return form;
        const added = here.map((l) => ({ before: l.before, formSetId: l.formSetId, key: keyOf(l.formSetId), origin: { ...form.origin, tag: 'inferred' as const, rule: 'driver-page-at-the-place-for-driver-pages' } }));
        return { ...form, items, ...(added.length > 0 ? { borrowed: [...(form.borrowed ?? []), ...added] } : {}) };
      });
    }
    if (wanted.has(f.id)) {
      const origin = { ...f.origin, tag: 'inferred' as const, rule: 'driver-page-at-the-place-for-driver-pages' };
      const link: Question = {
        key: keyOf(f.id), kind: 'ref', questionId: 0, promptId: f.titleId, helpId: f.helpId, origin,
        visibility: { suppressIf: [], grayOutIf: [], disableIf: [] }, target: { formId: f.forms[0]!.formId, formSetGuid: f.guid },
        flags: { interactive: true, readOnly: false, resetRequired: false, raw: 0 }, defaults: { source: 'none', candidates: [] }, validators: [],
      };
      forms = [...forms, { formId: LINK_FORM, titleId: f.titleId, items: [link], origin }];
    }
    return forms === f.forms ? f : { ...f, forms };
  });
}
