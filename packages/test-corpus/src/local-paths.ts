import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Firmware cannot be part of the repository. `local-paths.json` in the root folder says where this
 * machine keeps it; without that file the tests that need real images are skipped.
 */
interface LocalPaths {
  /** Image id (see local-images.ts) to file. */
  images?: Record<string, string>;
  /** Folder with one unpacked image per folder. */
  unpacked?: string;
  /** A server download with several images. */
  serverZip?: string;
}

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FILE = join(ROOT, 'local-paths.json');
const paths: LocalPaths = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) as LocalPaths : {};

/** Paths that are not set stay empty, which no file system finds. */
export const localImage = (id: string): string => paths.images?.[id] ?? '';
export const UNPACKED_ROOT: string = paths.unpacked ?? '';
export const SERVER_ZIP: string = paths.serverZip ?? '';
export const CORPUS_ROOT: string = join(ROOT, 'corpus-local');
export const corpusFile = (id: string, file: string): string => join(CORPUS_ROOT, id, 'image', file);
