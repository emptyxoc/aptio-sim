// Builds wasm/uefitool.wasm. Called by build.ps1, which sets the toolchain paths.
// Usage: node build-uefitool.mjs <UEFITool copy with patches applied> <object folder> <output file>
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [source, objects, output] = process.argv.slice(2);
const native = join(dirname(fileURLToPath(import.meta.url)), '..', 'native');
const emcc = join(process.env.APTIO_EMSCRIPTEN ?? '', 'emcc.exe');
const JOBS = Number(process.env.APTIO_JOBS ?? 8);

const common = join(source, 'common');
const list = readFileSync(join(common, 'sources.cmake'), 'utf8');
const block = /SET\(COMMON_SOURCES([\s\S]*?)\n\)/.exec(list);
if (!block) throw new Error('COMMON_SOURCES not found');
const files = block[1].split(/\s+/).filter(Boolean).map((f) => join(common, f));
files.push(join(native, 'unpack.cpp'));

const shared = ['-O2', '-DNDEBUG', '-I', native, '-I', common, '-Wno-deprecated-declarations'];
const cxx = ['-std=c++17', '-fno-exceptions', '-fno-rtti'];

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(emcc, args, { stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`emcc failed (${code}): ${args.at(-1)}`))));
  });
}

mkdirSync(objects, { recursive: true });
const jobs = files.map((file) => {
  const inNative = file.startsWith(native);
  const name = (inNative ? 'glue_unpack' : file.slice(common.length + 1)).replace(/[\\/.]/g, '_') + '.o';
  return { file, object: join(objects, name) };
});
const queue = jobs.filter(({ file, object }) => !existsSync(object) || statSync(object).mtimeMs < statSync(file).mtimeMs || process.env.APTIO_REBUILD);
console.log(`${queue.length} of ${jobs.length} files to compile`);
const failures = [];
await Promise.all(Array.from({ length: JOBS }, async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const args = [...shared, ...(job.file.endsWith('.cpp') ? cxx : []), '-c', '-o', job.object, job.file];
    try { await run(args); } catch (e) { failures.push(String(e)); }
  }
}));
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }

const response = join(objects, 'link.rsp');
writeFileSync(response, jobs.map((j) => `"${j.object.replaceAll('\\', '/')}"`).join('\n'));
await run([
  '-O2', '-fno-exceptions', '-fno-rtti', '--no-entry', '-sDEFAULT_TO_CXX=1',
  '-sSTANDALONE_WASM=1', '-sSTACK_SIZE=8MB', '-sALLOW_MEMORY_GROWTH=1', '-sMAXIMUM_MEMORY=2GB', '-sINITIAL_MEMORY=32MB',
  '-sIMPORTED_MEMORY=1',
  `@${response}`, '-o', output,
]);
console.log(`${output}: ${statSync(output).size} bytes`);
