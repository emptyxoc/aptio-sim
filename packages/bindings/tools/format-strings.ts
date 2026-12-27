/**
 * Development helper: prints the strings next to a text in the modules of an image.
 * Used to read the printf formats that the setup drivers use for run-time rows.
 * Usage: node packages/bindings/tools/format-strings.ts <local image or fixture id> <regular expression> [context] [--ascii]
 */
import { readFileSync } from 'node:fs';
import type { FirmwareModule } from '@aptio/contracts';
import { detect } from '@aptio/firmware-core';
import { createUnpackEngine, toFirmwareModules } from '@aptio/parser-wasm';
import { hasFixture, hasImage, loadFixture, LOCAL_IMAGES } from '@aptio/test-corpus';

const args = process.argv.slice(2);
const ascii = args.includes('--ascii');
const [id = '', pattern = 'RPM', around = '3'] = args.filter((a) => a !== '--ascii');
const wanted = new RegExp(pattern, 'i');
const context = Number(around);

async function modules(): Promise<readonly FirmwareModule[]> {
  const image = LOCAL_IMAGES.find((i) => i.id === id);
  if (!image || !hasImage(id)) {
    if (hasFixture(id)) return loadFixture(id);
    throw new Error(`No image or fixture ${id}`);
  }
  const file = detect(image.path.split('\\').pop()!, readFileSync(image.path));
  if (file.status !== 'ok') throw new Error(`${id} is not readable`);
  const result = (await createUnpackEngine()).unpack(file.bytes);
  try { return toFirmwareModules(result); } finally { result.dispose(); }
}

function strings(d: Uint8Array): string[] {
  const out: string[] = [];
  const width = ascii ? 1 : 2;
  for (let start = 0; start < width; start++) {
    let run = '';
    for (let i = start; i + width <= d.length; i += width) {
      const c = ascii ? d[i]! : d[i]! | (d[i + 1]! << 8);
      if ((c >= 0x20 && c < 0x7f) || (!ascii && (c === 0xb0 || c === 0x2103 || c === 0x2109 || c === 0x1b))) { run += String.fromCharCode(c); continue; }
      if (c === 0 && run.length >= 2) out.push(run);
      run = '';
    }
  }
  return out;
}

const seen = new Set<string>();
for (const m of await modules()) {
  for (const s of m.sections) {
    if (s.kind !== 'pe32' && s.kind !== 'te') continue;
    const all = strings(s.data);
    all.forEach((text, i) => {
      if (text.length > 80 || !wanted.test(text)) return;
      const line = `${m.name ?? m.guid.slice(0, 8)}: ${all.slice(Math.max(0, i - context), i + context + 1).map((x) => JSON.stringify(x.slice(0, 50))).join(' ')}`;
      if (!seen.has(line)) { seen.add(line); console.log(line); }
    });
  }
}
