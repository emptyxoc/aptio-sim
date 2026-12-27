import { FirmwareError } from '@aptio/contracts';
import type { FirmwareModule } from '@aptio/contracts';
import { guidAt, u16, u32, u64 } from '../forms/bytes.ts';

/**
 * AMI "setupdata" ($SPF, version 0x200). Layout and proofs: docs/ami-data-format.md.
 * Every offset in this file is relative to the start of the section body.
 */
export const SETUPDATA_GUID = 'FE612B72-203C-47B1-8560-A66D946EB371';

export interface SetupDataVariable {
  guid: string;
  name: string;
  attributes: number;
  /** Variable store id in the forms, or null when no form uses the variable. */
  varStoreId: number | null;
  size: number;
  offset: number;
}

export interface SetupDataFormSet {
  guid: string;
  offset: number;
  classValue: number;
  /** Length of the form package this table was built from; null for the first, unused entry. */
  packageLength: number | null;
}

export interface SetupDataControl {
  offset: number;
  type: number;
  questionId: number;
  /** Page a reference leads to, or null. */
  targetPage: number | null;
  /** Bits: 0 visible, 3 reset required, 5 callback, 6 conditional default; 1, 2 and 4 are the access level. */
  flags: number;
  variableIndex: number;
  /** Offset of the opcode inside the form package, counted from the package header. */
  ifrOffset: number;
  promptId: number;
  /** Missing when the record has no value (width 0) or a width other than 1, 2, 4 or 8. */
  failsafe?: number | string;
  optimal?: number | string;
  /** Defaults declared by default opcodes in the form, by default store id. */
  declared: { defaultId: number; value: number | string }[];
}

export interface SetupDataPage {
  index: number;
  offset: number;
  formSetIndex: number;
  formId: number;
  titleId: number;
  parentPage: number;
  controls: SetupDataControl[];
}

export interface SetupData {
  moduleId: string;
  moduleGuid: string;
  /** Index into the module's sections. */
  section: number;
  version: number;
  formSets: SetupDataFormSet[];
  variables: SetupDataVariable[];
  pages: SetupDataPage[];
  /** Things that did not fit; the rest is still used. */
  problems: string[];
}

const MAX_PAGES = 8192;
const MAX_CONTROLS = 400_000;
const MAX_VARIABLES = 4096;
const MAX_FORM_SETS = 1024;
const PAGE_HEADER = 0x20;
const CONTROL_HEADER = 0x40;
const NO_PAGE = 0xffff;

export function isSetupData(d: Uint8Array): boolean {
  return d.length >= 0x48 && d[0] === 0x24 && d[1] === 0x53 && d[2] === 0x50 && d[3] === 0x46;
}

/** All setupdata sections of an image, found by signature: Aptio IV and early V keep them inside AMITSE. */
export function findSetupData(modules: FirmwareModule[]): { module: FirmwareModule; section: number; data: Uint8Array }[] {
  const out: { module: FirmwareModule; section: number; data: Uint8Array }[] = [];
  for (const module of modules) module.sections.forEach((s, section) => { if (isSetupData(s.data)) out.push({ module, section, data: s.data }); });
  return out;
}

