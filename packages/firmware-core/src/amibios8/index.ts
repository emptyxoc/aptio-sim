import type {
  Confidence, Expr, FirmwareIdentity, FirmwareModel, FirmwareNode, Form, FormItem, FormSet, GeometryRecord, InterfaceResources, Limits, Origin, Question,
  QuestionOption, Sourced, StringTable, VarStore, Visibility, Warning,
} from '@aptio/contracts';
import { FirmwareError } from '@aptio/contracts';
import { asciiAt } from '../containers/bytes.ts';
import { cpuFamily, findAmdMicrocode, findIntelMicrocode } from '../identify/cpu.ts';
import { vendorOf } from '../identify/family.ts';
import type { Part, Segment } from './container.ts';
import { PART, findAmibios8, readParts, readSegments } from './container.ts';
import type { CodeOption, CodeRule } from './handlers.ts';
import { alarmList, alarmRule, busSpeeds, codeLists, dayList, findReadSetting, hiddenRule, lineColour, readAttributes, versionText } from './handlers.ts';
import type { A8Item, A8Question, A8Setup, HideIf } from './setup.ts';
import { UNUSED, readSetup } from './setup.ts';
import { cleanLabel, readFont, readLanguage } from './strings.ts';

export { findAmibios8 } from './container.ts';

export const FORM_SET = 'amibios8/setup';
const MODULE = 'AMIBIOS8-SETUP';
const CMOS = `${FORM_SET}/cmos`;
const TYPED = `${FORM_SET}/typed`;
const LANGUAGE = `${FORM_SET}/language`;
const CMOS_BYTES = 0x200;
/** Bus clock of the processors that boards with a front side bus of 1333 MT/s were made for. The memory speeds follow from it. */
const USUAL_BUS = 333;
/** Ids of texts that stand in the code instead of the string table. */
const OWN_TEXTS = 0x8000;

/** Option text that the virtual hardware replaces: a reading, or the n-th drive of a boot list. */
const LIVE = '-';

const LANGUAGES: Record<string, { tag: string; name: string } | undefined> = {
  US: { tag: 'en-US', name: 'English' }, FR: { tag: 'fr-FR', name: 'Français' }, DE: { tag: 'de-DE', name: 'Deutsch' },
  ES: { tag: 'es-ES', name: 'Español' }, IT: { tag: 'it-IT', name: 'Italiano' },
};

const NAMES: Record<number, string> = {
  0x04: 'Setup program', 0x05: 'Interrupt code', 0x06: 'DMI data', 0x08: 'Boot block', 0x0c: 'Build tag', 0x0e: 'Logo', 0x10: 'DSDT', 0x18: 'Display manager',
  0x19: 'Font', 0x1a: 'Small pictures and palette', 0x1b: 'Main BIOS', 0x20: 'Option ROM', 0x21: 'Language', 0x30: 'ASUS board data', 0xf5: 'EZ Flash',
};

