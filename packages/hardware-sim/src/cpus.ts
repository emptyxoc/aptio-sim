import type { CpuState } from '@aptio/contracts';
import { MORE_CPUS } from './more-cpus.ts';

/**
 * Processor facts that a setup screen can show. Sources and open points: docs/bindings.md,
 * section "Hardware facts". `turbo` is the ratio the virtual CPU runs at inside setup.
 */
export interface CpuInfo {
  id: string;
  manufacturer: 'Intel' | 'AMD';
  model: string;
  family: string;
  socket: string;
  cpuid: string;
  microcode: string;
  cores: number;
  threads: number;
  efficiencyCores?: number;
  baseRatio: number;
  turboRatio: number;
  /** Per performance core. */
  l1DataKB: number;
  l1CodeKB: number;
  /** Per efficiency core. */
  l1DataEKB?: number;
  l1CodeEKB?: number;
  l2KB: number;
  /** Second-level cache shared by four efficiency cores. */
  l2ClusterKB?: number;
  l3KB: number;
  /** Watts, base power (TDP). */
  tdp: number;
  stepping: string;
  integratedGraphics?: string;
  /** Lowest ratio, where known. */
  minRatio?: number;
  noVtd?: boolean;
  /** Reference clock, when it is not 100 MHz. */
  bclkMHz?: number;
}

const MB = 1024;

