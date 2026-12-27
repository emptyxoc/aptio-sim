/**
 * Interface census (plan section 14, phase 0 step 5). Prints Markdown tables from the cached scans.
 *   node packages/test-corpus/tools/scan-all.ts      (first, makes the cache)
 *   node packages/test-corpus/tools/census.ts > table.md
 * The conclusions in docs/census.md are written by hand from this output.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOCAL_IMAGES } from '../src/index.ts';
import { fixtureGuids } from '../src/fixtures.ts';
import { AMITSE, ESA_FULL, SETUP, type ImageScan, type ModuleFacts } from './scan.ts';

const SCAN_DIR = join(import.meta.dirname, '..', '..', '..', 'corpus-local', '_scan');

/** Interface sets seen in the corpus. Each rule names modules that occur only at that vendor. */
export const INTERFACE_SETS: { id: string; label: string; needs: string[] }[] = [
  { id: 'GB-3', label: 'Theme modules + CoolGUIDxe', needs: ['7A2C9F5E', '1F55948F', '3B87CD35'] },
  { id: 'GB-2', label: 'picture file 4B2E0988 + CoolGUIDxe', needs: ['4B2E0988', '3B87CD35'] },
  { id: 'GB-1b', label: 'picture file 6B389ACF + several PNG packs', needs: ['6B389ACF', 'CD4275AA'] },
  { id: 'GB-1a', label: 'picture file 6B389ACF', needs: ['6B389ACF'] },
  { id: 'MSI-3', label: 'MAG_* picture files, Skia inside AMITSE', needs: ['004D5349', 'D83EC4A4'] },
  { id: 'MSI-2', label: 'picture files 374CC63D ..., Skia inside AMITSE', needs: ['374CC63D', 'D83EC4A4'] },
  { id: 'MSI-1', label: 'ClickBiosUiSimple, no Skia', needs: ['70718A53'] },
  { id: 'ASUS-2b', label: 'packs CC5840D2 + 531315CB, application 5803F220', needs: ['CC5840D2', '5C617E2E', '531315CB'] },
  { id: 'ASUS-2a', label: 'packs CC5840D2 + 5C617E2E', needs: ['CC5840D2', '5C617E2E'] },
  { id: 'ASUS-1', label: 'packs 4B13CE01 + 3D9D911C, EzSetup', needs: ['4B13CE01', '3D9D911C', '210DCB72'] },
  { id: 'ASR-1', label: 'one JPEG/PNG per module, _ATT font file ACB93808', needs: ['ACB93808', 'F7625B66', 'B4C9FA78'] },
];

export function interfaceSet(modules: { guid: string }[]): string {
  const have = new Set(modules.map((m) => m.guid.slice(0, 8)));
  return INTERFACE_SETS.find((s) => s.needs.every((n) => have.has(n)))?.id ?? 'none';
}

export interface Fid { tag: string; core: string; project: string; built: string }

/** AMI firmware ID: signature, version, 16-bit size (0x78 or 0x79), tag[9], GUID, then "05\0" "41\0" "04\0" "12\0", date. */
export function readFid(hex: string): Fid {
  const b = Buffer.from(hex, 'hex');
  const text = (at: number, n: number): string => b.toString('latin1', at, at + n).replace(/\0.*$/, '');
  const two = (n: number): string => String(n).padStart(2, '0');
  const y = b.readUInt16LE(44);
  return {
    tag: text(7, 9),
    core: `${Number(text(32, 3))}.${text(35, 3)}`,
    project: `${text(38, 3)}.${text(41, 3)}`,
    built: `${y}-${two(b[46]!)}-${two(b[47]!)}`,
  };
}