/** Reads a whole AMIBIOS 8 file into the model that the setup engine works on. */
export function readAmibios8(bytes: Uint8Array, fileName: string, hash: string, limits: Limits): { model: FirmwareModel; tree: FirmwareNode[] } {
  const place = findAmibios8(bytes);
  if (!place) throw new FirmwareError('amibios8', 'No AMIBIOS 8 module chain was found.');
  const warnings: Warning[] = [];
  const parts = readParts(bytes, place.first, limits, warnings, place.base);
  const part = (id: number): Part | undefined => parts.find((p) => p.id === id);
  const main = part(PART.main);
  if (!main) throw new FirmwareError('amibios8', 'The main BIOS module is missing or damaged.');
  const segments = readSegments(main.data);
  const code = segments.find((s) => hasTables(s.data));
  if (!code) throw new FirmwareError('amibios8-setup', 'The main BIOS module holds no setup tables.');
  const setup = readSetup(code.data);

  const languages: Record<string, Record<number, string>> = {};
  let count = 0;
  const left: string[] = [];
  const modules = parts.filter((p) => p.id === PART.language).map((p) => readLanguage(p.data)).filter((l) => l !== null);
  // English first: it is the language the setup starts in.
  for (const { code: name, strings } of modules.sort((a, b) => Number(b.code === 'US') - Number(a.code === 'US'))) {
    const known = LANGUAGES[name];
    if (!known) { left.push(name); continue; }
    count = Math.max(count, strings.length);
    languages[known.tag] = Object.fromEntries(strings.map((s, i) => [i, cleanLabel(s)]).filter(([i]) => i !== 0));
    // The setup session looks for the name of a language in text 1, as in UEFI. Here that is a message of the start-up test.
    languages[known.tag]![1] = known.name;
  }
  if (count === 0) throw new FirmwareError('amibios8-strings', 'The file has no readable setup texts.');
  if (left.length > 0) warnings.push({ code: 'amibios8-language', severity: 'info', message: `Languages with their own letters cannot be shown yet: ${left.join(', ')}.` });

  const defaults = findDefaults(segments, setup);
  if (!defaults) warnings.push({ code: 'amibios8-defaults', severity: 'warn', message: 'The default settings were not found in the file.' });
  const built = buildForms(code.data, setup, languages, defaults, warnings);
  const table: StringTable = { id: `${FORM_SET}/strings`, moduleId: MODULE, origin: { tag: 'extracted', moduleGuid: MODULE }, languages };
  const formSet: FormSet = {
    id: FORM_SET, guid: 'AMIBIOS8', moduleId: MODULE, classGuids: [], titleId: 0, helpId: 0, stringTableId: table.id, stringScore: 1,
    forms: built.forms, defaultStores: [], origin: { tag: 'extracted', moduleGuid: MODULE },
  };
  const varStores: VarStore[] = [
    { id: CMOS, kind: 'buffer', name: 'CMOS', guid: 'AMIBIOS8', size: CMOS_BYTES, ...(defaults ? { defaults: { standard: defaults, source: 'Default CMOS image in the main BIOS module' } } : {}) },
    { id: TYPED, kind: 'buffer', name: 'Typed', guid: 'AMIBIOS8', size: Math.max(2, built.typedBytes) },
    { id: LANGUAGE, kind: 'buffer', name: 'Lang', guid: 'AMIBIOS8', size: 1 },
  ];
  const english = languages['en-US'] ?? Object.values(languages)[0]!;
  const identity = identify(bytes, place.version, parts, segments, english);
  const resources = readResources(parts, built.records);
  let questions = 0;
  for (const f of built.forms) for (const i of f.items) if (i.kind !== 'subtitle' && i.kind !== 'text') questions++;
  const model: FirmwareModel = {
    schemaVersion: 1, sha256: hash, fileName, level: defaults ? 3 : 2, identity,
    interface: {
      vendor: vendorOf(identity.manufacturer.value), family: 'amibios8', familyLabel: 'AMIBIOS 8 text setup', confidence: 'high',
      evidence: [{ moduleGuid: MODULE, note: 'AMIBIOS 8 setup tables ($MPT)' }], hasEsa: false, fidelity: 'unfinished',
    },
    variants: [],
    rootMenu: setup.menu.map((m) => ({ formSetId: FORM_SET, formId: m.page, origin: { tag: 'extracted', moduleGuid: MODULE, offset: m.at } })),
    formSets: [formSet], varStores, stringTables: [table], resources,
    counts: { volumes: 0, files: parts.length, peiModules: 0, dxeDrivers: 0, hiiPackages: 0, formSets: 1, forms: built.forms.length, questions, pictures: 0, fonts: resources.fonts.length },
    warnings,
  };
  const tree = parts.map((p, id): FirmwareNode => ({
    id, parentId: null, type: 'file', name: NAMES[p.id] ?? `Module ${p.id.toString(16).toUpperCase()}h`, offset: p.offset, headerSize: p.compressed ? 20 : 12, bodySize: p.data.length, compressed: p.compressed,
  }));
  return { model, tree };
}

