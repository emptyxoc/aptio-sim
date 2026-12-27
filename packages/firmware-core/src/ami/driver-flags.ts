import type { DriverFlag, FirmwareModule, FormSet, VarStore } from '@aptio/contracts';
import { asciiZ, u32, u8 } from '../forms/bytes.ts';

/** Record of the AM4 driver AodSetupDxe: name (64 bytes), used (1 byte, padded), offset (8 bytes), processor mask (4 bytes, padded). */
const RECORD = 0x58;
const USED = 0x40;
const OFFSET = 0x48;
const MASK = 0x50;
const NAME = 'PcdVfr';
const ECO = 'PcdVfrOneof_AodEcoMode';
const MAX_RECORDS = 512;
const STORE = 'AOD_SETUP';

const named = (d: Uint8Array, o: number): boolean => {
  for (let i = 0; i < NAME.length; i++) if (d[o + i] !== NAME.charCodeAt(i)) return false;
  return true;
};

/**
 * AMD's overclocking pages of AM4 hide their rows by bytes of their own variable. The driver sets each at start: 1 when
 * its table marks the row as used and the bit of the processor is in the mask, else 0.
 */
export function findDriverFlags(modules: FirmwareModule[], formSets: FormSet[], varStores: VarStore[]): DriverFlag[] {
  const out: DriverFlag[] = [];
  for (const formSet of formSets) {
    const store = varStores.find((v) => v.name === STORE && v.id.startsWith(`${formSet.id}/`));
    const module = store && modules.find((m) => m.id === formSet.moduleId);
    if (!store || !module) continue;
    for (const { data: d } of module.sections.filter((s) => s.kind === 'pe32')) {
      let first = 0;
      while (first + 2 * RECORD <= d.length && !(named(d, first) && named(d, first + RECORD))) first += 8;
      for (let o = first, n = 0; n < MAX_RECORDS && o + RECORD <= d.length && named(d, o); o += RECORD, n++) {
        const offset = u32(d, o + OFFSET);
        const used = u8(d, o + USED);
        if (used > 1 || u32(d, o + OFFSET + 4) !== 0 || offset >= store.size) break;
        const flag: DriverFlag = { varStoreId: store.id, offset, mask: used === 1 ? u32(d, o + MASK) : 0 };
        out.push(flag);
        if (asciiZ(d, o, o + USED) === ECO && offset + 2 < store.size) out.push({ ...flag, offset: offset + 1, only: 'up-to-65w' }, { ...flag, offset: offset + 2, only: 'over-65w' });
      }
    }
  }
  return out;
}
