/** node analyse-corpus.ts [id pattern] : one table row per local image. `--models` also writes extracted-local\models\<id>.json. */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LOCAL_IMAGES } from '@aptio/test-corpus';

const pattern = new RegExp(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '.');
const models = process.argv.includes('--models');
const tool = fileURLToPath(new URL('./analyse.ts', import.meta.url));
const out = fileURLToPath(new URL('../../../extracted-local/models/', import.meta.url));
for (const image of LOCAL_IMAGES) {
  if (!pattern.test(image.id)) continue;
  if (!existsSync(image.path)) { console.log(`| ${image.id} | file is absent |`); continue; }
  // One process per image, so that one failure cannot stop the rest.
  const run = spawnSync(process.execPath, [tool, image.path, '--table', ...(models ? ['--json', `${out}${image.id}.json`] : [])], { encoding: 'utf8' });
  console.log(`${image.id} ${run.stdout.split('\n')[0]}${run.status === 0 ? '' : ` FAILED ${run.stderr.slice(0, 400)}`}`);
}