function hasTables(b: Uint8Array): boolean {
  let at = -1;
  while ((at = b.indexOf(0x24, at + 1)) >= 0) if (b[at + 1] === 0x4d && b[at + 2] === 0x50 && b[at + 3] === 0x54) return true;
  return false;
}

const bitWidth = (token: number): number => (token >> 12) || 16;

function readBits(b: Uint8Array, base: number, token: number): number {
  const bit = token & 0xfff;
  const at = base + (bit >> 3);
  return (((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16)) >> (bit & 7)) & ((1 << bitWidth(token)) - 1);
}

/**
 * The default CMOS image stands in the F0000 segment, usually twice, without a mark. It is the place where every setting
 * with a list in the question table has a value that its list offers. Zeros would pass that test, so the image with
 * the most values above zero wins, and one with an equal twin wins over one without.
 */
export function findDefaults(segments: readonly Segment[], setup: A8Setup): Uint8Array | null {
  const known = [...setup.questions.values()].filter((q) => q.token !== UNUSED && (q.options !== undefined || q.range !== undefined));
  const lists = known.filter((q) => q.options !== undefined);
  if (lists.length < 8) return null;
  const last = Math.max(...known.map((q) => ((q.token & 0xfff) + bitWidth(q.token) + 7) >> 3));
  const fits = (b: Uint8Array, base: number, q: A8Question): boolean => {
    const v = readBits(b, base, q.token);
    return q.options ? (q.options[v] ?? UNUSED) !== UNUSED : v >= q.range!.min && v <= q.range!.max;
  };
  let best: { data: Uint8Array; score: number } | null = null;
  const seen = new Map<string, number>();
  for (const s of segments) {
    if (s.address < 0xf0000 || s.address > 0xfffff) continue;
    for (let base = 0; base + last <= s.data.length; base++) {
      let ok = true;
      for (const q of lists) if (!fits(s.data, base, q)) { ok = false; break; }
      if (!ok) continue;
      const values = known.map((q) => readBits(s.data, base, q.token));
      const above = values.filter((v) => v !== 0).length;
      if (above === 0) continue;
      const key = values.join();
      const twins = seen.get(key) ?? 0;
      seen.set(key, twins + 1);
      const numbers = known.filter((q) => q.range !== undefined && fits(s.data, base, q)).length;
      const score = above + numbers * 4 + (twins > 0 ? 50 : 0);
      if (!best || score > best.score) {
        const data = new Uint8Array(CMOS_BYTES);
        data.set(s.data.subarray(base, Math.min(s.data.length, base + last)));
        best = { data, score };
      }
    }
  }
  return best?.data ?? null;
}

interface Built { forms: Form[]; records: GeometryRecord[]; typedBytes: number }

/** Item flags of AMIBIOS 8: hidden until a hot key is pressed, and read again while the page is open. */
const FLAG_HIDDEN = 0x08;