const load = (id: string): Partial<ImageScan> & { detect?: { title?: string } } | null => {
  const f = join(SCAN_DIR, `${id}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
};
const kb = (n: number): string => `${Math.round(n / 1024)}`;
const sum = (l: ModuleFacts[], k: 'png' | 'jpg' | 'gif' | 'bmp' | 'font' | 'forms'): number => l.reduce((a, m) => a + m[k], 0);

if (import.meta.main) {
  const rows = LOCAL_IMAGES.map((img) => ({ img, scan: load(img.id) }));
  console.log('| Image | Tag | Core | Project | Built | Volumes / modules | AMITSE KB | Setups | Form packages | PNG / JPEG / BMP | Fonts | Skia | EsaFull | Set |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const { img, scan } of rows) {
    if (!scan?.modules) { console.log(`| ${img.id} | rejected: ${scan?.detect?.title ?? 'not scanned'} |||||||||||||`); continue; }
    const m = scan.modules;
    const fid = scan.fidHex?.[0] ? readFid(scan.fidHex[0]) : null;
    const tse = m.filter((x) => x.guid === AMITSE);
    const libs = new Set(m.flatMap((x) => x.libs));
    console.log(`| ${img.id}${img.modified ? ' (modified)' : ''} | ${fid?.tag ?? '-'} | ${fid?.core ?? '-'} | ${fid?.project ?? '-'} | ${fid?.built ?? '-'} | ${scan.volumes} / ${m.length} | ${tse.map((x) => kb(x.size)).join(' + ') || '-'} | ${m.filter((x) => x.guid === SETUP).length} | ${sum(m, 'forms')} | ${sum(m, 'png')} / ${sum(m, 'jpg')} / ${sum(m, 'bmp')} | ${sum(m, 'font')} | ${libs.has('Skia') ? 'yes' : '-'} | ${m.some((x) => x.guid === ESA_FULL) ? 'yes' : '-'} | ${interfaceSet(m)} |`);
  }

  console.log('\n## Shared modules inside each vendor\n');
  for (const vendor of ['gigabyte', 'msi', 'asus', 'asrock']) {
    const list = rows.filter((r) => r.img.vendor === vendor && r.scan?.modules && !r.img.modified);
    // Only modules no other vendor has: AMI and chipset modules would hide the difference.
    const foreign = new Set(rows.filter((r) => r.img.vendor !== vendor).flatMap((r) => r.scan?.modules?.map((m) => m.guid) ?? []));
    const own = list.map((r) => new Set(r.scan!.modules!.map((m) => m.guid).filter((g) => !foreign.has(g))));
    console.log(`### ${vendor}: share of vendor-only module GUIDs in common (percent of both together)\n`);
    console.log(`| | ${list.map((_, i) => i + 1).join(' | ')} |`);
    console.log(`|---|${list.map(() => '---').join('|')}|`);
    list.forEach((r, i) => {
      const cells = own.map((o) => {
        const both = [...own[i]!].filter((g) => o.has(g)).length;
        const all = new Set([...own[i]!, ...o]).size;
        return all ? Math.round((100 * both) / all) : 0;
      });
      console.log(`| ${i + 1} ${r.img.id} (${interfaceSet(r.scan!.modules!)}) | ${cells.join(' | ')} |`);
    });
    console.log('');
  }

  console.log('## Cross-check of the unpacker against the older Python tool\n');
  for (const { img, scan } of rows) {
    if (!img.fixture || !scan?.modules) continue;
    const py = fixtureGuids(img.fixture);
    const ours = new Set(scan.modules.map((m) => m.guid));
    const missing = py.filter((g) => !ours.has(g));
    const extra = [...ours].filter((g) => !py.includes(g));
    console.log(`- ${img.id}: Python ${py.length} GUIDs, WebAssembly ${ours.size}; only in Python ${missing.length}${missing.length ? ` (${missing.slice(0, 4).map((g) => g.slice(0, 8)).join(', ')})` : ''}; only in WebAssembly ${extra.length}${extra.length ? ` (${extra.slice(0, 4).map((g) => g.slice(0, 8)).join(', ')})` : ''}`);
  }
}
