/**
 * Golden summaries and the phase 1 pass table, through the product's own analyse().
 *   node packages/test-corpus/tools/golden.ts [--write] [--table] [--part=1/3] [id ...]
 * Default: compare with golden/<id>.json and exit with 1 on any difference.
 * --write stores the current result, --table prints the pass table against manifest.json.
 * Golden files hold counts, hashes, GUIDs and titles of form sets and tabs, no other vendor text.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { analyse, detect, primaryLanguage } from '@aptio/firmware-core';
import type { FirmwareModel } from '@aptio/contracts';
import { createUnpackEngine } from '@aptio/parser-wasm';
import { LOCAL_IMAGES, hasImage, loadManifest, type ManifestImage } from '../src/index.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const GOLDEN_DIR = join(import.meta.dirname, '..', 'golden');

export interface Golden {
  id: string;
  outcome: 'ok' | 'reject' | 'choose' | 'error';
  reject?: string;
  error?: string;
  containers?: string[];
  level?: number;
  identity?: Record<string, unknown>;
  family?: string;
  fidelity?: string;
  hasEsa?: boolean;
  counts?: FirmwareModel['counts'];
  /** Sorted distinct file GUIDs. */
  moduleGuids?: { count: number; sha1: string };
  formSets?: string[];
  rootMenu?: string[];
  variants?: string[];
  /** Picture data by hash, so a changed decoder shows. */
  pictures?: string;
  warnings?: Record<string, number>;
}

const digest = (s: string): string => createHash('sha1').update(s).digest('hex');
type Engine = Awaited<ReturnType<typeof createUnpackEngine>>;

export async function summarise(id: string, fileName: string, bytes: Uint8Array, engine: Engine): Promise<Golden> {
  const a = await analyse({ fileName, bytes, limits: { maxMillis: 120_000 } }, engine);
  if ('status' in a) return a.status === 'reject' ? { id, outcome: 'reject', reject: a.family } : { id, outcome: a.status === 'choose' ? 'choose' : 'error' };
  const m = a.model;
  const d = detect(fileName, bytes);
  const guids = [...new Set(a.tree.filter((n) => n.type === 'file' && n.guid && n.subtype !== 'Pad').map((n) => n.guid!))].sort();
  const tables = new Map(m.stringTables.map((t) => [t.id, t]));
  const title = (tableId: string | null, textId: number): string => {
    const t = tableId ? tables.get(tableId) : undefined;
    const lang = t ? primaryLanguage(t) : undefined;
    return (t && lang && t.languages[lang]?.[textId]?.trim()) || '(no title)';
  };
  const warnings: Record<string, number> = {};
  for (const w of m.warnings) warnings[w.code] = (warnings[w.code] ?? 0) + 1;
  const i = m.identity;
  return {
    id, outcome: 'ok',
    containers: d.status === 'ok' ? d.containers.map((c) => c.kind) : [],
    level: m.level,
    identity: {
      coreVersion: i.coreVersion.value, projectVersion: i.projectVersion.value, biosTag: i.biosTag.value, buildTime: i.buildTime.value,
      biosVersion: i.biosVersion.value, biosDate: i.biosDate.value, manufacturer: i.manufacturer.value, board: i.board.value,
      chipset: i.chipset.value, cpuFamilies: i.cpuFamilies.value, uefiVersion: i.uefiVersion.value,
    },
    family: m.interface.family, fidelity: m.interface.fidelity, hasEsa: m.interface.hasEsa,
    counts: m.counts,
    moduleGuids: { count: guids.length, sha1: digest(guids.join('\n')) },
    formSets: m.formSets.map((s) => `${s.guid} ${title(s.stringTableId, s.titleId)}`).sort(),
    rootMenu: m.rootMenu.map((r) => {
      const s = m.formSets.find((x) => x.id === r.formSetId);
      const f = s?.forms.find((x) => x.formId === r.formId);
      return s ? title(s.stringTableId, f?.titleId ?? s.titleId) : '(form set missing)';
    }),
    variants: m.variants.map((v) => v.label),
    pictures: digest(m.resources.pictures.map((p) => JSON.stringify(p, (k, v) => (v instanceof Uint8Array ? createHash('sha1').update(v).digest('hex') : v))).join('\n')),
    warnings,
  };
}