function buildForms(b: Uint8Array, setup: A8Setup, languages: Record<string, Record<number, string>>, defaults: Uint8Array | null, warnings: Warning[]): Built {
  const records: GeometryRecord[] = [];
  const read = findReadSetting(b);
  const english = languages['en-US'] ?? Object.values(languages)[0]!;
  const isId = (id: number): boolean => english[id] !== undefined;
  const byToken = new Map<number, number>();
  for (const q of setup.questions.values()) if (q.token !== UNUSED && !byToken.has(q.token)) byToken.set(q.token, q.at);
  const here = (offset: number, rule?: string): Origin => ({ tag: rule ? 'inferred' : 'extracted', moduleGuid: MODULE, offset, ...(rule ? { rule } : {}) });
  const record = (widget: string, property: string | number, value: number, at: number): void => { records.push({ page: 'amibios8', widget, property, value, origin: here(at) }); };

  const own = new Map<string, number>();
  const ownText = (text: string): number => {
    let id = own.get(text);
    if (id === undefined) {
      id = OWN_TEXTS + own.size;
      own.set(text, id);
      for (const strings of Object.values(languages)) strings[id] = text;
    }
    return id;
  };

  /** Settings that a page shows. The start-up code sets the others by the hardware it finds, so conditions on them are left out. */
  const shown = new Set<number>();
  for (const p of setup.pages.values()) for (const i of p.items) if (i.kind === 'question') shown.add(i.question);

  const condition = (rule: CodeRule | null): Expr | null => {
    if (!rule) return null;
    const questionId = byToken.get(rule.token);
    if (questionId === undefined || !shown.has(questionId)) return null;
    if (rule.values) return [{ op: 'eqIdValList', questionId, values: rule.values }];
    const equal: Expr = [{ op: 'eqIdVal', questionId, value: rule.value }];
    return rule.equal ? equal : [...equal, { op: 'not' }];
  };
  const visibility = (at: number, flags: number, hideIf: HideIf | undefined, code: number | undefined, wide: boolean, draw?: number): Visibility => {
    const suppressIf: Expr[] = [];
    if (hideIf && shown.has(hideIf.parent)) suppressIf.push([{ op: 'eqIdValList', questionId: hideIf.parent, values: hideIf.values }]);
    const add = (entry: number | undefined, isWide: boolean): void => { const e = entry !== undefined && read >= 0 ? condition(hiddenRule(b, entry, read, isWide) ?? alarmRule(b, entry, read)) : null; if (e) suppressIf.push(e); };
    add(code, wide);
    // A field that draws itself is asked like a line.
    add(draw, true);
    return { ...(flags & FLAG_HIDDEN ? { access: { raw: flags, shown: false, origin: here(at) } } : {}), suppressIf, grayOutIf: [], disableIf: [] };
  };

  let typedBytes = 0;
  const typed = (length: number): number => { const at = typedBytes; typedBytes += length; return at; };
  /** The monitor can ignore a sensor; otherwise its reading stands in the brackets. */
  const ignored = Number(Object.keys(english).find((id) => english[Number(id)] === 'Ignored') ?? 0);
  const titles = new Map<number, number>();
  for (const m of setup.menu) titles.set(m.page, m.text);
  for (const p of setup.pages.values()) for (const i of p.items) if (i.kind === 'link' && !titles.has(i.page)) titles.set(i.page, i.text);
  /** Boot orders: settings one below the other whose defaults count 0, 1, 2, ... Their options are the drives found at start-up. */
  const orders = new Map<number, CodeOption[]>();
  for (const p of setup.pages.values()) {
    const rows = p.items.flatMap((i) => (i.kind === 'question' ? [setup.questions.get(i.question)] : [])).filter((q) => q !== undefined);
    if (!defaults || rows.length < 2 || !rows.every((q, n) => q.type === 'option' && !q.options && q.listCode !== undefined && q.token !== UNUSED && readBits(defaults, 0, q.token) === n)) continue;
    const name = english[titles.get(p.at) ?? 0]?.trim() ?? '';
    const list = rows.map((_, n) => `${name} #${n + 1}`);
    for (const q of rows) orders.set(q.at, list);
  }
  let unknownLists = 0;
  const made = new Map<number, Question>();
  const names = Object.keys(languages);
  const question = (q: A8Question): Question => {
    const have = made.get(q.at);
    if (have) return have;
    const base = {
      key: `${FORM_SET}/q${q.at}`, questionId: q.at, promptId: q.prompt, helpId: q.help,
      visibility: visibility(q.at, q.flags, q.hideIf, q.listCode, false, q.drawCode), origin: here(q.at),
      flags: { interactive: false, readOnly: false, resetRequired: false, raw: q.flags },
      defaults: { source: 'none', candidates: [] } as Question['defaults'], validators: [],
    };
    const bit = q.token & 0xfff;
    const width = bitWidth(q.token);
    const size = (bit & 7) + width;
    const storage: Question['storage'] = { varStoreId: CMOS, offset: bit >> 3, width: size <= 8 ? 1 : size <= 16 ? 2 : 4, ...(size === 8 && width === 8 || size === 16 && width === 16 ? {} : { bitOffset: bit & 7, bitWidth: width }) };
    const stored = q.token !== UNUSED && (bit + width + 7) >> 3 <= CMOS_BYTES;
    const value = defaults && stored ? readBits(defaults, 0, q.token) : null;
    const given: Question['defaults'] = value === null ? base.defaults : { standard: value, failsafe: value, source: 'platform-defaults', candidates: [{ source: 'platform-defaults', cls: 'standard', value }] };
    const done = (made_: Question): Question => { made.set(q.at, made_); return made_; };
    switch (q.type) {
      case 'date': case 'time': return done(q.alarm ? { ...base, kind: q.type, storage: { varStoreId: TYPED, offset: typed(4), width: 1 } } : { ...base, kind: q.type });
      case 'language':
        return done({
          ...base, kind: 'oneOf', storage: { varStoreId: LANGUAGE, offset: 0, width: 1 },
          options: names.map((tag, i) => ({ value: i, textId: ownText(Object.values(LANGUAGES).find((l) => l?.tag === tag)?.name ?? tag), suppressIf: [] })),
        });
      case 'text': case 'entry': {
        // The same kind of entry; only its name tells that it takes a password. The real length limit is not read.
        if (/^Change \w+ Password$/i.test(english[q.prompt]?.trim() ?? '')) return done({ ...base, kind: 'password', minLength: 0, maxLength: 8, origin: here(q.at, 'amibios8-password-by-name') });
        // The handler draws and stores these itself; an empty one is "Auto".
        const length = Math.min(20, Math.max(10, q.length ?? 10));
        return done({ ...base, kind: 'string', minLength: 0, maxLength: length, storage: { varStoreId: TYPED, offset: typed(length * 2), width: 1 } });
      }
      case 'number': {
        const range = { ...q.range!, step: 1 };
        if (stored) return done({ ...base, kind: 'numeric', range, radix: 'dec', storage, defaults: given });
        return done({ ...base, kind: 'numeric', range, radix: 'dec', storage: { varStoreId: TYPED, offset: typed(2), width: 2 } });
      }
      default: {
        let list: CodeOption[] | null = q.options ? q.options.map((id) => (id === UNUSED || !isId(id) ? null : id)) : null;
        let rule: string | undefined;
        if (!list && q.listCode !== undefined) {
          const live = (q.flags & 0x04) !== 0 && width === 1 && ignored !== 0;
          // A list longer than the field can count is something else that looks like one.
          const lists = (calls: boolean): CodeOption[][] => codeLists(b, q.listCode!, isId, calls).filter((l) => l.length <= 2 ** width);
          const direct = lists(false);
          const speeds = busSpeeds(b, q.listCode, isId, USUAL_BUS);
          const found = speeds ? [speeds] : direct.length > 0 || live ? direct : lists(true);
          // Code behind the handler can bring in lists of its neighbours, so the first one that offers the default counts.
          list = found.find((l) => value === null || (l[value] ?? null) !== null) ?? found[0] ?? null;
          rule = 'amibios8-list-in-code';
          if (list) {
            // Places for texts made at run time stay empty in the file. They are left out unless one is the default.
            const real = list.map((o, n) => (typeof o === 'string' && o.trim() === '' && n !== value ? null : o));
            if (real.some((o) => o !== null)) list = real;
          } else list = alarmList(b, q.listCode, q.token) ?? dayList(b, q.listCode);
          const place = orders.get(q.at);
          if (!list && place) {
            list = place;
            rule = 'amibios8-order-list';
            place.forEach((name, n) => { if (typeof name === 'string' && !own.has(name)) record('order', ownText(name), n, q.at); });
          }
          if (!list && live) { list = [ignored, own.get(LIVE) ?? ownText(LIVE)]; rule = 'amibios8-live-reading'; }
        }
        const options = (list ?? []).flatMap((o, i): QuestionOption[] => (o === null ? [] : [{ value: i, textId: typeof o === 'string' ? ownText(o) : o, suppressIf: [] }]));
        if (options.length === 0) {
          unknownLists++;
          // The lists made at start-up begin with "Auto" wherever the file shows one.
          options.push({ value: value ?? 0, textId: ownText(value === 0 ? 'Auto' : '?'), suppressIf: [] });
          rule = value === 0 ? 'amibios8-unknown-list-zero-is-auto' : 'amibios8-unknown-list';
        }
        const place: Question['storage'] = stored ? storage : { varStoreId: TYPED, offset: typed(1), width: 1 };
        return done({ ...base, kind: 'oneOf', options, storage: place, defaults: given, ...(rule ? { origin: here(q.at, rule) } : {}) });
      }
    }
  };

  const item = (i: A8Item, page: number): FormItem | null => {
    const key = `${FORM_SET}/o${i.at}`;
    const plain = { key, helpId: 0, origin: here(i.at) };
    const free: Visibility = { suppressIf: [], grayOutIf: [], disableIf: [] };
    switch (i.kind) {
      case 'line':
        if (i.drawn) record('line', i.at, 1, i.at);
        return { ...plain, kind: 'subtitle', promptId: 0, visibility: free };
      case 'heading':
        if (i.flags & 1) { record('title', page, i.text, i.at); return null; }
        return { ...plain, kind: 'subtitle', promptId: i.text, visibility: visibility(i.at, i.flags, undefined, undefined, true) };
      // The text of `code` follows the label. It is only made at run time, so the row starts without it.
      case 'runtime': {
        record('runtime', i.at, i.code, i.at);
        const colour = lineColour(b, i.code);
        if (colour !== null) record('colour', i.at, colour, i.at);
        const version = versionText(b, i.code);
        if (version !== null) records.push({ page: 'amibios8', widget: 'fixed', property: i.at, value: 0, text: version, origin: here(i.code) });
        return { ...plain, kind: 'text', promptId: i.text, textId: 0, visibility: visibility(i.at, i.flags, undefined, i.code, true) };
      }
      case 'question': {
        const q = setup.questions.get(i.question);
        return q ? question(q) : null;
      }
      default: {
        const base = {
          ...plain, key: `${FORM_SET}/q${i.at}`, questionId: i.at, promptId: i.text, helpId: i.help, visibility: visibility(i.at, i.flags, i.hideIf, i.code, true),
          flags: { interactive: i.kind === 'action', readOnly: false, resetRequired: false, raw: i.flags }, defaults: { source: 'none', candidates: [] } as Question['defaults'], validators: [],
        };
        if (i.kind === 'link') return { ...base, kind: 'ref', target: { formId: i.page } };
        record('confirm', i.at, i.confirm, i.at);
        if (i.key !== undefined) record('key', i.at, i.key, i.at);
        return { ...base, kind: 'action' };
      }
    }
  };
  const forms = [...setup.pages.values()].map((p): Form => ({
    formId: p.at, titleId: titles.get(p.at) ?? 0, origin: here(p.at), items: p.items.map((i) => item(i, p.at)).filter((i) => i !== null),
  }));
  for (const [kind, id] of setup.texts.legends) record('legend', kind, id, 0);
  setup.texts.buttons.forEach((id, i) => record('button', i, id, 0));
  setup.texts.messages.forEach((id, i) => record('message', i, id, 0));
  setup.texts.weekdays.forEach((id, i) => record('weekday', i, id, 0));
  if (unknownLists > 0) warnings.push({ code: 'amibios8-lists', severity: 'info', message: `${unknownLists} settings make their option list at start-up. Only their default is offered.` });
  return { forms, records, typedBytes };
}

