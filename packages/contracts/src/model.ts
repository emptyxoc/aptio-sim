import type { InterfaceResources } from './assets.ts';
import type { Origin, Sourced, Warning } from './origin.ts';

/**
 * Differences from the plan's sketch (section 7), all needed by real images:
 * - string IDs repeat between modules, so tables are separate and each form set names its table;
 * - forms keep an ordered item list, because subtitles and text rows matter for 1:1;
 * - expressions are postfix token lists, exactly in firmware order.
 */
export interface FirmwareModel {
  schemaVersion: 1;
  sha256: string;
  fileName: string;
  level: 0 | 1 | 2 | 3;
  identity: FirmwareIdentity;
  interface: InterfaceInfo;
  variants: Variant[];
  rootMenu: RootMenuEntry[];
  formSets: FormSet[];
  varStores: VarStore[];
  stringTables: StringTable[];
  resources: InterfaceResources;
  /** printf templates of the setup driver that replace lines of the forms, such as "Target DRAM Frequency : %dMHz" (ASUS)
   *  or "Profile%d: DDR4 %dMHz %d-%d-%d-%d" (MSI). */
  driverLines?: string[];
  /** Bytes that a driver sets at start from its own table of processors. */
  driverFlags?: DriverFlag[];
  counts: ReportCounts;
  warnings: Warning[];
}

/** The byte becomes 1 when the bit of the processor is in `mask`, else 0. The bits are those of AMD's AM4 overclocking driver. */
export interface DriverFlag {
  varStoreId: string;
  offset: number;
  mask: number;
  /** Two bytes behind ECO Mode, by the processor's power: up to 65 W, or more. */
  only?: 'up-to-65w' | 'over-65w';
}

export interface FirmwareIdentity {
  coreVersion: Sourced;
  projectVersion: Sourced;
  biosTag: Sourced;
  buildTime: Sourced;
  signOn: Sourced;
  biosVersion: Sourced;
  biosDate: Sourced;
  manufacturer: Sourced;
  board: Sourced;
  chipset: Sourced;
  cpuFamilies: Sourced<string[]>;
  uefiVersion: Sourced;
  /** Firmware of Intel's Management Engine in the same file, as "16.1.40.2765". Left out when there is none. */
  meVersion?: Sourced;
  /** AMD's reference code, as "ComboAM4v2PI 1.2.0.7". Left out when there is none. */
  agesaVersion?: Sourced;
  /** "DDR4" or "DDR5", when the speeds on offer are all of one kind. */
  memoryType?: Sourced<'DDR3' | 'DDR4' | 'DDR5'>;
  /** Texts of the SMBIOS tables as they stand in the file, by names such as "board.product". */
  boardTables?: Sourced<Record<string, string>>;
}

export type Vendor = 'gigabyte' | 'msi' | 'asus' | 'asrock' | 'ami' | 'other';
/**
 * 'unfinished' = the right family, but its pack has not passed a comparison yet.
 * identify() only recognises families; the app sets the final value from the pack that draws.
 */
export type Fidelity = 'verified' | 'family' | 'unfinished' | 'fallback';

export interface InterfaceInfo {
  vendor: Vendor;
  /** Family id used to pick an interface pack, e.g. 'gigabyte-uc2', 'asus-z890', 'ami-text', 'unknown'. */
  family: string;
  /** Vendor generation name for display. */
  familyLabel: string;
  confidence: 'high' | 'medium' | 'low';
  /** GUIDs of modules that led to the decision, e.g. EsaFull. */
  evidence: { moduleGuid: string; note: string }[];
  hasEsa: boolean;
  theme?: string;
  fidelity: Fidelity;
}

export interface Variant {
  id: string;
  label: string;
  cpuFamilies?: string[];
  formSetIds: string[];
}

export interface RootMenuEntry {
  formSetId: string;
  formId: number;
  origin: Origin;
}

export interface ReportCounts {
  volumes: number;
  files: number;
  peiModules: number;
  dxeDrivers: number;
  hiiPackages: number;
  formSets: number;
  forms: number;
  questions: number;
  pictures: number;
  fonts: number;
}

export interface StringTable {
  id: string;
  moduleId: string;
  origin: Origin;
  /** Language code (as in the package, e.g. 'en-US') → string ID → text. Index 0 is unused. */
  languages: Record<string, Record<number, string>>;
}

export interface VarStore {
  /** `${formSetId}/${varStoreId}` */
  id: string;
  kind: 'buffer' | 'efi' | 'nameValue';
  name: string;
  guid: string;
  size: number;
  attributes?: number;
  /** Default contents, one byte string per class, when the firmware carries them. */
  defaults?: { standard?: Uint8Array; manufacturing?: Uint8Array; source: string };
}

export interface FormSet {
  /** `${moduleId}/${guid}`, unique in the image. */
  id: string;
  guid: string;
  moduleId: string;
  classGuids: string[];
  /** Only in the old Framework format, where all menus share one GUID: the class bits tell them apart. */
  classValue?: number;
  titleId: number;
  helpId: number;
  stringTableId: string | null;
  /** 0..1: share of used string IDs that resolve in the chosen table. */
  stringScore: number;
  variantId?: string;
  forms: Form[];
  /** Default stores declared by the form set: id → title string id. */
  defaultStores: { id: number; nameId: number }[];
  origin: Origin;
}

export interface Form {
  formId: number;
  titleId: number;
  items: FormItem[];
  /** Items of other form sets that the vendor's setup shows on this page, in page order. */
  borrowed?: BorrowedItem[];
  /** Conditions around the whole form. Missing = always available. */
  visibility?: Visibility;
  origin: Origin;
}

