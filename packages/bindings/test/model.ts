import { EMPTY_RESOURCES } from '@aptio/contracts';
import type { Expr, FirmwareIdentity, FirmwareModel, Form, FormItem, HardwareStore, Origin, Question, Sourced, Vendor, Visibility } from '@aptio/contracts';
import { createHardwareStore, presetById, PRESETS } from '@aptio/hardware-sim';
import { createRowIndex } from '../src/index.ts';
import type { RowInfo } from '../src/index.ts';

const origin: Origin = { tag: 'extracted' };
export const SET = 'M#0/11111111-1111-1111-1111-111111111111';
const GUID = '11111111-1111-1111-1111-111111111111';
const sourced = <T>(value: T | null): Sourced<T> => ({ value, origin, confidence: 'high', source: 'test' });

export interface Item {
  kind: FormItem['kind'];
  prompt: string;
  /** Right-hand column of a text row. */
  text?: string;
  id?: number;
  store?: [name: string, offset: number, width?: 1 | 2];
  options?: string[];
  range?: [number, number];
  value?: number;
  suppressIf?: Expr[];
  target?: number;
}

/** A small firmware model with one form set. The first form is the only tab. */
export function makeModel(forms: { id: number; title: string; items: Item[] }[], over: { vendor?: Vendor; family?: string; board?: string } = {}): FirmwareModel {
  const strings: Record<number, string> = {};
  let next = 1;
  const str = (text: string): number => { strings[next] = text; return next++; };
  const stores = new Map<string, string>();
  const storeId = (name: string): string => {
    if (!stores.has(name)) stores.set(name, `${SET}/${stores.size + 1}`);
    return stores.get(name)!;
  };
  let offset = 0;
  const made: Form[] = forms.map((f) => ({
    formId: f.id, titleId: str(f.title), origin,
    items: f.items.map((i): FormItem => {
      const visibility: Visibility = { suppressIf: i.suppressIf ?? [], grayOutIf: [], disableIf: [] };
      const base = { promptId: str(i.prompt), helpId: 0, visibility, origin };
      if (i.kind === 'subtitle') return { ...base, kind: 'subtitle', key: `${SET}/o${++offset}` };
      if (i.kind === 'text') return { ...base, kind: 'text', key: `${SET}/o${++offset}`, textId: str(i.text ?? '') };
      const q: Question = {
        ...base, kind: i.kind, key: `${SET}/q${i.id}`, questionId: i.id ?? 0, validators: [],
        flags: { interactive: false, readOnly: false, resetRequired: false, raw: 0 },
        defaults: i.value === undefined ? { source: 'none', candidates: [] } : { standard: i.value, source: 'ifr-default', candidates: [] },
      };
      if (i.store) q.storage = { varStoreId: storeId(i.store[0]), offset: i.store[1], width: i.store[2] ?? 1 };
      if (i.options) q.options = i.options.map((text, value) => ({ value, textId: str(text), suppressIf: [] }));
      if (i.range) q.range = { min: i.range[0], max: i.range[1], step: 1 };
      if (i.target !== undefined) q.target = { formId: i.target };
      return q;
    }),
  }));
  const identity: FirmwareIdentity = {
    coreVersion: sourced('5.27'), projectVersion: sourced('ABCD 0.01'), biosTag: sourced<string>(null), buildTime: sourced<string>(null), signOn: sourced<string>(null),
    biosVersion: sourced('F6'), biosDate: sourced('2025-03-04'), manufacturer: sourced('Vendor'), board: sourced(over.board ?? 'TEST BOARD'),
    chipset: sourced('Z390'), cpuFamilies: sourced<string[]>(null), uefiVersion: sourced('2.7'),
  };
  return {
    schemaVersion: 1, sha256: '0'.repeat(64), fileName: 'test.bin', level: 3, identity,
    interface: { vendor: over.vendor ?? 'asus', family: over.family ?? 'asus-test', familyLabel: 'Test', confidence: 'high', evidence: [], hasEsa: true, fidelity: 'family' },
    variants: [], rootMenu: [{ formSetId: SET, formId: forms[0]!.id, origin }],
    formSets: [{
      id: SET, guid: GUID, moduleId: 'M#0', classGuids: [], titleId: str('Setup'), helpId: 0, stringTableId: 't', stringScore: 1, forms: made,
      defaultStores: [], origin,
    }],
    varStores: [...stores].map(([name, id]) => ({ id, kind: 'efi' as const, name, guid: GUID, size: 64 })),
    stringTables: [{ id: 't', moduleId: 'M#0', origin, languages: { 'en-US': strings } }],
    resources: { ...EMPTY_RESOURCES }, warnings: [],
    counts: { volumes: 0, files: 0, peiModules: 0, dxeDrivers: 0, hiiPackages: 1, formSets: 1, forms: forms.length, questions: 0, pictures: 0, fonts: 0 },
  };
}

const AM5 = PRESETS.find((p) => p.state.cpu.family === 'Granite Ridge')!;
/** Core i9-9900K with an XMP kit. The second preset is an AM5 board with an EXPO kit. */
export const intel = (): HardwareStore => createHardwareStore({ presets: [presetById('z390-9900k')!, AM5], presetId: 'z390-9900k' });
export const amd = (): HardwareStore => createHardwareStore({ presets: [AM5], presetId: AM5.id });

export function rowNamed(model: FirmwareModel, prompt: string): RowInfo {
  const index = createRowIndex(model);
  const row = index.formSet(SET).find((r) => r.prompt === prompt);
  if (!row) throw new Error(`No row ${prompt}`);
  return row;
}