function readResources(parts: readonly Part[], records: GeometryRecord[]): InterfaceResources {
  const part = (id: number): Part | undefined => parts.find((p) => p.id === id);
  const from = (id: number): Origin => ({ tag: 'extracted', moduleGuid: `AMIBIOS8-${id.toString(16).toUpperCase()}` });
  const ui = part(PART.setup);
  const font = part(PART.font);
  const fontRef = font ? readFont(font.data, from(PART.font)) : null;
  const footer = ui ? /v\d\d\.\d\d[ -~]*?American Megatrends,? Inc\.?/.exec(String.fromCharCode(...ui.data.subarray(0, 0x200)))?.[0] : undefined;
  const geometry = [...records];
  if (footer) geometry.push({ page: 'amibios8', widget: 'footer', property: 'text', value: 0, text: footer, origin: from(PART.setup) });
  for (const a of ui ? readAttributes(ui.data) : []) geometry.push({ page: 'amibios8', widget: 'attribute', property: `${a.widget}.${a.state}`, value: a.attribute, origin: from(PART.setup) });
  return {
    packs: [], pictures: [], fonts: fontRef ? [fontRef] : [], geometry, themes: [], warnings: [], colours: [],
  };
}

// ----- identity

/** Names that ASUS gives the chipset in its board block. */
const CHIPSETS: [code: RegExp, chipset: string, board?: RegExp][] = [
  // Intel gave three chipsets this name; the board tells which.
  [/^BEARLAKE/i, 'X48', /^Rampage\b|^P5E64/i], [/^BEARLAKE/i, 'X38', /^Maximus\b|^P5E/i],
  [/^TYLERSBURG/i, 'X58'], [/^RS760/i, '760G'], [/^RS780/i, '780G'], [/^RS880/i, '880G'], [/^RD?790/i, '790FX'], [/^RD?890/i, '890FX'], [/^RD?990/i, '990FX'], [/^IBEXPEAK/i, 'P55'], [/^EAGLELAKE/i, 'P45'], [/^BEARLAKE/i, 'P35'],
];