/** Texts, question numbers, conditions and the processor family stay those of the item's own form set. */
export interface BorrowedItem {
  /** Stands in front of `items[before]`; equal to the length of `items` = at the end. */
  before: number;
  formSetId: string;
  key: string;
  /** Why it stands here. The item itself has its own origin. */
  origin: Origin;
}

export type FormItem = SubtitleItem | TextItem | Question;

interface ItemBase {
  /** Unique in the image. Questions: `${formSetId}/q${questionId}`; others: `${formSetId}/o${offset}`. */
  key: string;
  promptId: number;
  helpId: number;
  visibility: Visibility;
  origin: Origin;
}

export interface SubtitleItem extends ItemBase { kind: 'subtitle' }
/** Static text; `textId` is the right-hand column that drivers overwrite at run time. */
export interface TextItem extends ItemBase { kind: 'text'; textId: number }

export type QuestionKind =
  | 'checkbox' | 'oneOf' | 'numeric' | 'orderedList' | 'string' | 'password'
  | 'date' | 'time' | 'action' | 'ref' | 'resetButton';

export interface Question extends ItemBase {
  kind: QuestionKind;
  questionId: number;
  storage?: { varStoreId: string; offset: number; width: 1 | 2 | 4 | 8; bitOffset?: number; bitWidth?: number };
  options?: QuestionOption[];
  /** `exact` holds the limits as decimal strings when one of them does not fit a number (64-bit). */
  range?: { min: number; max: number; step: number; exact?: { min: string; max: string; step: string } };
  /** Seconds between refreshes of a run-time value. */
  refreshSeconds?: number;
  /** Numeric display. */
  radix?: 'dec' | 'hex' | 'signed';
  /** String/password lengths, ordered-list container count. */
  minLength?: number;
  maxLength?: number;
  maxContainers?: number;
  /** Target of a ref/goto. Missing formSetId = same form set. */
  target?: { formId: number; questionId?: number; formSetGuid?: string };
  flags: { interactive: boolean; readOnly: boolean; resetRequired: boolean; reconnect?: boolean; raw: number };
  defaults: QuestionDefaults;
  validators: { kind: 'inconsistentIf' | 'noSubmitIf' | 'warningIf'; condition: Expr; messageId: number }[];
}

export interface QuestionOption {
  value: OptionValue;
  textId: number;
  isDefault?: boolean;
  isManufacturing?: boolean;
  /** SuppressIf around the option. */
  suppressIf: Expr[];
  /** Shown but not selectable while true. */
  grayOutIf?: Expr[];
}

/** Numbers up to 2^53 are plain numbers; larger 64-bit values become a decimal string. */
export type OptionValue = number | string | boolean;

export interface QuestionDefaults {
  /** Optimal / standard default after applying the lookup order in 6.6. */
  standard?: OptionValue | number[];
  failsafe?: OptionValue | number[];
  source: DefaultSource;
  /** Everything found, in lookup order, for the overlay. */
  candidates: { source: DefaultSource; cls: 'standard' | 'failsafe'; value: OptionValue | number[] }[];
  /**
   * Conditional or calculated defaults from the forms, in firmware order. The first entry of a class
   * with no true `suppressIf` counts; `expr` gives the value when `value` is missing. They stand at the
   * place of 'ifr-default' in the lookup order, so NVAR, platform and setupdata values come first.
   */
  computed?: { cls: 'standard' | 'failsafe'; value?: OptionValue | number[]; expr?: Expr; suppressIf: Expr[] }[];
}

export type DefaultSource =
  | 'nvar-stddefaults' | 'platform-defaults' | 'setupdata' | 'ifr-default' | 'ifr-option-flag'
  | 'ifr-checkbox-flag' | 'inferred-minimum' | 'none';

export interface Visibility {
  /** Raw AMI access level, and what it means. Unknown when the image has no setupdata record. */
  access?: { raw: number; shown: boolean; origin: Origin };
  suppressIf: Expr[];
  grayOutIf: Expr[];
  disableIf: Expr[];
}

/** Postfix, in firmware order. Question references resolve inside the same form set. */
export type Expr = ExprToken[];

export type ExprToken =
  | { op: 'true' | 'false' | 'zero' | 'one' | 'ones' | 'undefined' | 'version' | 'dup' | 'this' }
  | { op: 'and' | 'or' | 'not' | 'equal' | 'notEqual' | 'greaterThan' | 'greaterEqual' | 'lessThan' | 'lessEqual' }
  | { op: 'add' | 'subtract' | 'multiply' | 'divide' | 'modulo' | 'shiftLeft' | 'shiftRight' }
  | { op: 'bitwiseAnd' | 'bitwiseOr' | 'bitwiseNot' }
  | { op: 'toBoolean' | 'toUint' | 'toUpper' | 'toLower' | 'length' | 'conditional' | 'match' | 'catenate' | 'mid' }
  | { op: 'uint'; value: number | string }
  | { op: 'eqIdVal'; questionId: number; value: number }
  | { op: 'eqIdId'; questionId: number; otherId: number }
  | { op: 'eqIdValList'; questionId: number; values: number[] }
  | { op: 'questionRef1'; questionId: number }
  | { op: 'questionRef2' }
  | { op: 'questionRef3'; formSetGuid?: string; devicePathId?: number }
  | { op: 'stringRef1'; stringId: number }
  | { op: 'stringRef2' }
  | { op: 'ruleRef'; ruleId: number }
  | { op: 'security'; permissionGuid: string }
  | { op: 'get' | 'set'; varStoreId: string; offset: number; valueType: number }
  | { op: 'unknown'; opcode: number; bytes: string };

export type Tri = true | false | 'unknown';
