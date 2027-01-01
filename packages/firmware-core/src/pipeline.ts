import { DEFAULT_LIMITS, EMPTY_RESOURCES, FirmwareError } from '@aptio/contracts';
import type {
  AnalysisResult, AnalysisStage, DetectResult, FirmwareIdentity, FirmwareImage, FirmwareModel, FirmwareModule, InterfaceInfo,
  InterfaceResources, Limits, Sourced, StringTable, UnpackEngine, UnpackResult, Warning, WorkerRequest, WorkerResponse,
} from '@aptio/contracts';
import { extractResources as readResources } from '@aptio/interface-assets';
import { toFirmwareModules } from '@aptio/parser-wasm';
import { applyAmiData } from './ami/index.ts';
import { readAmibios8 } from './amibios8/index.ts';
import { findDriverFlags } from './ami/driver-flags.ts';
import { findDriverLines } from './ami/driver-lines.ts';
import { withTwinPages } from './ami/msi.ts';
import { withoutStockPages } from './ami/stock.ts';
import type { AmiResult } from './ami/index.ts';
import { mb } from './containers/bytes.ts';
import { detect } from './containers/detect.ts';
import { buildImage } from './containers/image.ts';
import { sha256 } from './containers/sha256.ts';
import { parseFormSets } from './forms/index.ts';
import type { ParsedForms } from './forms/index.ts';
import { identify, identifyInterface, isAptio } from './identify/index.ts';
import { findPrivateData } from './privacy/index.ts';

export interface AnalyseInput {
  fileName: string;
  bytes: Uint8Array | ArrayBuffer;
  /** Path from an earlier `choose` answer. */
  zipEntry?: string;
  limits?: Partial<Limits>;
}

export interface AnalyseDeps {
  /** From `createUnpackEngine()`. */
  engine: UnpackEngine;
  /** Replaceable for tests. */
  toModules?: (result: UnpackResult) => FirmwareModule[];
  extractResources?: (image: FirmwareImage, info: InterfaceInfo) => InterfaceResources;
}

export type AnalyseProgress = (stage: AnalysisStage, detail?: string) => void;

/**
 * File in, model out. Every step after unpacking may fail on its own: the level drops, a warning says why, and the
 * rest continues. The result is a `DetectResult` when there is nothing to analyse or the user has to choose.
 */
