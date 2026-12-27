import type { FirmwareModel, HardwareState } from '@aptio/contracts';
import { cpuInfo } from '@aptio/hardware-sim';
import type { DetectedByte } from './asus-amd.ts';

/**
 * Bit of an AM4 processor in the masks of AMD's overclocking driver, as its start code picks it from CPUID (the same in
 * the images of ASRock, ASUS, Gigabyte and MSI that were compared). Fuses that lock a processor are not simulated.
 */
function processorBit(state: HardwareState): number {
  const id = Number.parseInt(state.cpu.cpuid, 16) || 0;
  const second = ((id >>> 4) & 15) === 8;
  switch (id >>> 8) {
    case 0x800f: return second ? 0x40 : 0x2;
    case 0x810f: return second ? 0x4000 : 0x400;
    case 0x860f: return 0x100000;
    case 0x870f: return 0x80000;
    case 0xa20f: return 0x400000;
    case 0xa50f: return 0x200000;
    default: return 0;
  }
}

/**
 * AM5: the driver copies the processor's own list of unlocked functions into the first bytes of the variable (compared:
 * B650M Pro RS 4.60, X870 AORUS ELITE F13g). Inferred: all desktop processors here are unlocked, so each has its functions.
 */
const AM5_STORE = /^AodSetup(?:Rpl|Phx|Stx)$/i;
const unlocked = (): number => 1;
const desktop = (state: HardwareState): number => (/^(?:A60F|B40F)/i.test(state.cpu.cpuid) ? 1 : 0);
/** Processor ratio, PBO, graphics, memory; then LCLK, the second bit for the ratio, LN2 Mode. */
const AM5_BYTES: [number, (state: HardwareState) => number][] = [[3, unlocked], [4, unlocked], [7, unlocked], [8, unlocked], [9, desktop], [10, desktop], [11, desktop]];

/** "This processor has it" bytes of the pages "AMD Overclocking", on AM4 from the table of their driver. */
export function findAodBytes(model: Pick<FirmwareModel, 'driverFlags' | 'varStores'>): DetectedByte[] {
  const am4 = (model.driverFlags ?? []).map((f): DetectedByte => ({
    varStoreId: f.varStoreId, offset: f.offset,
    value: (state) => {
      if ((f.mask & processorBit(state)) === 0) return 0;
      if (!f.only) return 1;
      const watts = cpuInfo(state.cpu.model)?.tdp ?? 105;
      return (f.only === 'over-65w') === (watts > 65) ? 1 : 0;
    },
  }));
  const am5 = model.varStores.filter((v) => AM5_STORE.test(v.name)).flatMap((v) => AM5_BYTES.map(([offset, value]): DetectedByte => ({ varStoreId: v.id, offset, value })));
  return [...am4, ...am5];
}