export function parseSetupData(d: Uint8Array, module: Pick<FirmwareModule, 'id' | 'guid'>, section = 0): SetupData {
  if (!isSetupData(d)) throw new FirmwareError('setupdata-signature', 'The section does not start with $SPF');
  const problems: string[] = [];
  const problem = (text: string): void => { if (problems.length < 50) problems.push(text); };
  const version = u16(d, 4);
  // 0x102 goes with the old Framework forms; the tables are the same.
  if (version !== 0x200 && version !== 0x102) problem(`Unknown setupdata version 0x${version.toString(16)}`);
  const pagesAt = u32(d, 0x2c);
  const controlsAt = u32(d, 0x30);
  const variablesAt = u32(d, 0x34);
  const sizesAt = u32(d, 0x38);
  const formSetsAt = u32(d, 0x40);
  const inside = (at: number, len: number): boolean => at >= 0x48 && len >= 0 && at + len <= d.length;
  if (!inside(pagesAt, 4) || !inside(controlsAt, 0)) throw new FirmwareError('setupdata-damaged', 'The setupdata tables lie outside the section');

  /** Table of `count` offsets, each relative to `at`, or to `base` when given. */
  const table = (at: number, max: number, what: string, base = at): number[] => {
    if (!inside(at, 4)) { problem(`The ${what} table lies outside the section`); return []; }
    let count = u32(d, at);
    const room = Math.floor((d.length - at - 4) / 4);
    if (count > max || count > room) { problem(`The ${what} table claims ${count} entries`); count = Math.min(max, room, count); }
    const out: number[] = [];
    for (let i = 0; i < count; i++) out.push(base + u32(d, at + 4 + 4 * i));
    return out;
  };

  const formSets: SetupDataFormSet[] = table(formSetsAt, MAX_FORM_SETS, 'form set').filter((o) => inside(o, 20)).map((o, i) => ({
    guid: guidAt(d, o),
    offset: o,
    classValue: u32(d, o + 16),
    packageLength: i > 0 && inside(sizesAt, 8 * i) ? u32(d, sizesAt + 8 * (i - 1)) : null,
  }));

  const variables: SetupDataVariable[] = [];
  for (const o of table(variablesAt, MAX_VARIABLES, 'variable')) {
    if (!inside(o, 0x7c)) { problem('A variable record lies outside the section'); continue; }
    let name = '';
    for (let i = o + 0x10; i < o + 0x60; i += 2) { const c = u16(d, i); if (c === 0) break; name += String.fromCharCode(c); }
    const store = u32(d, o + 0x64);
    variables.push({ guid: guidAt(d, o), name, attributes: u32(d, o + 0x60), varStoreId: store === 0xffff ? null : store, size: u32(d, o + 0x78), offset: o });
  }

  const pages: SetupDataPage[] = [];
  let total = 0;
  // Page offsets count from the start of the section, control offsets from the control table
  for (const o of table(pagesAt, MAX_PAGES, 'page', 0)) {
    if (!inside(o, PAGE_HEADER)) { problem('A page record lies outside the section'); continue; }
    let count = u32(d, o + 0x1c);
    const room = Math.floor((d.length - o - PAGE_HEADER) / 4);
    if (count > room) { problem(`A page claims ${count} controls`); count = 0; }
    if (total + count > MAX_CONTROLS) { problem('Too many controls; the rest is skipped'); count = 0; }
    total += count;
    const controls: SetupDataControl[] = [];
    for (let i = 0; i < count; i++) {
      const c = controlsAt + u32(d, o + PAGE_HEADER + 4 * i);
      if (!inside(c, CONTROL_HEADER)) { problem('A control record lies outside the section'); continue; }
      controls.push(readControl(d, c));
    }
    pages.push({ index: u16(d, o + 0x10), offset: o, formSetIndex: u16(d, o + 8), formId: u16(d, o + 10), titleId: u16(d, o + 14), parentPage: u16(d, o + 0x12), controls });
  }
  return { moduleId: module.id, moduleGuid: module.guid, section, version, formSets, variables, pages, problems };
}

function readControl(d: Uint8Array, c: number): SetupDataControl {
  const target = u16(d, c + 0x18);
  const control: SetupDataControl = {
    offset: c,
    type: u16(d, c + 0x14),
    questionId: u16(d, c + 0x0c),
    targetPage: target === NO_PAGE ? null : target,
    flags: u32(d, c + 0x1c),
    variableIndex: u32(d, c + 8),
    ifrOffset: u32(d, c + 0x28),
    promptId: u16(d, c + 0x3c),
    declared: [],
  };
  const failsafeWidth = u16(d, c + 0x38);
  const optimalWidth = u16(d, c + 0x3a);
  let at = c + CONTROL_HEADER;
  const take = (width: number): number | string | undefined => {
    const value = at + width <= d.length ? readValue(d, at, width) : undefined;
    at += width;
    return value;
  };
  const failsafe = take(failsafeWidth);
  const optimal = take(optimalWidth);
  if (failsafe !== undefined) control.failsafe = failsafe;
  if (optimal !== undefined) control.optimal = optimal;
  // Aptio IV leaves the count at 0 and stores no list. Ids are few: standard, manufacturing, safe, vendor ones
  const count = Math.min(u32(d, c + 0x10), 16);
  if (optimalWidth > 0) {
    for (let i = 0; i < count; i++) {
      const defaultId = u16(d, at);
      at += 2;
      const value = take(optimalWidth);
      if (value !== undefined) control.declared.push({ defaultId, value });
    }
  }
  return control;
}

export function readValue(d: Uint8Array, o: number, width: number): number | string | undefined {
  if (o < 0 || o + width > d.length) return undefined;
  switch (width) {
    case 1: return d[o]!;
    case 2: return u16(d, o);
    case 4: return u32(d, o);
    case 8: return u64(d, o);
    default: return undefined;
  }
}