interface DmiRecord { type: number; data: Uint8Array; strings: string[] }

function readDmi(b: Uint8Array): DmiRecord[] {
  const out: DmiRecord[] = [];
  if (asciiAt(b, 0, 8) !== '_AMIDMI_') return out;
  let at = 15;
  while (at + 4 <= b.length && out.length < 256) {
    const size = b[at + 1]!;
    if (size < 4) break;
    const strings: string[] = [];
    let o = at + size;
    if (b[o] === 0) o++;
    else while (o < b.length && b[o] !== 0) { const s = asciiAt(b, o, 256); strings.push(s); o += s.length + 1; if (s === '') break; }
    out.push({ type: b[at]!, data: b.subarray(at, at + size), strings });
    at = o + 1;
  }
  return out;
}

const FILLER = /^$|to be filled|^system |^x+$|^\s+$/i;

function identify(bytes: Uint8Array, version: string, parts: readonly Part[], segments: readonly Segment[], english: Record<number, string>): FirmwareIdentity {
  const got = <T>(value: T, confidence: Confidence, source: string, rule?: string): Sourced<T> => ({ value, confidence, origin: { tag: rule ? 'inferred' : 'extracted', ...(rule ? { rule } : {}) }, source });
  const none = <T>(source: string): Sourced<T> => ({ value: null, confidence: 'low', origin: { tag: 'extracted' }, source: `Not found in: ${source}` });
  const part = (id: number): Uint8Array | undefined => parts.find((p) => p.id === id)?.data;
  const dmi = readDmi(part(PART.dmi) ?? new Uint8Array(0));
  const text = (type: number, field: number): string | null => {
    const r = dmi.find((x) => x.type === type);
    const s = r?.strings[(r.data[field] ?? 0) - 1]?.trim();
    return s && !FILLER.test(s) ? s : null;
  };
  // $ASUSAMI$, a byte, then board, version, build time and chipset as zero-terminated texts.
  const block = part(PART.asus);
  const asus = block && asciiAt(block, 0, 9) === '$ASUSAMI$' ? String.fromCharCode(...block.subarray(10, 200)).split('\0') : [];
  const title = Object.values(english).map((s) => /^\s*(\S.*?) BIOS Setup\s+Version (\w+)\s*$/i.exec(s)).find((m) => m !== null);
  const iso = (s: string | null | undefined): string | null => { const m = /(\d\d)\/(\d\d)\/(\d{4})/.exec(s ?? ''); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; };

  const maker = text(2, 4) ?? (asus.length > 0 ? 'ASUSTeK Computer INC.' : null);
  const model = text(2, 5) ?? title?.[1] ?? asus[0]?.replace(/-/g, ' ') ?? null;
  // Some names stand in two fields: "Rampage" and "Extreme".
  const rest = asus[4]?.trim() ?? '';
  const board = model && rest && model === asus[0] && !model.includes(rest) ? `${model} ${rest}` : model;
  const biosVersion = asus[1] || title?.[2] || text(0, 5);
  const date = iso(asus[2]) ?? iso(text(0, 8));
  const tag = asciiAt(part(PART.tag) ?? new Uint8Array(0), 0, 16);
  const chipset = asus[3] ? CHIPSETS.find(([re, , name]) => re.test(asus[3]!) && (!name || name.test(board ?? ''))) : undefined;
  const socket = text(4, 16);

  const pieces = [bytes, ...segments.map((s) => s.data), ...parts.map((p) => p.data)];
  const intel = pieces.map(findIntelMicrocode).find((u) => u.length > 0) ?? [];
  const updates = intel.length > 0 ? intel : pieces.map(findAmdMicrocode).find((u) => u.length > 0) ?? [];
  const families = [...new Set(updates.map(cpuFamily))];
  return {
    coreVersion: got(`${Number(version.slice(0, 2))}.${version.slice(2)}`, 'high', 'AMIBIOSC mark'),
    projectVersion: none('AMIBIOS 8 has none'), biosTag: tag ? got(tag, 'high', 'Build tag module') : none('build tag module'),
    buildTime: asus[2] ? got(asus[2].replace('-', ' '), 'high', 'ASUS board data ($ASUSAMI$)') : none('ASUS board data'), signOn: none('AMIBIOS 8 has none'),
    biosVersion: biosVersion ? got(biosVersion, 'high', asus[1] ? 'ASUS board data ($ASUSAMI$)' : title ? 'Title of the setup' : 'DMI data') : none('board data, setup title, DMI data'),
    biosDate: date ? got(date, 'high', asus[2] ? 'ASUS board data ($ASUSAMI$)' : 'DMI data') : none('board data, DMI data'),
    manufacturer: maker ? got(maker, 'high', 'DMI data') : none('DMI data'), board: board ? got(board, 'high', 'DMI data') : none('DMI data, setup title'),
    chipset: chipset ? got(chipset[1], 'medium', `ASUS board data: ${asus[3]}`, 'chipset-from-code-name') : socket ? got(`Socket ${socket}`, 'low', 'DMI data, processor socket') : none('board data'),
    cpuFamilies: families.length > 0 ? got(families, intel.length > 0 ? 'high' : 'medium', `CPUIDs of ${updates.length} microcode updates`) : none('microcode updates'),
    uefiVersion: none('AMIBIOS 8 is older than UEFI'),
  };
}
