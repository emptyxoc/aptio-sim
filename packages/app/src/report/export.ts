import type { AnalysisResult, FormItem, FormSet } from '@aptio/contracts';
import type { FileInfo, Flow } from '../state/flow.ts';
import { choosePack } from '../adapters/packs.ts';
import { textOf } from './contents.ts';
import { fidelityOf } from './fidelity.ts';
import { applyOverrides, identityRows, languagesOf, preferredLanguage } from './identity.ts';
import { safeJson } from './private.ts';

export interface AppInfo { version: string; now: Date }

/** The analysis does not know the packs, so its own fidelity value is replaced by the label for the pack the app picks. */
function shownInterface(result: AnalysisResult, overrides: Record<string, string>): object {
  const model = applyOverrides(result.model, overrides);
  const pack = choosePack(model, null);
  return { ...model.interface, fidelity: fidelityOf(pack, model.interface, model.identity), shownWith: pack.id };
}

/** Complete report as JSON. Private values, pictures and other binary data are left out. */
export function reportJson(file: FileInfo, result: AnalysisResult, overrides: Record<string, string>, app: AppInfo): string {
  const { model } = result;
  const languages = languagesOf(model);
  const language = preferredLanguage(languages);
  const item = (fs: FormSet, i: FormItem): unknown => ({
    prompt: textOf(model, fs, i.promptId, language), help: textOf(model, fs, i.helpId, language), ...i,
    ...('options' in i && i.options ? { options: i.options.map((o) => ({ text: textOf(model, fs, o.textId, language), ...o })) } : {}),
  });
  return safeJson({
    format: 'aptio-sim-report', version: 1, app: app.version, createdAt: app.now.toISOString(),
    file: { name: file.name, size: file.size, sha256: model.sha256 },
    note: result.privateData.length > 0 ? `${result.privateData.length} values that can identify a computer were left out.` : undefined,
    level: model.level,
    identity: identityRows(model.identity, overrides).map(({ id, value, confidence, source, origin, overridden, found }) => ({ id, value, confidence, source, origin, ...(overridden ? { enteredByUser: true, found } : {}) })),
    interface: shownInterface(result, overrides),
    counts: model.counts,
    variants: model.variants,
    languages,
    themes: model.resources.themes,
    rootMenu: model.rootMenu.map((entry) => {
      const fs = model.formSets.find((f) => f.id === entry.formSetId);
      const form = fs?.forms.find((f) => f.formId === entry.formId);
      return { title: fs && form ? textOf(model, fs, form.titleId, language) : null, ...entry };
    }),
    varStores: model.varStores,
    formSets: model.formSets.map((fs) => ({
      title: textOf(model, fs, fs.titleId, language), ...fs,
      forms: fs.forms.map((form) => ({ title: textOf(model, fs, form.titleId, language), ...form, items: form.items.map((i) => item(fs, i)) })),
    })),
    resources: {
      packs: model.resources.packs,
      pictures: model.resources.pictures.map(({ bytes, ...p }) => ({ ...p, size: bytes.byteLength })),
      fonts: model.resources.fonts.map(({ bytes, ...f }) => ({ ...f, size: bytes.byteLength })),
      colours: model.resources.colours.length,
      geometry: model.resources.geometry.length,
    },
    warnings: model.warnings,
    tree: result.tree,
    timings: result.timings,
  }, result.privateData, 1);
}

export interface LoggedFault { at: string; code: string; message: string }

/**
 * Error report the user can look at and send by hand. It names no file and holds no hash, serial
 * number or firmware content, only counts, codes and the app's own messages.
 */
export function errorReportJson(flow: Flow, faults: LoggedFault[], app: AppInfo, browser: { userAgent: string; screen: string; storage: boolean }): string {
  const result = 'result' in flow ? flow.result : null;
  const file = 'file' in flow ? flow.file : null;
  return safeJson({
    format: 'aptio-sim-error-report', version: 1, app: app.version, createdAt: app.now.toISOString(),
    browser, step: flow.step,
    file: file ? { extension: /\.[^.\\/]{1,8}$/.exec(file.name)?.[0] ?? '', size: file.size } : null,
    ...(flow.step === 'working' ? { stage: flow.stage, reached: flow.reached } : {}),
    ...(flow.step === 'failed' ? { code: flow.code, message: flow.message } : {}),
    ...(flow.step === 'rejected' ? { family: flow.family } : {}),
    analysis: result ? {
      level: result.model.level, interface: { vendor: result.model.interface.vendor, family: result.model.interface.family },
      counts: result.model.counts, timings: result.timings,
      warnings: countCodes(result.model.warnings.map((w) => w.code)),
      privateValuesFound: result.privateData.length,
    } : null,
    faults,
  }, result?.privateData ?? [], 1);
}

const countCodes = (codes: string[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const c of codes) out[c] = (out[c] ?? 0) + 1;
  return out;
};

/** Offers text as a file. The browser saves it; nothing is sent. */
export function saveFile(name: string, content: string | Blob, type = 'application/json'): void {
  const url = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type }) : content);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const safeFileName = (text: string): string => text.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'aptio-sim';
