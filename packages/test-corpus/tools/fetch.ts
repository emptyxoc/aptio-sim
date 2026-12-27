/**
 * Downloads corpus images from the vendors' own servers into corpus-local/<id>/.
 *   node packages/test-corpus/tools/fetch.ts [id ...]
 * Reads tools/sources.json. Asks for the size first, never runs anything, and unpacks only the
 * single firmware entry of a ZIP, by base name, into corpus-local/<id>/image/.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listZip, readZipEntry } from './zip.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CORPUS_LOCAL = join(HERE, '..', '..', '..', 'corpus-local');
const MAX_FILE = 64 * 1024 * 1024;
const MAX_TOTAL = 6 * 1024 * 1024 * 1024;

/** Official vendor hosts only. Redirects are followed by hand and checked against this list. */
const HOSTS = ['gigabyte.com', 'msi.com', 'asus.com', 'asrock.com', 'supermicro.com', 'dell.com', 'lenovo.com', 'github.com', 'githubusercontent.com', 'debian.org', 'evga.com', 'biostar.com.tw'];

export interface Source { id: string; url: string; archiveSha256?: string; entry?: string }

const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const allowed = (url: string): boolean => {
  const u = new URL(url);
  return u.protocol === 'https:' && HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
};

async function request(url: string, method: 'HEAD' | 'GET'): Promise<Response> {
  let at = url;
  for (let hop = 0; hop < 6; hop++) {
    if (!allowed(at)) throw new Error(`host not allowed: ${at}`);
    const r = await fetch(at, { method, redirect: 'manual', headers: { 'user-agent': 'curl/8' }, signal: AbortSignal.timeout(300_000) });
    const next = r.headers.get('location');
    if (r.status < 300 || r.status >= 400 || !next) return r;
    at = new URL(next, at).href;
  }
  throw new Error('too many redirects');
}

function totalOnDisk(): number {
  let n = 0;
  if (!existsSync(CORPUS_LOCAL)) return 0;
  for (const f of readdirSync(CORPUS_LOCAL, { recursive: true, withFileTypes: true })) {
    // _unpacked is derived data and changes while other tools run.
    if (f.isFile() && !f.parentPath.includes('_unpacked')) n += statSync(join(f.parentPath, f.name)).size;
  }
  return n;
}

async function fetchOne(s: Source): Promise<string> {
  const dir = join(CORPUS_LOCAL, s.id);
  const file = join(dir, decodeURIComponent(basename(new URL(s.url).pathname)));
  let bytes: Uint8Array;
  if (existsSync(file)) {
    bytes = new Uint8Array(readFileSync(file));
  } else {
    const head = await request(s.url, 'HEAD');
    const size = Number(head.headers.get('content-length') ?? 0);
    if (!head.ok) return `HTTP ${head.status}`;
    if (!size) return 'size unknown, skipped';
    if (size > MAX_FILE) return `too large: ${size}`;
    if (totalOnDisk() + size * 3 > MAX_TOTAL) return 'corpus-local would exceed 6 GB';
    const r = await request(s.url, 'GET');
    if (!r.ok) return `HTTP ${r.status}`;
    bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.length !== size) return `got ${bytes.length} of ${size} bytes`;
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, bytes);
  }
  const hash = sha256(bytes);
  if (s.archiveSha256 && s.archiveSha256 !== hash) return `HASH MISMATCH ${hash}`;
  let image = '';
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const entries = listZip(bytes).filter((e) => e.size > 0 && !/\.(exe|efi|pdf|txt|bat|sys|dll|chm)$/i.test(e.name));
    const pick = s.entry ? entries.find((e) => basename(e.name) === s.entry) : entries.reduce<(typeof entries)[number] | undefined>((a, b) => (!a || b.size > a.size ? b : a), undefined);
    if (!pick) return `entry not found; has: ${entries.map((e) => e.name).join(', ')}`;
    if (pick.size > MAX_FILE) return `entry too large: ${pick.size}`;
    const data = readZipEntry(bytes, pick);
    const name = basename(pick.name.replaceAll('\\', '/'));
    mkdirSync(join(dir, 'image'), { recursive: true });
    writeFileSync(join(dir, 'image', name), data);
    image = ` -> ${name} ${data.length} ${sha256(data)}`;
  } else if (!/\.(exe|rar|7z|deb)$/i.test(file)) {
    mkdirSync(join(dir, 'image'), { recursive: true });
    writeFileSync(join(dir, 'image', basename(file)), bytes);
  }
  return `ok ${bytes.length} ${hash}${s.archiveSha256 ? ' (hash confirmed)' : ''}${image}`;
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  const all = JSON.parse(readFileSync(join(HERE, 'sources.json'), 'utf8')) as Source[];
  const want = process.argv.slice(2);
  for (const s of all.filter((x) => want.length === 0 || want.includes(x.id))) {
    try {
      console.log(s.id, await fetchOne(s));
    } catch (e) {
      console.log(s.id, 'FAILED', (e as Error).message);
    }
  }
}
