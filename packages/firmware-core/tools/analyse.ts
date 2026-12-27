/**
 * node packages\firmware-core\tools\analyse.ts <file> [--entry <path in ZIP>] [--json <file>] [--table]
 * Prints a short report. Private values are only counted, never printed or written.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import type { AnalysisResult } from '@aptio/contracts';
import { createUnpackEngine } from '@aptio/parser-wasm';
import { analyse } from '../src/index.ts';

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const entry = option('--entry');
const json = option('--json');
const table = args.includes('--table');
const path = args.find((a) => !a.startsWith('--'));
if (!path) {
  console.error('Usage: node analyse.ts <file> [--entry <path in ZIP>] [--json <file>] [--table]');
  process.exit(2);
}

const result = await analyse({ fileName: basename(path), bytes: new Uint8Array(readFileSync(path)), ...(entry ? { zipEntry: entry } : {}) }, await createUnpackEngine());
if ('status' in result) {
  if (result.status === 'choose') {
    console.log('Several candidates. Pass one with --entry:');
    for (const c of result.candidates) console.log(`  ${c.score.toFixed(1)}  ${c.size}  ${c.path}`);
  } else if (result.status === 'reject') {
    console.log(table ? `| ${basename(path)} | rejected: ${result.family} |` : `Rejected (${result.family}): ${result.title}. ${result.explanation}`);
  }
} else {
  if (table) printRow(result);
  else print(result);
  if (json) {
    mkdirSync(dirname(json), { recursive: true });
    writeFileSync(json, modelJson(result));
    console.log(`Model written: ${json}`);
  }
}

function printRow({ model: m, timings }: AnalysisResult): void {
  const i = m.identity;
  console.log(`| ${m.fileName} | ${i.coreVersion.value ?? '-'} | ${i.biosTag.value ?? '-'} | ${i.board.value ?? '-'} | ${i.biosVersion.value ?? '-'} (${i.biosVersion.confidence}) | ${i.biosDate.value ?? '-'} | ${i.uefiVersion.value ?? '-'} | ${i.cpuFamilies.value?.join(', ') ?? '-'} | ${m.interface.family} (${m.interface.confidence}) | ${m.level} | ${m.rootMenu.length} | ${m.counts.questions} | ${m.counts.pictures} | ${((timings.done ?? 0) / 1000).toFixed(1)} |`);
}

function print({ model: m, timings, privateData }: AnalysisResult): void {
  console.log(`${m.fileName}  level ${m.level}  sha256 ${m.sha256.slice(0, 16)}...`);
  for (const [name, v] of Object.entries(m.identity)) {
    const value = Array.isArray(v.value) ? v.value.join(', ') : v.value?.replace(/\n/g, ' / ');
    console.log(`  ${name.padEnd(15)} ${value ?? 'not found'}  [${v.value === null ? v.source : `${v.confidence}, ${v.source}`}]`);
  }
  const f = m.interface;
  console.log(`  interface       ${f.familyLabel} (${f.family}), ${f.confidence}, fidelity ${f.fidelity}, EsaFull ${f.hasEsa ? 'yes' : 'no'}`);
  for (const e of f.evidence) console.log(`                  ${e.moduleGuid} ${e.note}`);
  console.log(`  counts          ${Object.entries(m.counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  const text = (formSetId: string, formId: number): string => {
    const fs = m.formSets.find((s) => s.id === formSetId);
    const id = fs?.forms.find((x) => x.formId === formId)?.titleId ?? 0;
    const languages = m.stringTables.find((t) => t.id === fs?.stringTableId)?.languages ?? {};
    const en = Object.keys(languages).find((l) => /^en/i.test(l));
    return (en ? languages[en]![id] : undefined) ?? `form ${formId}`;
  };
  console.log(`  tabs            ${m.rootMenu.map((r) => text(r.formSetId, r.formId)).join(' | ') || 'none'}  [${m.rootMenu[0]?.origin.tag ?? '-'}]`);
  console.log(`  private values  ${privateData.length === 0 ? 'none' : [...new Set(privateData.map((p) => p.kind))].map((k) => `${k} x${privateData.filter((p) => p.kind === k).length}`).join(', ')} (not shown)`);
  console.log(`  time            ${Object.entries(timings).map(([k, v]) => `${k} ${Math.round(v)} ms`).join(', ')}`);
  const codes = new Map<string, number>();
  for (const w of m.warnings) if (w.severity !== 'info') codes.set(w.code, (codes.get(w.code) ?? 0) + 1);
  console.log(`  warnings        ${[...codes].map(([k, n]) => `${k} x${n}`).join(', ') || 'none'}`);
}

/** Typed arrays become `{"$hex": "..."}` up to 64 KB and `{"$omitted": size}` above. Private data is not part of it. */
function modelJson(r: AnalysisResult): string {
  return JSON.stringify(r.model, (_key, value: unknown) => {
    if (!(value instanceof Uint8Array)) return value;
    return value.length <= 0x10000 ? { $hex: Buffer.from(value).toString('hex') } : { $omitted: value.length };
  });
}
