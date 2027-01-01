import type { HardwareState } from '@aptio/contracts';

/**
 * Memory timings in clocks for rows that show the value in use. The five of the kit are its own; the others
 * follow from it with the usual JEDEC times (ns), which is close to what boards train, not a measurement.
 */
const BY_TIME: Record<string, readonly [ddr3: number, ddr4: number, ddr5: number, least: number]> = {
  twr: [15, 15, 30, 5], trfc: [260, 350, 295, 1], trfc1: [260, 350, 295, 1], trfc2: [260, 260, 160, 1], trfcsb: [0, 0, 130, 1], trfcpb: [0, 0, 130, 1], trfc4: [160, 160, 130, 1],
  trefi: [7800, 7800, 3900, 1], trrd: [6, 3.3, 2.5, 4], trrds: [6, 3.3, 2.5, 4], trrdl: [6, 4.9, 5, 4], trrdsg: [6, 4.9, 5, 4], trrddg: [6, 3.3, 2.5, 4],
  twtr: [7.5, 5, 5, 4], twtrs: [7.5, 2.5, 2.5, 2], twtrl: [7.5, 7.5, 10, 4], trtp: [7.5, 7.5, 7.5, 4], tfaw: [30, 21, 10, 16],
  tcke: [5, 5, 7.5, 3], txp: [6, 6, 7.5, 3], tzqcs: [80, 80, 30, 64], txs: [270, 360, 305, 5], tmod: [15, 15, 15, 12], tstag: [160, 160, 120, 1],
};
/** Gaps between commands, which hardly depend on the speed. */
const FIXED: Record<string, number> = {
  tccd: 4, tccdl: 6, trdrdsg: 6, trdrddg: 4, trdrddr: 7, trdrddd: 7, twrwrsg: 6, twrwrdg: 4, twrwrdr: 7, twrwrdd: 7, trdwrsg: 11, trdwrdg: 11, trdwrdr: 11, trdwrdd: 11,
  twrrddr: 7, twrrddd: 7, trdrdscl: 4, trdrdsc: 1, trdrdsd: 5, trdrddd2: 5, twrwrscl: 4, twrwrsc: 1, twrwrsd: 7, trdwr: 9, twrrd: 3, txsdll: 512, txpdll: 20, tprpden: 1, tppd: 4, tmrd: 4, trdpden: 20,
};

const CLOCKS = 2000;

/** The value of a timing named in a prompt, such as "RAS# Active Time (tRAS)" or "TrdrdScL", or null. */
export function timingOf(prompt: string, { memory }: HardwareState): number | null {
  const { timings, generation, speedMTs } = memory;
  if (!speedMTs) return null;
  const inBrackets = /\((?:DRAM )?(t[A-Z][A-Za-z_0-9]*|CR)\)/.exec(prompt)?.[1];
  const name = (inBrackets ?? /^\s*(t[A-Z][A-Za-z_0-9]*|T(?:rdrd|wrwr|wrrd|rdwr|rfc|cke|rcd|cwl)[A-Za-z0-9]*|CR|CL)(?=\W|$)/.exec(prompt)?.[1])?.toLowerCase().replace(/_/g, '');
  if (!name) return null;
  const { cl, rcd, rp, ras, cr } = timings;
  const at = generation === 'DDR3' ? 0 : generation === 'DDR4' ? 1 : 2;
  const clocks = (ns: number): number => Math.ceil(ns * speedMTs / CLOCKS - 0.01);
  const cwl = at === 0 ? Math.max(5, Math.min(12, cl)) : at === 1 ? cl : cl - 2;
  if (/^t?cl$/.test(name)) return cl;
  if (/^trcd(rd|wr)?$|^trcdtrp$/.test(name)) return rcd;
  if (/^trp(ab|pb)?$/.test(name)) return rp;
  if (name === 'tras') return ras;
  if (name === 'trc') return ras + rp;
  if (name === 'cr') return cr;
  if (name === 'tcwl' || name === 'twcl') return cwl;
  const time = BY_TIME[name];
  if (time) return Math.max(time[3], clocks(time[at]!));
  if (name === 'twrrdsg') return cwl + 6 + Math.max(4, clocks(7.5));
  if (name === 'twrrddg') return cwl + 6 + Math.max(2, clocks(2.5));
  if (name === 'twrpre' || name === 'twrpden') return cwl + 4 + Math.max(5, clocks(15));
  return FIXED[name] ?? null;
}

/** A timing of a memory profile as the SPD holds it: in nanoseconds, and in clocks of that speed. */
export function spdTiming(name: string, memory: HardwareState['memory'], profile: { speedMTs: number; timings: { cl: number; rcd: number; rp: number; ras: number } }): { ns: number; clocks: number } | null {
  const period = CLOCKS / profile.speedMTs;
  const key = name.toLowerCase().replace(/_/g, '');
  if (key === 'tck') return { ns: period, clocks: 1 };
  const clocks = timingOf(`t${key.slice(1).toUpperCase()}`, { memory: { ...memory, speedMTs: profile.speedMTs, timings: { ...profile.timings, cr: memory.timings.cr } } } as HardwareState);
  if (clocks === null) return null;
  const time = BY_TIME[key]?.[memory.generation === 'DDR3' ? 0 : memory.generation === 'DDR4' ? 1 : 2];
  return { ns: time ?? clocks * period, clocks };
}

/** Memory clock as a multiple of the reference: "1:6" for DDR3-1600 with 133 MHz, "1:7" for DDR3-1400 with 100 MHz. */
export function memoryRatio(speedMTs: number): [number, number] {
  const n = speedMTs / 2 / (400 / 3);
  return [1, Math.abs(n - Math.round(n)) < 0.02 ? Math.round(n) : Math.round(speedMTs / 200)];
}