export interface Check {
  image: string; level: boolean; container: boolean; core: boolean; tag: boolean; family: boolean;
  /** Null when the vendor's version is not in the manifest or the firmware does not say it. */
  version: boolean | null;
  reject?: boolean; got: number; note: string;
}

export function check(m: ManifestImage, g: Golden): Check {
  const c: Check = { image: m.id, level: false, container: false, core: false, tag: false, family: false, version: null, got: g.level ?? 0, note: '' };
  if (m.expect.outcome === 'reject') {
    c.reject = g.outcome === 'reject' && g.reject === m.expect.family.value;
    c.note = g.outcome === 'reject' ? `rejected as ${g.reject}` : g.outcome;
    return c;
  }
  if (g.outcome !== 'ok') { c.note = g.error ?? g.reject ?? g.outcome; return c; }
  const e = m.expect;
  const id = g.identity!;
  c.level = g.level! >= e.minLevel;
  c.container = JSON.stringify(g.containers) === JSON.stringify(e.containers.value);
  c.core = id['coreVersion'] === e.coreVersion.value;
  c.tag = id['biosTag'] === e.biosTag.value;
  c.family = g.family === e.family.value;
  if (e.biosVersion && id['biosVersion']) c.version = id['biosVersion'] === e.biosVersion.value;
  const wrong: string[] = [];
  if (!c.family) wrong.push(`family ${g.family}, expected ${e.family.value}`);
  if (!c.container) wrong.push(`containers ${g.containers!.join('>')}`);
  if (!c.core) wrong.push(`core ${String(id['coreVersion'])}`);
  if (!c.tag) wrong.push(`tag ${String(id['biosTag'])}`);
  if (c.version === false) wrong.push(`BIOS version ${String(id['biosVersion'])}, vendor says ${e.biosVersion!.value}`);
  c.note = wrong.join('; ');
  return c;
}

/** Files that must be refused, beside the AMIBIOS 8 image in the manifest. */
function rejectCases(): { name: string; bytes: Uint8Array; want: string[] }[] {
  const random = new Uint8Array(8 * 1024 * 1024);
  let x = 0x2545f491;
  for (let i = 0; i < random.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; random[i] = x & 0xff; }
  const cases = [
    { name: '8 MB of random data', bytes: random, want: ['not-firmware', 'encrypted'] },
    { name: 'empty file', bytes: new Uint8Array(0), want: ['not-firmware', 'damaged'] },
    { name: 'text file', bytes: new TextEncoder().encode('This is not a BIOS.\n'.repeat(5000)), want: ['not-firmware'] },
  ];
  const cut = LOCAL_IMAGES.find((i) => i.id === 'gb-x870-elite-f13g')!;
  if (hasImage(cut.id)) cases.push({ name: 'first 3 MB of a real image', bytes: new Uint8Array(readFileSync(cut.path).subarray(0, 3 << 20)), want: ['damaged', 'not-firmware'] });
  const ovmf = join(ROOT, 'corpus-local', 'ovmf-debian-202502', 'image', 'OVMF_CODE_4M.fd');
  if (existsSync(ovmf)) cases.push({ name: 'OVMF (EDK II, not AMI)', bytes: new Uint8Array(readFileSync(ovmf)), want: ['apple-or-other-uefi'] });
  return cases;
}

