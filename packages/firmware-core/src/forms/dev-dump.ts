/**
 * Development helper, not part of the app: writes the parsed forms of local fixtures as JSON.
 * Usage: node packages\firmware-core\src\forms\dev-dump.ts <fixture id> [...]
 * Output: extracted-local\forms\<fixture id>.json (git-ignored).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasFixture, loadFixture } from '@aptio/test-corpus';
import { parseFormSets } from './index.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const outDir = join(root, 'extracted-local', 'forms');
mkdirSync(outDir, { recursive: true });

for (const id of process.argv.slice(2)) {
  if (!hasFixture(id)) { console.log(`${id}: no fixture`); continue; }
  const modules = loadFixture(id);
  const started = Date.now();
  const r = parseFormSets({ modules });
  const ms = Date.now() - started;
  writeFileSync(join(outDir, `${id}.json`), JSON.stringify(r));
  const kinds: Record<string, number> = {};
  let forms = 0;
  for (const fs of r.formSets) for (const f of fs.forms) { forms++; for (const i of f.items) kinds[i.kind] = (kinds[i.kind] ?? 0) + 1; }
  console.log(JSON.stringify({ id, ms, formSets: r.formSets.length, forms, kinds, varStores: r.varStores.length, tables: r.stringTables.length, packages: r.hiiPackageCount, warnings: r.warnings.length }));
}