export async function analyse(input: AnalyseInput, deps: AnalyseDeps | UnpackEngine, onProgress: AnalyseProgress = () => {}): Promise<AnalysisResult | DetectResult> {
  const { engine, toModules = toFirmwareModules, extractResources = readResources }: AnalyseDeps = 'engine' in deps ? deps : { engine: deps };
  const limits: Limits = { ...DEFAULT_LIMITS, ...input.limits };
  const bytes = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(input.bytes);
  const started = performance.now();
  const timings: AnalysisResult['timings'] = {};
  const warnings: Warning[] = [];
  const time = <T>(stage: AnalysisStage, run: () => T): T => {
    const from = performance.now();
    try { return run(); } finally { timings[stage] = (timings[stage] ?? 0) + performance.now() - from; }
  };
  /** One isolated step. */
  const step = <T>(stage: AnalysisStage, what: string, run: () => T, fallback: T): T => {
    if (performance.now() - started > limits.maxMillis) {
      warnings.push({ code: 'time-limit', severity: 'error', message: `${what} was left out: the analysis took too long.` });
      return fallback;
    }
    return time(stage, () => {
      try { return run(); } catch (err) {
        warnings.push({ code: err instanceof FirmwareError ? err.code : `${stage}-failed`, severity: 'error', message: `${what} failed: ${messageOf(err)}` });
        return fallback;
      }
    });
  };

  onProgress('detect');
  const file = time('detect', () => detect(input.fileName, bytes, input.zipEntry, limits));
  if (file.status !== 'ok') return file;

  onProgress('unpack', mb(file.bytes.length));
  if (file.containers.some((c) => c.kind === 'amibios8')) {
    try {
      const { model, tree } = readAmibios8(file.bytes, file.fileName, await sha256(file.bytes), limits);
      model.warnings.unshift(...file.warnings);
      timings.done = performance.now() - started;
      onProgress('done');
      return { model, tree, privateData: [], timings };
    } catch (err) {
      return { status: 'reject', family: 'amibios8', title: 'AMIBIOS 8', explanation: `The file holds AMIBIOS 8, but its setup cannot be read. ${messageOf(err)}` };
    }
  }
  let image: FirmwareImage;
  const unpackFrom = performance.now();
  try {
    const result = engine.unpack(file.bytes, { ...limits, maxMillis: Math.max(1000, limits.maxMillis - (unpackFrom - started)) });
    try {
      image = buildImage({
        fileName: file.fileName, sha256: await sha256(file.bytes), bytes: file.bytes, containers: file.containers,
        modules: toModules(result), nodes: result.nodes, messages: result.messages, warnings: file.warnings,
      });
    } finally {
      result.dispose();
    }
  } catch (err) {
    return unpackRejection(err);
  }
  timings.unpack = performance.now() - unpackFrom;
  if (image.modules.length === 0) {
    return { status: 'reject', family: 'damaged', title: 'No firmware modules', explanation: 'The file looks like firmware, but holds no readable modules. It is damaged, encrypted, or only a part of a BIOS.' };
  }
  if (!isAptio(image)) {
    return {
      status: 'reject', family: 'apple-or-other-uefi', title: 'UEFI firmware from another vendor',
      explanation: 'The file holds UEFI firmware, but no part of AMI Aptio. This app reads AMI Aptio setups only.',
    };
  }

  onProgress('identify');
  const { identity, interface: info } = step('identify', 'Identification', () => identify(image), {
    identity: emptyIdentity(), interface: identifyInterface({ modules: [] }, null, null),
  });

  onProgress('forms', `${image.modules.length} modules`);
  const noForms: ParsedForms = {
    formSets: [], varStores: [], stringTables: [], hiiPackageCount: 0, warnings: [],
    extras: undefined as unknown as ParsedForms['extras'],
  };
  const forms = step('forms', 'Reading the setup forms', () => parseFormSets(image), noForms);

  onProgress('menus', `${forms.formSets.length} form sets`);
  const ami: AmiResult | null = step('menus', 'Reading the AMI menu data', () => applyAmiData(image, forms), null);

  onProgress('defaults');
  const privateData = step('defaults', 'The search for private data', () => findPrivateData(image), []);

  onProgress('resources');
  const resources = step('resources', 'Reading the pictures and fonts', () => extractResources(image, info), { ...EMPTY_RESOURCES });

  const memoryType = step('identify', 'The memory type', () => memoryTypeOf(forms.stringTables), null);
  if (memoryType) identity.memoryType = memoryType;

  const driverLines = info.vendor === 'asus' || info.vendor === 'msi' ? step('resources', 'Reading the lines of the setup driver', () => findDriverLines(image.modules), []) : [];

  const formSets = ami?.formSets ?? forms.formSets;
  const driverFlags = step('menus', 'Reading the processor table of the overclocking driver', () => findDriverFlags(image.modules, formSets, forms.varStores), []);
  const all = [...image.warnings, ...warnings, ...forms.warnings, ...(ami?.warnings ?? [])];
  const level = decideLevel(formSets, ami, all);
  let formCount = 0;
  let questions = 0;
  for (const fs of formSets) {
    formCount += fs.forms.length;
    for (const f of fs.forms) for (const item of f.items) if (item.kind !== 'subtitle' && item.kind !== 'text') questions++;
  }
  const model: FirmwareModel = {
    schemaVersion: 1,
    sha256: image.sha256,
    fileName: image.fileName,
    level,
    identity,
    interface: info,
    variants: ami?.variants ?? [],
    rootMenu: info.family === 'msi-gse' ? withTwinPages(ami?.rootMenu ?? [], formSets, forms.stringTables) : withoutStockPages(ami?.rootMenu ?? [], formSets, forms.stringTables),
    formSets,
    varStores: ami?.varStores ?? forms.varStores,
    stringTables: forms.stringTables,
    resources,
    ...(driverLines.length > 0 ? { driverLines } : {}),
    ...(driverFlags.length > 0 ? { driverFlags } : {}),
    counts: {
      ...image.counts, hiiPackages: forms.hiiPackageCount, formSets: formSets.length, forms: formCount, questions,
      pictures: resources.pictures.length, fonts: resources.fonts.length,
    },
    warnings: all,
  };
  timings.done = performance.now() - started;
  onProgress('done');
  return { model, tree: image.nodes, privateData, timings };
}