/** The vendor's ZIP must lead to the same flash image as the unpacked file. */
function zipCheck(path: string): string {
  const folder = dirname(dirname(path));
  if (basename(dirname(path)) !== 'image') return '-';
  const zip = readdirSync(folder).find((f) => /\.zip$/i.test(f));
  if (!zip) return '-';
  const bytes = new Uint8Array(readFileSync(join(folder, zip)));
  let a = detect(zip, bytes);
  let chosen = '';
  if (a.status === 'choose') {
    const want = a.candidates.find((c) => basename(c.path) === basename(path));
    if (!want) return 'FAIL: image not offered';
    chosen = ' (after choosing)';
    a = detect(zip, bytes, want.path);
  }
  const b = detect(basename(path), new Uint8Array(readFileSync(path)));
  return a.status === 'ok' && b.status === 'ok' && Buffer.compare(a.bytes, b.bytes) === 0 ? `ok${chosen}` : `FAIL: ${a.status}`;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const only = args.filter((a) => !a.startsWith('--'));
  const part = /^--part=(\d+)\/(\d+)$/.exec(args.find((a) => a.startsWith('--part=')) ?? '--part=1/1')!;
  const engine = await createUnpackEngine();
  const table = args.includes('--table');
  const write = args.includes('--write');
  let differ = 0;
  let n = 0;
  if (write) mkdirSync(GOLDEN_DIR, { recursive: true });
  const ok = (b: boolean | null): string => (b === null ? '-' : b ? 'ok' : 'FAIL');
  const images = loadManifest().images.filter((m) => hasImage(m.id) && (only.length === 0 || only.includes(m.id)));
  for (const [at, m] of images.entries()) {
    if (at % Number(part[2]) !== Number(part[1]) - 1) continue;
    n++;
    const path = LOCAL_IMAGES.find((i) => i.id === m.id)!.path;
    const from = performance.now();
    let g: Golden;
    try {
      g = await summarise(m.id, basename(path), new Uint8Array(readFileSync(path)), engine);
    } catch (e) {
      g = { id: m.id, outcome: 'error', error: String(e) };
    }
    const ms = Math.round(performance.now() - from);
    const file = join(GOLDEN_DIR, `${m.id}.json`);
    if (write) writeFileSync(file, `${JSON.stringify(g, null, 1)}\n`);
    if (table) {
      const c = check(m, g);
      console.log(c.reject !== undefined
        ? `| ${m.id} | reject: ${ok(c.reject)} | | | | | | | ${c.note} |`
        : `| ${m.id} | ${ok(c.level)} (${c.got}) | ${ok(c.container)} | ${ok(c.core)} | ${ok(c.tag)} | ${ok(c.family)} | ${ok(c.version)} | ${zipCheck(path)} | ${(ms / 1000).toFixed(1)} s${c.note ? `. ${c.note}` : ''} |`);
    } else if (!write) {
      const old = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : null;
      const now = JSON.parse(JSON.stringify(g)) as Record<string, unknown>;
      const keys = old ? [...new Set([...Object.keys(old), ...Object.keys(now)])].filter((k) => JSON.stringify(old[k]) !== JSON.stringify(now[k])) : ['no golden file'];
      if (keys.length > 0) { differ++; console.log(`${m.id}: DIFFERENT ${keys.join(', ')}`); }
    }
  }
  if (table && part[1] === '1' && only.length === 0) {
    for (const r of rejectCases()) {
      let got: string;
      try {
        const a = await analyse({ fileName: 'test.bin', bytes: r.bytes }, engine);
        got = 'status' in a ? (a.status === 'reject' ? `${a.family}: ${a.title}` : a.status) : `accepted, level ${a.model.level}`;
      } catch (e) { got = `exception ${String(e)}`; }
      console.log(`| ${r.name} | reject: ${ok(r.want.some((w) => got.startsWith(`${w}:`)))} | | | | | | | ${got} |`);
    }
  }
  if (!table) console.log(`${n} images, ${write ? 'written' : `${differ} different`}`);
  if (differ > 0) process.exitCode = 1;
}
