/**
 * Runs the unpacker over the corpus and caches the facts in corpus-local/_scan/<id>.json.
 *   node packages/test-corpus/tools/scan-all.ts [--force] [--part=1/3] [id ...]
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { detect } from '@aptio/firmware-core';
import { createUnpackEngine, toFirmwareModules } from '@aptio/parser-wasm';
import { LOCAL_IMAGES, hasImage } from '../src/index.ts';
import { scanModules, type ImageScan } from './scan.ts';

export const SCAN_DIR = join(import.meta.dirname, '..', '..', '..', 'corpus-local', '_scan');

const args = process.argv.slice(2);
const force = args.includes('--force');
const part = /^--part=(\d+)\/(\d+)$/.exec(args.find((a) => a.startsWith('--part=')) ?? '--part=1/1')!;
const only = args.filter((a) => !a.startsWith('--'));

mkdirSync(SCAN_DIR, { recursive: true });
const engine = await createUnpackEngine();
const list = LOCAL_IMAGES.filter((i) => hasImage(i.id) && (only.length === 0 || only.includes(i.id)));
for (const [n, img] of list.entries()) {
  if (n % Number(part[2]) !== Number(part[1]) - 1) continue;
  const file = join(SCAN_DIR, `${img.id}.json`);
  if (!force && existsSync(file)) continue;
  const input = new Uint8Array(readFileSync(img.path));
  const t = performance.now();
  try {
    const d = detect(img.path.slice(img.path.lastIndexOf('\\') + 1), input);
    if (d.status !== 'ok') {
      writeFileSync(file, JSON.stringify({ id: img.id, size: input.length, detect: d }));
      console.log(img.id, d.status, 'family' in d ? `${d.family}: ${d.title}` : '');
      continue;
    }
    const r = engine.unpack(d.bytes, { maxMillis: 120_000 });
    const modules = toFirmwareModules(r);
    const volumes = r.nodes.filter((x) => x.type === 'volume').length;
    r.dispose();
    const scan: ImageScan = {
      size: input.length,
      sha256: createHash('sha256').update(input).digest('hex'),
      containers: d.containers.map((c) => c.kind),
      volumes,
      ...scanModules(img.id, modules),
    };
    writeFileSync(file, JSON.stringify(scan));
    console.log(img.id, modules.length, 'modules', Math.round(performance.now() - t), 'ms', scan.tse.join(' '), '|', scan.fid[0] ?? 'no FID');
  } catch (e) {
    writeFileSync(file, JSON.stringify({ id: img.id, size: input.length, error: String(e) }));
    console.log(img.id, 'ERROR', String(e));
  }
}
