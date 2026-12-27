/**
 * Writes public/licences.txt: the notices of everything that ends up in the built app.
 * Run it after a dependency changes: node packages\app\tools\make-notices.ts
 * The result is kept in the repository, because third_party and .toolchain are not.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const at = (...p: string[]): string => join(root, ...p);
const text = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n/g, '\n').trim();

interface Notice { name: string; use: string; body: string }

function npm(name: string, use: string): Notice {
  const dir = at('node_modules', name);
  const { version, license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version: string; license: string };
  const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  if (!file) throw new Error(`${name} has no licence file`);
  return { name: `${name} ${version} (${license})`, use, body: text(join(dir, file)) };
}

/** Crates that are linked into ifrextractor.wasm. Build-time crates (syn, quote, ...) are not in it. */
const CRATES = ['block-buffer', 'cfg-if', 'cpufeatures', 'crypto-common', 'digest', 'generic-array', 'hex', 'memchr', 'nom', 'sha2', 'sha256', 'typenum'];

function crates(): Notice[] {
  const registry = at('.toolchain', 'cargo', 'registry', 'src');
  const source = join(registry, readdirSync(registry)[0]!);
  return CRATES.map((crate) => {
    const dir = readdirSync(source).find((d) => new RegExp(`^${crate}-\\d`).test(d));
    if (!dir) throw new Error(`crate ${crate} is not in the registry`);
    const files = readdirSync(join(source, dir)).filter((f) => /^(licen[cs]e|copying)/i.test(f));
    const mit = files.find((f) => /mit/i.test(f)) ?? files[0];
    const manifest = readFileSync(join(source, dir, 'Cargo.toml'), 'utf8');
    const licence = /^license = "([^"]+)"/m.exec(manifest)?.[1] ?? 'see below';
    return { name: `${dir} (${licence})`, use: 'Rust crate in the form extractor', body: mit ? text(join(source, dir, mit)) : `The package has no licence file. Its manifest says: ${licence}` };
  });
}

/** Libraries inside canvaskit.wasm, whose package names Skia only. Found by texts that only they contain. */
const CANVASKIT_PARTS: [name: string, files: string[]][] = [
  ['FreeType (FreeType Licence)', ['FreeType-FTL.txt']], ['HarfBuzz (Old MIT)', ['HarfBuzz-COPYING.txt']], ['ICU (Unicode Licence)', ['ICU-LICENSE.txt']],
  ['libpng (libpng licence)', ['libpng-LICENSE.txt']], ['libjpeg-turbo (IJG and BSD-3-Clause)', ['libjpeg-turbo-LICENSE.md', 'libjpeg-turbo-README.ijg.txt']],
  ['libwebp (BSD-3-Clause)', ['libwebp-COPYING.txt']], ['Wuffs (Apache-2.0)', ['Wuffs-LICENSE.txt']], ['zlib (zlib licence)', ['zlib-LICENSE.txt']],
];

/** Parts of UEFITool's own window program. The engine is built without Qt, so neither is in the app. */
function engineParts(): string {
  const all = text(at('third_party', 'UEFITool', 'THIRD-PARTY-LICENSES.txt'));
  const rule = '-'.repeat(78);
  const pieces = all.split(new RegExp(`^${rule}\\n(.+)\\n${rule}\\n`, 'm'));
  let out = pieces[0]!;
  for (let i = 1; i < pieces.length; i += 2) {
    if (/^(Qt|QHexView), in UEFITool$/.test(pieces[i]!)) continue;
    out += `${rule}\n${pieces[i]}\n${rule}\n${pieces[i + 1]}`;
  }
  if (/GNU (Lesser )?General Public/i.test(out)) throw new Error('A GPL or LGPL part of UEFITool is in the list; check whether the engine holds it.');
  return out.trim();
}

const emscripten = (...p: string[]): string => at('.toolchain', 'emscripten', 'install', 'emscripten', ...p);
const muslCopyright = [emscripten('system', 'lib', 'libc', 'musl', 'COPYRIGHT'), emscripten('system', 'lib', 'libc', 'COPYRIGHT')].find(existsSync);

const notices: Notice[] = [
  { name: 'UEFITool engine (BSD-2-Clause)', use: 'Reads volumes, files and sections. Changed and compiled to WebAssembly.', body: text(at('third_party', 'UEFITool', 'LICENSE.md')) },
  { name: 'Parts inside the UEFITool engine', use: 'Compression and other code used by it', body: engineParts() },
  { name: 'IFRExtractor-RS (BSD-2-Clause)', use: 'Form extractor for cross-checks. Changed and compiled to WebAssembly.', body: text(at('third_party', 'IFRExtractor-RS', 'LICENSE')) },
  ...crates(),
  { name: 'Emscripten (MIT or NCSA)', use: 'Runtime of the WebAssembly parts', body: text(emscripten('LICENSE')) },
  ...(muslCopyright ? [{ name: 'musl C library (MIT)', use: 'C library inside the WebAssembly parts', body: text(muslCopyright) }] : []),
  { name: 'LLVM libc++ and compiler-rt (Apache-2.0 with LLVM exception)', use: 'C++ library inside the WebAssembly parts', body: text(emscripten('system', 'lib', 'libcxx', 'LICENSE.TXT')) },
  { name: 'EDK II console font (BSD-2-Clause-Patent)', use: 'Letters of text screens. Converted to another form.', body: `Copyright (c) 2006 - 2008, Intel Corporation. All rights reserved.\n${text(at('third_party', 'edk2', 'License.txt'))}` },
  npm('canvaskit-wasm', 'Skia for WebAssembly, draws the BIOS picture'),
  ...CANVASKIT_PARTS.map(([name, files]) => ({ name, use: 'Library inside CanvasKit', body: files.map((f) => text(at('third_party', 'canvaskit-parts', f))).join('\n\n') })),
  npm('react', 'App around the picture'), npm('react-dom', 'App around the picture'), npm('scheduler', 'Used by React'),
  npm('zustand', 'State of the app'), npm('idb', 'Storage in the browser'), npm('fflate', 'Reads ZIP files'),
  npm('vite', 'Small loading helpers added by the build tool'),
];

/** Vite's file also lists the packages of the build tool, none of which are in the app. */
const vite = notices.at(-1)!;
vite.body = vite.body.split(/^# Licenses of bundled dependencies/m)[0]!.trim();

const line = '='.repeat(78);
const out = [
  'aptio-sim uses the following software. Each part keeps its own licence.',
  'Firmware, pictures, fonts and names shown in the simulator belong to their owners',
  'and come from the file the user opens. None of them are part of this app.', '',
  ...notices.map((n) => `- ${n.name}: ${n.use}`), '',
  ...notices.flatMap((n) => [line, n.name, n.use, line, '', n.body, '']),
].join('\n');
const target = fileURLToPath(new URL('../public/licences.txt', import.meta.url));
writeFileSync(target, out);
console.log(`${notices.length} notices, ${out.length} characters`);
