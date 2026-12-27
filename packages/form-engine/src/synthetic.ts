import type {
  Expr, FirmwareModel, Form, FormItem, FormSet, OptionValue, Origin, Question, QuestionKind, QuestionOption, Sourced,
  StringTable, VarStore, Visibility,
} from '@aptio/contracts';

/** Builds small models by hand for tests and the demo. Everything in them is invented. */

/** One text for every language, or one per language in the order of `languages`. */
export type Text = string | string[];

export interface ItemOptions {
  help?: Text;
  suppressIf?: Expr[];
  grayOutIf?: Expr[];
  disableIf?: Expr[];
  access?: { raw: number; shown: boolean };
}

export interface QuestionOptions extends ItemOptions {
  id?: number;
  store?: string;
  offset?: number;
  width?: 1 | 2 | 4 | 8;
  bitOffset?: number;
  bitWidth?: number;
  standard?: OptionValue | number[];
  failsafe?: OptionValue | number[];
  source?: Question['defaults']['source'];
  readOnly?: boolean;
  validators?: { kind: 'inconsistentIf' | 'noSubmitIf' | 'warningIf'; condition: Expr; message: Text }[];
}

export type OptionSpec = [value: OptionValue, text: Text, suppressIf?: Expr[]];

const MODULE = '11111111-2222-3333-4444-555555555555';

export class SyntheticModel {
  readonly languages: string[];
  readonly model: FirmwareModel;

  constructor(title: string, languages: string[] = ['en-US']) {
    this.languages = languages;
    const none = <T>(): Sourced<T> => ({ value: null, confidence: 'low', origin: { tag: 'inferred', rule: 'synthetic' }, source: 'synthetic model' });
    const some = (value: string): Sourced => ({ ...none<string>(), value });
    this.model = {
      schemaVersion: 1, sha256: '0'.repeat(64), fileName: 'synthetic.bin', level: 3,
      identity: {
        coreVersion: none(), projectVersion: none(), biosTag: none(), buildTime: none(), signOn: some(title), biosVersion: some('0.0'),
        biosDate: none(), manufacturer: some('Synthetic'), board: some(title), chipset: none(), cpuFamilies: none(), uefiVersion: none(),
      },
      interface: { vendor: 'other', family: 'unknown', familyLabel: 'Synthetic', confidence: 'low', evidence: [], hasEsa: false, fidelity: 'fallback' },
      variants: [], rootMenu: [], formSets: [], varStores: [], stringTables: [],
      resources: { packs: [], pictures: [], fonts: [], colours: [], geometry: [], themes: [], warnings: [] },
      counts: { volumes: 0, files: 0, peiModules: 0, dxeDrivers: 0, hiiPackages: 0, formSets: 0, forms: 0, questions: 0, pictures: 0, fonts: 0 },
      warnings: [],
    };
  }

  formSet(guid: string, title: Text, options: { moduleId?: string; variantId?: string; classGuids?: string[] } = {}): SyntheticFormSet {
    return new SyntheticFormSet(this, guid, title, options);
  }

  tab(form: SyntheticForm): void {
    this.model.rootMenu.push({ formSetId: form.set.formSet.id, formId: form.form.formId, origin: form.form.origin });
  }

  build(): FirmwareModel {
    const c = this.model.counts;
    c.formSets = this.model.formSets.length;
    c.forms = this.model.formSets.reduce((n, s) => n + s.forms.length, 0);
    c.questions = this.model.formSets.reduce((n, s) => n + s.forms.reduce((m, f) => m + f.items.filter((i) => 'questionId' in i).length, 0), 0);
    return this.model;
  }
}

export class SyntheticFormSet {
  readonly owner: SyntheticModel;
  readonly formSet: FormSet;
  readonly table: StringTable;
  private nextString = 1;
  private nextStore = 1;
  private nextOffset = 0;
  nextQuestion = 1;

  constructor(owner: SyntheticModel, guid: string, title: Text, options: { moduleId?: string; variantId?: string; classGuids?: string[] }) {
    this.owner = owner;
    const moduleId = options.moduleId ?? `${MODULE}#${owner.model.formSets.length}`;
    const id = `${moduleId}/${guid}`;
    this.table = { id: `${id}/strings`, moduleId, origin: this.origin(), languages: Object.fromEntries(owner.languages.map((l) => [l, {}])) };
    owner.model.stringTables.push(this.table);
    this.formSet = {
      id, guid, moduleId, classGuids: options.classGuids ?? [], titleId: this.text(title), helpId: 0, stringTableId: this.table.id,
      stringScore: 1, forms: [], defaultStores: [], origin: this.origin(), ...(options.variantId ? { variantId: options.variantId } : {}),
    };
    owner.model.formSets.push(this.formSet);
  }

  origin(): Origin {
    return { tag: 'extracted', moduleGuid: MODULE, offset: this.nextOffset++ };
  }

  /** Always takes a string ID, also for an empty text; `undefined` is "no string" (ID 0). */
  text(text: Text | undefined): number {
    if (text === undefined) return 0;
    const id = this.nextString++;
    this.owner.languages.forEach((l, i) => {
      const s = typeof text === 'string' ? text : text[i];
      if (s !== undefined) this.table.languages[l]![id] = s;
    });
    return id;
  }