export const CPUS: readonly CpuInfo[] = [
  { id: '2600k', manufacturer: 'Intel', model: 'Intel(R) Core(TM) i7-2600K CPU @ 3.40GHz', family: 'Sandy Bridge', socket: 'LGA1155', cpuid: '206A7', microcode: '2F', cores: 4, threads: 8, baseRatio: 34, turboRatio: 35, l1DataKB: 32, l1CodeKB: 32, l2KB: 1 * MB, l3KB: 8 * MB, tdp: 95, stepping: 'D2', integratedGraphics: 'Intel HD Graphics 3000', minRatio: 16, noVtd: true },
  { id: '3770k', manufacturer: 'Intel', model: 'Intel(R) Core(TM) i7-3770K CPU @ 3.50GHz', family: 'Ivy Bridge', socket: 'LGA1155', cpuid: '306A9', microcode: '21', cores: 4, threads: 8, baseRatio: 35, turboRatio: 37, l1DataKB: 32, l1CodeKB: 32, l2KB: 1 * MB, l3KB: 8 * MB, tdp: 77, stepping: 'E1', integratedGraphics: 'Intel HD Graphics 4000', minRatio: 16, noVtd: true },
  { id: '4930k', manufacturer: 'Intel', model: 'Intel(R) Core(TM) i7-4930K CPU @ 3.40GHz', family: 'Ivy Bridge-E', socket: 'LGA2011', cpuid: '306E4', microcode: '42F', cores: 6, threads: 12, baseRatio: 34, turboRatio: 36, l1DataKB: 32, l1CodeKB: 32, l2KB: 1.5 * MB, l3KB: 12 * MB, tdp: 130, stepping: 'S1', minRatio: 12 },
  { id: '4790k', manufacturer: 'Intel', model: 'Intel(R) Core(TM) i7-4790K CPU @ 4.00GHz', family: 'Haswell', socket: 'LGA1150', cpuid: '306C3', microcode: '28', cores: 4, threads: 8, baseRatio: 40, turboRatio: 42, l1DataKB: 32, l1CodeKB: 32, l2KB: 1 * MB, l3KB: 8 * MB, tdp: 88, stepping: 'C0', integratedGraphics: 'Intel HD Graphics 4600', minRatio: 8 },
  { id: '5960x', manufacturer: 'Intel', model: 'Intel(R) Core(TM) i7-5960X CPU @ 3.00GHz', family: 'Haswell-E', socket: 'LGA2011-3', cpuid: '306F2', microcode: '49', cores: 8, threads: 16, baseRatio: 30, turboRatio: 33, l1DataKB: 32, l1CodeKB: 32, l2KB: 2 * MB, l3KB: 20 * MB, tdp: 140, stepping: 'R2', minRatio: 12 },
  { id: '7900x', manufacturer: 'Intel', model: 'Intel(R) Core(TM) i9-7900X CPU @ 3.30GHz', family: 'Skylake-X', socket: 'LGA2066', cpuid: '50654', microcode: '2007006', cores: 10, threads: 20, baseRatio: 33, turboRatio: 40, l1DataKB: 32, l1CodeKB: 32, l2KB: 10 * MB, l3KB: 13.75 * MB, tdp: 140, stepping: 'U0', minRatio: 12 },
  { id: 'd1521', manufacturer: 'Intel', model: 'Intel(R) Xeon(R) CPU D-1521 @ 2.40GHz', family: 'Broadwell-DE', socket: 'FCBGA1667', cpuid: '50663', microcode: '7000009', cores: 4, threads: 8, baseRatio: 24, turboRatio: 24, l1DataKB: 32, l1CodeKB: 32, l2KB: 1 * MB, l3KB: 6 * MB, tdp: 45, stepping: 'V2', minRatio: 8 },
  { id: '6700k', manufacturer: 'Intel', model: 'Intel(R) Core(TM) i7-6700K CPU @ 4.00GHz', family: 'Skylake', socket: 'LGA1151', cpuid: '506E3', microcode: 'F0', cores: 4, threads: 8, baseRatio: 40, turboRatio: 40, l1DataKB: 32, l1CodeKB: 32, l2KB: 1 * MB, l3KB: 8 * MB, tdp: 91, stepping: 'R0', integratedGraphics: 'Intel HD Graphics 530', minRatio: 8 },
  { id: '7700k', manufacturer: 'Intel', model: 'Intel(R) Core(TM) i7-7700K CPU @ 4.20GHz', family: 'Kaby Lake', socket: 'LGA1151', cpuid: '906E9', microcode: 'F8', cores: 4, threads: 8, baseRatio: 42, turboRatio: 44, l1DataKB: 32, l1CodeKB: 32, l2KB: 1 * MB, l3KB: 8 * MB, tdp: 91, stepping: 'B0', integratedGraphics: 'Intel HD Graphics 630', minRatio: 8 },
  { id: '8700k', manufacturer: 'Intel', model: 'Intel(R) Core(TM) i7-8700K CPU @ 3.70GHz', family: 'Coffee Lake', socket: 'LGA1151', cpuid: '906EA', microcode: 'FA', cores: 6, threads: 12, baseRatio: 37, turboRatio: 43, l1DataKB: 32, l1CodeKB: 32, l2KB: 1.5 * MB, l3KB: 12 * MB, tdp: 95, stepping: 'U0', integratedGraphics: 'Intel UHD Graphics 630', minRatio: 8 },
  { id: '9900k', manufacturer: 'Intel', model: 'Intel(R) Core(TM) i9-9900K CPU @ 3.60GHz', family: 'Coffee Lake Refresh', socket: 'LGA1151', cpuid: '906EC', microcode: 'F8', cores: 8, threads: 16, baseRatio: 36, turboRatio: 47, l1DataKB: 32, l1CodeKB: 32, l2KB: 2 * MB, l3KB: 16 * MB, tdp: 95, stepping: 'P0', integratedGraphics: 'Intel UHD Graphics 630', minRatio: 8 },
  { id: '10900k', manufacturer: 'Intel', model: 'Intel(R) Core(TM) i9-10900K CPU @ 3.70GHz', family: 'Comet Lake', socket: 'LGA1200', cpuid: 'A0655', microcode: '100', cores: 10, threads: 20, baseRatio: 37, turboRatio: 49, l1DataKB: 32, l1CodeKB: 32, l2KB: 2.5 * MB, l3KB: 20 * MB, tdp: 125, stepping: 'Q0', integratedGraphics: 'Intel UHD Graphics 630', minRatio: 8 },
  { id: '11900k', manufacturer: 'Intel', model: '11th Gen Intel(R) Core(TM) i9-11900K @ 3.50GHz', family: 'Rocket Lake', socket: 'LGA1200', cpuid: 'A0671', microcode: '66', cores: 8, threads: 16, baseRatio: 35, turboRatio: 48, l1DataKB: 48, l1CodeKB: 32, l2KB: 4 * MB, l3KB: 16 * MB, tdp: 125, stepping: 'B0', integratedGraphics: 'Intel UHD Graphics 750', minRatio: 8 },
  { id: '12900k', manufacturer: 'Intel', model: '12th Gen Intel(R) Core(TM) i9-12900K', family: 'Alder Lake', socket: 'LGA1700', cpuid: '90672', microcode: '3E', cores: 16, threads: 24, efficiencyCores: 8, baseRatio: 32, turboRatio: 49, l1DataKB: 48, l1CodeKB: 32, l1DataEKB: 32, l1CodeEKB: 64, l2KB: 14 * MB, l2ClusterKB: 2 * MB, l3KB: 30 * MB, tdp: 125, stepping: 'C0', integratedGraphics: 'Intel UHD Graphics 770', minRatio: 8 },
  { id: '14900k', manufacturer: 'Intel', model: 'Intel(R) Core(TM) i9-14900K', family: 'Raptor Lake', socket: 'LGA1700', cpuid: 'B0671', microcode: '137', cores: 24, threads: 32, efficiencyCores: 16, baseRatio: 32, turboRatio: 56, l1DataKB: 48, l1CodeKB: 32, l1DataEKB: 32, l1CodeEKB: 64, l2KB: 32 * MB, l2ClusterKB: 4 * MB, l3KB: 36 * MB, tdp: 125, stepping: 'B0', integratedGraphics: 'Intel UHD Graphics 770', minRatio: 8 },
  { id: '285k', manufacturer: 'Intel', model: 'Intel(R) Core(TM) Ultra 9 285K', family: 'Arrow Lake', socket: 'LGA1851', cpuid: 'C0662', microcode: '122', cores: 24, threads: 24, efficiencyCores: 16, baseRatio: 37, turboRatio: 54, l1DataKB: 48, l1CodeKB: 64, l1DataEKB: 32, l1CodeEKB: 64, l2KB: 40 * MB, l2ClusterKB: 4 * MB, l3KB: 36 * MB, tdp: 125, stepping: 'B0', integratedGraphics: 'Intel Graphics' },
  { id: '5950x', manufacturer: 'AMD', model: 'AMD Ryzen 9 5950X 16-Core Processor', family: 'Vermeer', socket: 'AM4', cpuid: 'A20F10', microcode: 'A20102E', cores: 16, threads: 32, baseRatio: 34, turboRatio: 34, l1DataKB: 32, l1CodeKB: 32, l2KB: 8 * MB, l3KB: 64 * MB, tdp: 105, stepping: 'B0' },
  { id: '7950x', manufacturer: 'AMD', model: 'AMD Ryzen 9 7950X 16-Core Processor', family: 'Raphael', socket: 'AM5', cpuid: 'A60F12', microcode: 'A60120A', cores: 16, threads: 32, baseRatio: 45, turboRatio: 45, l1DataKB: 32, l1CodeKB: 32, l2KB: 16 * MB, l3KB: 64 * MB, tdp: 170, stepping: 'B2', integratedGraphics: 'AMD Radeon Graphics' },
  { id: '8700g', manufacturer: 'AMD', model: 'AMD Ryzen 7 8700G w/ Radeon 780M Graphics', family: 'Phoenix', socket: 'AM5', cpuid: 'A70F52', microcode: 'A705208', cores: 8, threads: 16, baseRatio: 42, turboRatio: 42, l1DataKB: 32, l1CodeKB: 32, l2KB: 8 * MB, l3KB: 16 * MB, tdp: 65, stepping: 'A2', integratedGraphics: 'AMD Radeon 780M Graphics' },
  { id: '9800x3d', manufacturer: 'AMD', model: 'AMD Ryzen 7 9800X3D 8-Core Processor', family: 'Granite Ridge', socket: 'AM5', cpuid: 'B40F40', microcode: 'B404035', cores: 8, threads: 16, baseRatio: 47, turboRatio: 47, l1DataKB: 48, l1CodeKB: 32, l2KB: 8 * MB, l3KB: 96 * MB, tdp: 120, stepping: 'B0', integratedGraphics: 'AMD Radeon Graphics' },
  { id: '9950x', manufacturer: 'AMD', model: 'AMD Ryzen 9 9950X 16-Core Processor', family: 'Granite Ridge', socket: 'AM5', cpuid: 'B40F40', microcode: 'B404035', cores: 16, threads: 32, baseRatio: 43, turboRatio: 43, l1DataKB: 48, l1CodeKB: 32, l2KB: 16 * MB, l3KB: 64 * MB, tdp: 170, stepping: 'B0', integratedGraphics: 'AMD Radeon Graphics' },
  { id: 'fx8350', manufacturer: 'AMD', model: 'AMD FX(tm)-8350 Eight-Core Processor', family: 'Vishera', socket: 'AM3+', cpuid: '600F20', microcode: '6000852', cores: 8, threads: 8, baseRatio: 20, turboRatio: 20, l1DataKB: 16, l1CodeKB: 32, l2KB: 8 * MB, l3KB: 8 * MB, tdp: 125, stepping: 'C0', bclkMHz: 200 },
  { id: 'a83870k', manufacturer: 'AMD', model: 'AMD A8-3870 APU with Radeon(tm) HD Graphics', family: 'Llano', socket: 'FM1', cpuid: '300F10', microcode: '3000027', cores: 4, threads: 4, baseRatio: 30, turboRatio: 30, l1DataKB: 64, l1CodeKB: 64, l2KB: 4 * MB, l3KB: 0 * MB, tdp: 100, stepping: 'B0', integratedGraphics: 'AMD Radeon HD 6550D' },
  { id: 'a106800k', manufacturer: 'AMD', model: 'AMD A10-6800K APU with Radeon(tm) HD Graphics', family: 'Richland', socket: 'FM2', cpuid: '610F31', microcode: '6001119', cores: 4, threads: 4, baseRatio: 41, turboRatio: 41, l1DataKB: 16, l1CodeKB: 32, l2KB: 4 * MB, l3KB: 0 * MB, tdp: 100, stepping: 'A1', integratedGraphics: 'AMD Radeon HD 8670D' },
  { id: 'a107850k', manufacturer: 'AMD', model: 'AMD A10-7850K Radeon R7, 12 Compute Cores 4C+8G', family: 'Kaveri', socket: 'FM2+', cpuid: '630F01', microcode: '6003106', cores: 4, threads: 4, baseRatio: 37, turboRatio: 37, l1DataKB: 16, l1CodeKB: 48, l2KB: 4 * MB, l3KB: 0 * MB, tdp: 95, stepping: 'A1', integratedGraphics: 'AMD Radeon R7 Graphics' },
  { id: 'a5350', manufacturer: 'AMD', model: 'AMD Athlon(tm) 5350 APU with Radeon(tm) R3', family: 'Kabini', socket: 'AM1', cpuid: '700F01', microcode: '700010F', cores: 4, threads: 4, baseRatio: 20.5, turboRatio: 20.5, l1DataKB: 32, l1CodeKB: 32, l2KB: 2 * MB, l3KB: 0 * MB, tdp: 25, stepping: 'A1', integratedGraphics: 'AMD Radeon R3 Graphics' },
  { id: 'e350', manufacturer: 'AMD', model: 'AMD E-350 Processor', family: 'Zacate', socket: 'FT1', cpuid: '500F10', microcode: '5000029', cores: 2, threads: 2, baseRatio: 16, turboRatio: 16, l1DataKB: 32, l1CodeKB: 32, l2KB: 1 * MB, l3KB: 0 * MB, tdp: 18, stepping: 'B0', integratedGraphics: 'AMD Radeon HD 6310' },
  { id: 'j1900', manufacturer: 'Intel', model: 'Intel(R) Celeron(R) CPU J1900 @ 1.99GHz', family: 'Bay Trail', socket: 'FCBGA1170', cpuid: '30678', microcode: '838', cores: 4, threads: 4, baseRatio: 24, turboRatio: 24, l1DataKB: 24, l1CodeKB: 32, l2KB: 2 * MB, l3KB: 0 * MB, tdp: 10, stepping: 'C0', integratedGraphics: 'Intel HD Graphics', bclkMHz: 83.33 },
  { id: 'j3455', manufacturer: 'Intel', model: 'Intel(R) Celeron(R) CPU J3455 @ 1.50GHz', family: 'Apollo Lake', socket: 'FCBGA1296', cpuid: '506C9', microcode: '40', cores: 4, threads: 4, baseRatio: 15, turboRatio: 15, l1DataKB: 24, l1CodeKB: 32, l2KB: 2 * MB, l3KB: 0 * MB, tdp: 10, stepping: 'B1', integratedGraphics: 'Intel HD Graphics 500' },
  { id: 'c2550', manufacturer: 'Intel', model: 'Intel(R) Atom(TM) CPU C2550 @ 2.40GHz', family: 'Avoton', socket: 'FCBGA1283', cpuid: '406D8', microcode: '12D', cores: 4, threads: 4, baseRatio: 24, turboRatio: 24, l1DataKB: 24, l1CodeKB: 32, l2KB: 2 * MB, l3KB: 0 * MB, tdp: 14, stepping: 'B0' },
  { id: '1950x', manufacturer: 'AMD', model: 'AMD Ryzen Threadripper 1950X 16-Core Processor', family: 'Whitehaven', socket: 'TR4', cpuid: '800F11', microcode: '8001137', cores: 16, threads: 32, baseRatio: 34, turboRatio: 34, l1DataKB: 32, l1CodeKB: 64, l2KB: 8 * MB, l3KB: 32 * MB, tdp: 180, stepping: 'B1' },
  { id: '3970x', manufacturer: 'AMD', model: 'AMD Ryzen Threadripper 3970X 32-Core Processor', family: 'Castle Peak', socket: 'sTRX4', cpuid: '830F10', microcode: '830104D', cores: 32, threads: 64, baseRatio: 37, turboRatio: 37, l1DataKB: 32, l1CodeKB: 32, l2KB: 16 * MB, l3KB: 128 * MB, tdp: 280, stepping: 'B0' },
  { id: '7980x', manufacturer: 'AMD', model: 'AMD Ryzen Threadripper 7980X 64-Cores', family: 'Storm Peak', socket: 'sTR5', cpuid: 'A10F81', microcode: 'A108108', cores: 64, threads: 128, baseRatio: 32, turboRatio: 32, l1DataKB: 32, l1CodeKB: 32, l2KB: 64 * MB, l3KB: 256 * MB, tdp: 350, stepping: 'B1' },
  { id: '7302', manufacturer: 'AMD', model: 'AMD EPYC 7302 16-Core Processor', family: 'Rome', socket: 'SP3', cpuid: '830F10', microcode: '830104D', cores: 16, threads: 32, baseRatio: 30, turboRatio: 30, l1DataKB: 32, l1CodeKB: 32, l2KB: 8 * MB, l3KB: 128 * MB, tdp: 155, stepping: 'B0' },
  { id: 'w93495x', manufacturer: 'Intel', model: 'Intel(R) Xeon(R) w9-3495X', family: 'Sapphire Rapids', socket: 'LGA4677', cpuid: '806F8', microcode: '2B0004D0', cores: 56, threads: 112, baseRatio: 19, turboRatio: 29, l1DataKB: 48, l1CodeKB: 32, l2KB: 112 * MB, l3KB: 105 * MB, tdp: 350, stepping: 'E3' },
  ...MORE_CPUS,
];

const byId = new Map(CPUS.map((c) => [c.id, c]));
const byModel = new Map(CPUS.map((c) => [c.model, c]));

export function cpuInfo(model: string): CpuInfo | null {
  return byModel.get(model) ?? null;
}

export function cpuState(id: string): CpuState {
  const c = byId.get(id);
  if (!c) throw new Error(`Unknown processor id ${id}`);
  return {
    manufacturer: c.manufacturer, model: c.model, family: c.family, cpuid: c.cpuid, microcode: c.microcode,
    cores: c.cores, threads: c.threads, ...(c.efficiencyCores ? { efficiencyCores: c.efficiencyCores } : {}),
    baseRatio: c.baseRatio, currentRatio: c.turboRatio, bclkMHz: c.bclkMHz ?? 100, cacheL2KB: c.l2KB, cacheL3KB: c.l3KB,
  };
}