/** `analyse` in the message format of the worker contract. */
export async function analyseRequest(request: WorkerRequest, deps: AnalyseDeps | UnpackEngine, report: (r: WorkerResponse) => void = () => {}): Promise<WorkerResponse> {
  const { jobId } = request;
  const answer = await analyse(request, deps, (stage, detail) => report({ type: 'progress', jobId, stage, ...(detail ? { detail } : {}) }));
  if (!('status' in answer)) return { type: 'result', jobId, result: answer };
  if (answer.status === 'choose') return { type: 'choose', jobId, candidates: answer.candidates };
  if (answer.status === 'reject') return { type: 'rejected', jobId, family: answer.family, title: answer.title, explanation: answer.explanation };
  throw new FirmwareError('internal', 'The analysis ended without a result.');
}

/** Rule R2. Never higher than the data that was really read. */
function decideLevel(formSets: FirmwareModel['formSets'], ami: AmiResult | null, warnings: Warning[]): 1 | 2 | 3 {
  let questions = 0;
  let withDefault = 0;
  for (const fs of formSets) for (const f of fs.forms) for (const item of f.items) {
    if (item.kind === 'subtitle' || item.kind === 'text' || !item.storage) continue;
    questions++;
    if (item.defaults.source !== 'none' && item.defaults.source !== 'inferred-minimum') withDefault++;
  }
  const note = (message: string): void => { warnings.push({ code: 'level', severity: 'warn', message }); };
  if (questions === 0) {
    note('No setup forms were found. Only the analysis report is available.');
    return 1;
  }
  if (!ami || ami.level < 3) {
    note('No complete AMI menu data was found. Tabs are derived from the forms, and which items the board shows is unknown.');
    return 2;
  }
  if (withDefault * 2 < questions) {
    note('Most settings have no default value in the firmware.');
    return 2;
  }
  return 3;
}

function unpackRejection(err: unknown): DetectResult {
  const code = err instanceof FirmwareError ? err.code : 'unpack-failed';
  if (code === 'timeout' || code === 'output-limit' || code === 'memory-limit' || code === 'too-large' || code === 'too-deep') {
    return { status: 'reject', family: 'too-large', title: 'File exceeds the limits', explanation: messageOf(err) };
  }
  return { status: 'reject', family: 'damaged', title: 'File cannot be unpacked', explanation: `The file looks like firmware, but unpacking stopped. ${messageOf(err)}` };
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** ASRock lists "DDR4-3200" and so on for the kind of memory the board has. Images for both kinds of board list both. */
function memoryTypeOf(tables: readonly StringTable[]): FirmwareIdentity['memoryType'] | null {
  const found = new Map<'DDR3' | 'DDR4' | 'DDR5', number>();
  for (const table of tables) {
    for (const text of Object.values(table.languages['en-US'] ?? {})) {
      const kind = /^(DDR[345])-\d{3,5}$/.exec(text.trim())?.[1] as 'DDR3' | 'DDR4' | 'DDR5' | undefined;
      if (kind) found.set(kind, (found.get(kind) ?? 0) + 1);
    }
  }
  const [only, ...others] = found;
  return only && others.length === 0 && only[1] >= 10 ? { value: only[0], confidence: 'high', origin: { tag: 'extracted' }, source: 'Memory speeds on offer' } : null;
}

function emptyIdentity(): FirmwareIdentity {
  const none = <T>(): Sourced<T> => ({ value: null, confidence: 'low', origin: { tag: 'extracted' }, source: 'Not read' });
  return {
    coreVersion: none(), projectVersion: none(), biosTag: none(), buildTime: none(), signOn: none(), biosVersion: none(), biosDate: none(),
    manufacturer: none(), board: none(), chipset: none(), cpuFamilies: none(), uefiVersion: none(),
  };
}
