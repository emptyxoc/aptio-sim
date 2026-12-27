import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * How an expected value was obtained. Only 'hand' and 'vendor' are independent of this project's
 * code: 'hand' was typed from a dump of the raw bytes, 'vendor' comes from the vendor's page or
 * file name. 'tool' only guards against changes.
 */
export type How = 'hand' | 'vendor' | 'tool';
export interface Expected<T> { value: T; how: How }

export interface ManifestImage {
  id: string;
  vendor: 'asus' | 'gigabyte' | 'asrock' | 'msi' | 'other';
  board: string;
  file: { name: string; size: number; sha256: string };
  source: {
    /** Direct file URL on the vendor's server, or null for a local-only file. */
    url: string | null;
    productPage?: string;
    obtained: 'download' | 'owner';
    archiveSha256?: string;
    /** Second source that lists the same archive hash. */
    hashConfirmedBy?: string;
  };
  modified?: boolean;
  expect: ExpectOk | ExpectReject;
}

export interface ExpectOk {
  outcome: 'ok';
  /** ContainerInfo kinds, outermost first. */
  containers: Expected<string[]>;
  coreVersion: Expected<string>;
  projectVersion: Expected<string>;
  biosTag: Expected<string>;
  /** Build date in the firmware ID, YYYY-MM-DD. */
  buildDate: Expected<string>;
  biosVersion?: Expected<string>;
  /** Interface set from docs/census.md, for example 'GB-3'. */
  interfaceSet: Expected<string>;
  /** InterfaceInfo.family. */
  family: Expected<string>;
  minLevel: 1 | 2 | 3;
}

export interface ExpectReject { outcome: 'reject'; family: Expected<string> }

export interface Manifest { version: 1; images: ManifestImage[] }

export const MANIFEST_PATH = join(import.meta.dirname, '..', 'manifest.json');

const HOW = new Set(['hand', 'vendor', 'tool']);
const VENDORS = new Set(['asus', 'gigabyte', 'asrock', 'msi', 'other']);

export function validateManifest(data: unknown): Manifest {
  const problems: string[] = [];
  const m = data as Manifest;
  if (m?.version !== 1 || !Array.isArray(m.images)) throw new Error('manifest: version 1 with an images list expected');
  const ids = new Set<string>();
  for (const i of m.images) {
    const at = `manifest ${i?.id ?? '(no id)'}`;
    const need = (ok: unknown, what: string): void => { if (!ok) problems.push(`${at}: ${what}`); };
    const expected = (e: Expected<unknown> | undefined, name: string, re?: RegExp): void => {
      need(e && HOW.has(e.how), `${name} needs a value and how it was obtained`);
      if (e && re) need(typeof e.value === 'string' && re.test(e.value), `${name} has the wrong form: ${String(e.value)}`);
    };
    need(typeof i.id === 'string' && /^[a-z0-9-]+$/.test(i.id), 'bad id');
    need(!ids.has(i.id), 'id occurs twice');
    ids.add(i.id);
    need(VENDORS.has(i.vendor), 'unknown vendor');
    need(i.board, 'no board');
    need(i.file && /^[0-9a-f]{64}$/.test(i.file.sha256) && i.file.size > 0 && i.file.name, 'file needs name, size and SHA-256');
    need(i.source && (i.source.url === null || i.source.url.startsWith('https://')), 'source.url must be https or null');
    need(i.source?.obtained === 'download' ? i.source.url : true, 'a download needs a URL');
    if (i.expect?.outcome === 'ok') {
      const e = i.expect;
      need(Array.isArray(e.containers?.value) && e.containers.value.length > 0, 'containers must be a list');
      expected(e.containers, 'containers');
      expected(e.coreVersion, 'coreVersion', /^\d\.\d{2}$/);
      expected(e.projectVersion, 'projectVersion', /./);
      expected(e.biosTag, 'biosTag', /^[\x21-\x7e]{1,9}$/);
      expected(e.buildDate, 'buildDate', /^20\d{2}-\d{2}-\d{2}$/);
      if (e.biosVersion) expected(e.biosVersion, 'biosVersion', /./);
      expected(e.interfaceSet, 'interfaceSet', /./);
      expected(e.family, 'family', /^[a-z0-9-]+$/);
      need([1, 2, 3].includes(e.minLevel), 'minLevel must be 1, 2 or 3');
    } else if (i.expect?.outcome === 'reject') {
      expected(i.expect.family, 'family', /./);
    } else {
      problems.push(`${at}: expect.outcome must be ok or reject`);
    }
  }
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return m;
}

export function loadManifest(): Manifest {
  return validateManifest(JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')));
}