  store(name: string, size: number, options: Partial<Pick<VarStore, 'kind' | 'guid' | 'defaults'>> = {}): string {
    const id = `${this.formSet.id}/${this.nextStore++}`;
    this.owner.model.varStores.push({ id, kind: 'buffer', name, guid: 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE', size, ...options });
    return id;
  }

  form(formId: number, title: Text): SyntheticForm {
    return new SyntheticForm(this, formId, title);
  }
}

export class SyntheticForm {
  readonly set: SyntheticFormSet;
  readonly form: Form;

  constructor(set: SyntheticFormSet, formId: number, title: Text) {
    this.set = set;
    this.form = { formId, titleId: set.text(title), items: [], origin: set.origin() };
    set.formSet.forms.push(this.form);
  }

  private base(prompt: Text, o: ItemOptions): { promptId: number; helpId: number; visibility: Visibility; origin: Origin } {
    const origin = this.set.origin();
    return {
      promptId: this.set.text(prompt), helpId: this.set.text(o.help), origin,
      visibility: {
        suppressIf: o.suppressIf ?? [], grayOutIf: o.grayOutIf ?? [], disableIf: o.disableIf ?? [],
        ...(o.access ? { access: { ...o.access, origin } } : {}),
      },
    };
  }

  private put<T extends FormItem>(item: T): T {
    this.form.items.push(item);
    return item;
  }

  subtitle(prompt: Text, o: ItemOptions = {}): void {
    const b = this.base(prompt, o);
    this.put({ ...b, kind: 'subtitle', key: `${this.set.formSet.id}/o${b.origin.offset}` });
  }

  text(prompt: Text, right?: Text, o: ItemOptions = {}): FormItem {
    const b = this.base(prompt, o);
    return this.put({ ...b, kind: 'text', textId: this.set.text(right), key: `${this.set.formSet.id}/o${b.origin.offset}` });
  }

  question(kind: QuestionKind, prompt: Text, o: QuestionOptions = {}, extra: Partial<Question> = {}): Question {
    const questionId = o.id ?? this.set.nextQuestion;
    this.set.nextQuestion = Math.max(this.set.nextQuestion, questionId) + 1;
    const q: Question = {
      ...this.base(prompt, o), kind, questionId, key: `${this.set.formSet.id}/q${questionId}`,
      flags: { interactive: false, readOnly: o.readOnly ?? false, resetRequired: false, raw: 0 },
      defaults: {
        source: o.source ?? (o.standard === undefined ? 'none' : 'ifr-default'), candidates: [],
        ...(o.standard !== undefined ? { standard: o.standard } : {}), ...(o.failsafe !== undefined ? { failsafe: o.failsafe } : {}),
      },
      validators: (o.validators ?? []).map((v) => ({ kind: v.kind, condition: v.condition, messageId: this.set.text(v.message) })),
      ...extra,
    };
    if (o.store !== undefined) {
      q.storage = { varStoreId: o.store, offset: o.offset ?? 0, width: o.width ?? 1 };
      if (o.bitWidth !== undefined) { q.storage.bitWidth = o.bitWidth; q.storage.bitOffset = o.bitOffset ?? 0; }
    }
    return this.put(q);
  }

  private options(specs: OptionSpec[]): QuestionOption[] {
    return specs.map(([value, text, suppressIf]) => ({ value, textId: this.set.text(text), suppressIf: suppressIf ?? [] }));
  }

  oneOf(prompt: Text, specs: OptionSpec[], o: QuestionOptions = {}): Question {
    return this.question('oneOf', prompt, o, { options: this.options(specs) });
  }

  orderedList(prompt: Text, specs: OptionSpec[], o: QuestionOptions = {}): Question {
    return this.question('orderedList', prompt, o, { options: this.options(specs), maxContainers: specs.length });
  }

  checkbox(prompt: Text, o: QuestionOptions = {}): Question {
    return this.question('checkbox', prompt, o);
  }

  numeric(prompt: Text, range: { min: number; max: number; step: number }, o: QuestionOptions = {}, radix: 'dec' | 'hex' | 'signed' = 'dec'): Question {
    return this.question('numeric', prompt, o, { range, radix });
  }

  string(prompt: Text, minLength: number, maxLength: number, o: QuestionOptions = {}): Question {
    return this.question('string', prompt, { width: 2, ...o }, { minLength, maxLength });
  }

  password(prompt: Text, minLength: number, maxLength: number, o: QuestionOptions = {}): Question {
    return this.question('password', prompt, { width: 2, ...o }, { minLength, maxLength });
  }

  ref(prompt: Text, target: { formId: number; formSetGuid?: string }, o: QuestionOptions = {}): Question {
    return this.question('ref', prompt, o, { target });
  }
}

/** Short forms for conditions. */
export const X = {
  eq: (q: Question | number, value: number): Expr => [{ op: 'eqIdVal', questionId: typeof q === 'number' ? q : q.questionId, value }],
  not: (e: Expr): Expr => [...e, { op: 'not' }],
  and: (a: Expr, b: Expr): Expr => [...a, ...b, { op: 'and' }],
  or: (a: Expr, b: Expr): Expr => [...a, ...b, { op: 'or' }],
  always: [{ op: 'true' }] as Expr,
  /** An opcode this app does not know. */
  unknown: [{ op: 'unknown', opcode: 0xee, bytes: 'EE02' }] as Expr,
};
