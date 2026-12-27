import type { CpuInfo } from './cpus.ts';

const MB = 1024;

/** First-level caches in KB, data then code; for hybrid processors also those of an efficiency core. */
const L1: Record<string, readonly [number, number, number?, number?]> = {
  'Rocket Lake': [48, 32], 'Ice Lake-SP': [48, 32], 'Sapphire Rapids': [48, 32],
  'Alder Lake': [48, 32, 32, 64], 'Raptor Lake': [48, 32, 32, 64], 'Raptor Lake Refresh': [48, 32, 32, 64], 'Arrow Lake': [48, 64, 32, 64],
  'Bay Trail': [24, 32], Braswell: [24, 32], 'Apollo Lake': [24, 32], 'Gemini Lake': [24, 32], 'Jasper Lake': [32, 32], 'Alder Lake-N': [32, 64], Avoton: [24, 32], Denverton: [24, 32],
  'Summit Ridge': [32, 64], 'Raven Ridge': [32, 64], 'Pinnacle Ridge': [32, 64], Picasso: [32, 64], Whitehaven: [32, 64], Colfax: [32, 64], Naples: [32, 64],
  'Granite Ridge': [48, 32], 'Shimada Peak': [48, 32],
  Thuban: [64, 64], Deneb: [64, 64], Propus: [64, 64], Llano: [64, 64],
  Zambezi: [16, 32], Vishera: [16, 32], Trinity: [16, 32], Richland: [16, 32], Kaveri: [16, 48], Godavari: [16, 48],
};

type Row = readonly [id: string, model: string, cores: number, threads: number, baseRatio: number, turboRatio: number, l2MB: number, l3MB: number, tdp: number, stepping?: string, graphics?: string];
type Common = Pick<CpuInfo, 'family' | 'socket' | 'cpuid' | 'microcode' | 'stepping'> & Partial<Pick<CpuInfo, 'integratedGraphics' | 'minRatio' | 'noVtd' | 'bclkMHz' | 'l2ClusterKB'>>;

/** Rows of one CPUID. In a hybrid processor every core has two threads or, for an efficiency core, one. */
function group(common: Common, rows: readonly Row[], hybrid = false): CpuInfo[] {
  const [l1DataKB, l1CodeKB, l1DataEKB, l1CodeEKB] = L1[common.family] ?? [32, 32];
  return rows.map(([id, model, cores, threads, baseRatio, turboRatio, l2MB, l3MB, tdp, stepping, graphics]) => {
    // Arrow Lake has no second thread; its tables give the count through EFFICIENCY.
    const efficiencyCores = EFFICIENCY[id] ?? (hybrid ? 2 * cores - threads : 0);
    const info: CpuInfo = {
      ...common, id, manufacturer: model.startsWith('AMD') ? 'AMD' : 'Intel', model, cores, threads, baseRatio, turboRatio, l1DataKB, l1CodeKB,
      l2KB: l2MB * MB, l3KB: l3MB * MB, tdp, stepping: stepping ?? common.stepping,
    };
    if (efficiencyCores > 0) Object.assign(info, { efficiencyCores, l1DataEKB, l1CodeEKB });
    else delete info.l2ClusterKB;
    if (graphics !== undefined) { if (graphics) info.integratedGraphics = graphics; else delete info.integratedGraphics; }
    return info;
  });
}
const EFFICIENCY: Record<string, number> = { '245k': 8, '265k': 12 };

const core = (name: string, ghz: string): string => `Intel(R) Core(TM) ${name} CPU @ ${ghz}GHz`;
const gen = (n: number, name: string, ghz?: string): string => `${n}th Gen Intel(R) Core(TM) ${name}${ghz ? ` @ ${ghz}GHz` : ''}`;
const ryzen = (name: string, cores: string): string => `AMD Ryzen ${name} ${cores} Processor`;
const tr = (name: string, cores: string): string => `AMD Ryzen Threadripper ${name} ${cores}`;

/**
 * Published figures of further processors. The microcode revisions are late ones of each CPUID and serve
 * only as plausible numbers, as the sensors do.
 */
export const MORE_CPUS: readonly CpuInfo[] = [
  ...group({ family: 'Sandy Bridge', socket: 'LGA1155', cpuid: '206A7', microcode: '2F', stepping: 'D2', integratedGraphics: 'Intel HD Graphics 3000', minRatio: 16, noVtd: true }, [
    ['g620', 'Intel(R) Pentium(R) CPU G620 @ 2.60GHz', 2, 2, 26, 26, 0.5, 3, 65, 'Q0', 'Intel HD Graphics'],
    ['2100', core('i3-2100', '3.10'), 2, 4, 31, 31, 0.5, 3, 65, 'Q0', 'Intel HD Graphics 2000'],
    ['2500k', core('i5-2500K', '3.30'), 4, 4, 33, 34, 1, 6, 95],
    ['2700k', core('i7-2700K', '3.50'), 4, 8, 35, 36, 1, 8, 95],
  ]),
  ...group({ family: 'Ivy Bridge', socket: 'LGA1155', cpuid: '306A9', microcode: '21', stepping: 'E1', integratedGraphics: 'Intel HD Graphics 4000', minRatio: 16, noVtd: true }, [
    ['3220', core('i3-3220', '3.30'), 2, 4, 33, 33, 0.5, 3, 55, 'L1', 'Intel HD Graphics 2500'],
    ['3570k', core('i5-3570K', '3.40'), 4, 4, 34, 36, 1, 6, 77],
  ]),
  ...group({ family: 'Ivy Bridge', socket: 'LGA1155', cpuid: '306A9', microcode: '21', stepping: 'E1', minRatio: 16 }, [
    ['e31230v2', 'Intel(R) Xeon(R) CPU E3-1230 V2 @ 3.30GHz', 4, 8, 33, 35, 1, 8, 69],
  ]),
  ...group({ family: 'Sandy Bridge-E', socket: 'LGA2011', cpuid: '206D7', microcode: '71A', stepping: 'C2', minRatio: 12 }, [
    ['3820', core('i7-3820', '3.60'), 4, 8, 36, 37, 1, 10, 130, 'M1'],
    ['3930k', core('i7-3930K', '3.20'), 6, 12, 32, 35, 1.5, 12, 130],
    ['3960x', core('i7-3960X', '3.30'), 6, 12, 33, 36, 1.5, 15, 130],
  ]),
  ...group({ family: 'Ivy Bridge-E', socket: 'LGA2011', cpuid: '306E4', microcode: '42F', stepping: 'S1', minRatio: 12 }, [
    ['4820k', core('i7-4820K', '3.70'), 4, 8, 37, 37, 1, 10, 130],
    ['4960x', core('i7-4960X', '3.60'), 6, 12, 36, 37, 1.5, 15, 130],
    ['e52697v2', 'Intel(R) Xeon(R) CPU E5-2697 v2 @ 2.70GHz', 12, 24, 27, 30, 3, 30, 130, 'C1'],
  ]),
  ...group({ family: 'Haswell', socket: 'LGA1150', cpuid: '306C3', microcode: '28', stepping: 'C0', integratedGraphics: 'Intel HD Graphics 4600', minRatio: 8, noVtd: true }, [
    ['g3258', 'Intel(R) Pentium(R) CPU G3258 @ 3.20GHz', 2, 2, 32, 32, 0.5, 3, 53, 'C0', 'Intel HD Graphics'],
    ['4130', core('i3-4130', '3.40'), 2, 4, 34, 34, 0.5, 3, 54, 'C0', 'Intel HD Graphics 4400'],
    ['4670k', core('i5-4670K', '3.40'), 4, 4, 34, 36, 1, 6, 84],
    ['4770k', core('i7-4770K', '3.50'), 4, 8, 35, 37, 1, 8, 84],
  ]),
  ...group({ family: 'Haswell', socket: 'LGA1150', cpuid: '306C3', microcode: '28', stepping: 'C0', integratedGraphics: 'Intel HD Graphics 4600', minRatio: 8 }, [
    ['4690k', core('i5-4690K', '3.50'), 4, 4, 35, 37, 1, 6, 88],
  ]),
  ...group({ family: 'Broadwell', socket: 'LGA1150', cpuid: '40671', microcode: '22', stepping: 'G0', integratedGraphics: 'Intel Iris Pro Graphics 6200', minRatio: 8 }, [
    ['5675c', core('i5-5675C', '3.10'), 4, 4, 31, 34, 1, 4, 65],
    ['5775c', core('i7-5775C', '3.30'), 4, 8, 33, 36, 1, 6, 65],
  ]),
  ...group({ family: 'Haswell-E', socket: 'LGA2011-3', cpuid: '306F2', microcode: '49', stepping: 'R2', minRatio: 12 }, [
    ['5820k', core('i7-5820K', '3.30'), 6, 12, 33, 34, 1.5, 15, 140],
    ['5930k', core('i7-5930K', '3.50'), 6, 12, 35, 36, 1.5, 15, 140],
    ['e52699v3', 'Intel(R) Xeon(R) CPU E5-2699 v3 @ 2.30GHz', 18, 36, 23, 28, 4.5, 45, 145, 'C1'],
  ]),
  ...group({ family: 'Broadwell-E', socket: 'LGA2011-3', cpuid: '406F1', microcode: 'B000040', stepping: 'R0', minRatio: 12 }, [
    ['6800k', core('i7-6800K', '3.40'), 6, 12, 34, 36, 1.5, 15, 140],
    ['6900k', core('i7-6900K', '3.20'), 8, 16, 32, 35, 2, 20, 140],
    ['6950x', core('i7-6950X', '3.00'), 10, 20, 30, 34, 2.5, 25, 140],
    ['e52680v4', 'Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz', 14, 28, 24, 29, 3.5, 35, 120, 'M0'],
  ]),
  ...group({ family: 'Skylake-X', socket: 'LGA2066', cpuid: '50654', microcode: '2007006', stepping: 'U0', minRatio: 12 }, [
    ['7800x', core('i7-7800X', '3.50'), 6, 12, 35, 40, 6, 8.25, 140],
    ['7820x', core('i7-7820X', '3.60'), 8, 16, 36, 40, 8, 11, 140],
    ['7980xe', core('i9-7980XE', '2.60'), 18, 36, 26, 34, 18, 24.75, 165],
    ['9900x', core('i9-9900X', '3.50'), 10, 20, 35, 41, 10, 19.25, 165, 'M0'],
    ['9980xe', core('i9-9980XE', '3.00'), 18, 36, 30, 38, 18, 24.75, 165, 'M0'],
  ]),
  ...group({ family: 'Kaby Lake-X', socket: 'LGA2066', cpuid: '906E9', microcode: 'F8', stepping: 'B0', minRatio: 8 }, [
    ['7640x', core('i5-7640X', '4.00'), 4, 4, 40, 42, 1, 6, 112],
    ['7740x', core('i7-7740X', '4.30'), 4, 8, 43, 45, 1, 8, 112],
  ]),
  ...group({ family: 'Cascade Lake-X', socket: 'LGA2066', cpuid: '50657', microcode: '5003707', stepping: 'L1', minRatio: 12 }, [
    ['10900x', core('i9-10900X', '3.70'), 10, 20, 37, 43, 10, 19.25, 165],
    ['10980xe', core('i9-10980XE', '3.00'), 18, 36, 30, 38, 18, 24.75, 165],
  ]),
  ...group({ family: 'Skylake', socket: 'LGA1151', cpuid: '506E3', microcode: 'F0', stepping: 'R0', integratedGraphics: 'Intel HD Graphics 530', minRatio: 8 }, [
    ['g4400', 'Intel(R) Pentium(R) CPU G4400 @ 3.30GHz', 2, 2, 33, 33, 0.5, 3, 54, 'S0', 'Intel HD Graphics 510'],
    ['6100', core('i3-6100', '3.70'), 2, 4, 37, 37, 0.5, 3, 51, 'S0'],
    ['6600k', core('i5-6600K', '3.50'), 4, 4, 35, 36, 1, 6, 91],
  ]),
  ...group({ family: 'Kaby Lake', socket: 'LGA1151', cpuid: '906E9', microcode: 'F8', stepping: 'B0', integratedGraphics: 'Intel HD Graphics 630', minRatio: 8 }, [
    ['7350k', core('i3-7350K', '4.20'), 2, 4, 42, 42, 0.5, 4, 60],
    ['7600k', core('i5-7600K', '3.80'), 4, 4, 38, 40, 1, 6, 91],
  ]),
  ...group({ family: 'Coffee Lake', socket: 'LGA1151', cpuid: '906EA', microcode: 'FA', stepping: 'U0', integratedGraphics: 'Intel UHD Graphics 630', minRatio: 8 }, [
    ['8400', core('i5-8400', '2.80'), 6, 6, 28, 38, 1.5, 9, 65],
    ['8600k', core('i5-8600K', '3.60'), 6, 6, 36, 41, 1.5, 9, 95],
    ['8086k', core('i7-8086K', '4.00'), 6, 12, 40, 43, 1.5, 12, 95],
  ]),
  ...group({ family: 'Coffee Lake', socket: 'LGA1151', cpuid: '906EB', microcode: 'F6', stepping: 'B0', integratedGraphics: 'Intel UHD Graphics 630', minRatio: 8 }, [
    ['8350k', core('i3-8350K', '4.00'), 4, 4, 40, 40, 1, 8, 91],
  ]),
  ...group({ family: 'Coffee Lake Refresh', socket: 'LGA1151', cpuid: '906EB', microcode: 'F6', stepping: 'B0', minRatio: 8 }, [
    ['9100f', core('i3-9100F', '3.60'), 4, 4, 36, 40, 1, 6, 65],
  ]),
  ...group({ family: 'Coffee Lake Refresh', socket: 'LGA1151', cpuid: '906EC', microcode: 'F8', stepping: 'P0', integratedGraphics: 'Intel UHD Graphics 630', minRatio: 8 }, [
    ['9600k', core('i5-9600K', '3.70'), 6, 6, 37, 43, 1.5, 9, 95],
    ['9700k', core('i7-9700K', '3.60'), 8, 8, 36, 46, 2, 12, 95],
  ]),
  ...group({ family: 'Coffee Lake Refresh', socket: 'LGA1151', cpuid: '906ED', microcode: '100', stepping: 'R0', integratedGraphics: 'Intel UHD Graphics 630', minRatio: 8 }, [
    ['9900ks', core('i9-9900KS', '4.00'), 8, 16, 40, 50, 2, 16, 127],
  ]),
  ...group({ family: 'Comet Lake', socket: 'LGA1200', cpuid: 'A0653', microcode: '100', stepping: 'G1', integratedGraphics: 'Intel UHD Graphics 630', minRatio: 8 }, [
    ['10100', core('i3-10100', '3.60'), 4, 8, 36, 41, 1, 6, 65],
    ['10400', core('i5-10400', '2.90'), 6, 12, 29, 40, 1.5, 12, 65],
  ]),
  ...group({ family: 'Comet Lake', socket: 'LGA1200', cpuid: 'A0655', microcode: '100', stepping: 'Q0', integratedGraphics: 'Intel UHD Graphics 630', minRatio: 8 }, [
    ['10600k', core('i5-10600K', '4.10'), 6, 12, 41, 45, 1.5, 12, 125],
    ['10700k', core('i7-10700K', '3.80'), 8, 16, 38, 47, 2, 16, 125],
    ['10850k', core('i9-10850K', '3.60'), 10, 20, 36, 48, 2.5, 20, 125],
  ]),
  ...group({ family: 'Rocket Lake', socket: 'LGA1200', cpuid: 'A0671', microcode: '66', stepping: 'B0', integratedGraphics: 'Intel UHD Graphics 750', minRatio: 8 }, [
    ['11400', gen(11, 'i5-11400', '2.60'), 6, 12, 26, 42, 3, 12, 65, 'B0', 'Intel UHD Graphics 730'],
    ['11600k', gen(11, 'i5-11600K', '3.90'), 6, 12, 39, 46, 3, 12, 125],
    ['11700k', gen(11, 'i7-11700K', '3.60'), 8, 16, 36, 46, 4, 16, 125],
  ]),
  ...group({ family: 'Alder Lake', socket: 'LGA1700', cpuid: '90675', microcode: '3E', stepping: 'H0', integratedGraphics: 'Intel UHD Graphics 730', minRatio: 8 }, [
    ['12100', gen(12, 'i3-12100'), 4, 8, 33, 41, 5, 12, 60],
    ['12400', gen(12, 'i5-12400'), 6, 12, 25, 40, 7.5, 18, 65],
  ]),
  ...group({ family: 'Alder Lake', socket: 'LGA1700', cpuid: '90672', microcode: '3E', stepping: 'C0', integratedGraphics: 'Intel UHD Graphics 770', minRatio: 8, l2ClusterKB: 2 * MB }, [
    ['12600k', gen(12, 'i5-12600K'), 10, 16, 37, 45, 9.5, 20, 125],
    ['12700k', gen(12, 'i7-12700K'), 12, 20, 36, 47, 12, 25, 125],
  ], true),
  ...group({ family: 'Raptor Lake', socket: 'LGA1700', cpuid: 'B0671', microcode: '137', stepping: 'B0', integratedGraphics: 'Intel UHD Graphics 770', minRatio: 8, l2ClusterKB: 4 * MB }, [
    ['13600k', gen(13, 'i5-13600K'), 14, 20, 35, 51, 20, 24, 125],
    ['13700k', gen(13, 'i7-13700K'), 16, 24, 34, 53, 24, 30, 125],
    ['13900k', gen(13, 'i9-13900K'), 24, 32, 30, 55, 32, 36, 125],
    ['13900ks', gen(13, 'i9-13900KS'), 24, 32, 32, 56, 32, 36, 150],
    ['14600k', 'Intel(R) Core(TM) i5-14600K', 14, 20, 35, 53, 20, 24, 125],
    ['14700k', 'Intel(R) Core(TM) i7-14700K', 20, 28, 34, 55, 28, 33, 125],
    ['14900ks', 'Intel(R) Core(TM) i9-14900KS', 24, 32, 32, 59, 32, 36, 150],
  ], true),
  ...group({ family: 'Arrow Lake', socket: 'LGA1851', cpuid: 'C0662', microcode: '122', stepping: 'B0', integratedGraphics: 'Intel Graphics', l2ClusterKB: 4 * MB }, [
    ['245k', 'Intel(R) Core(TM) Ultra 5 245K', 14, 14, 42, 50, 26, 24, 125],
    ['265k', 'Intel(R) Core(TM) Ultra 7 265K', 20, 20, 39, 52, 36, 30, 125],
  ]),
  ...group({ family: 'Skylake-SP', socket: 'LGA3647', cpuid: '50654', microcode: '2007006', stepping: 'H0' }, [
    ['w3175x', 'Intel(R) Xeon(R) W-3175X CPU @ 3.10GHz', 28, 56, 31, 38, 28, 38.5, 255],
    ['4110', 'Intel(R) Xeon(R) Silver 4110 CPU @ 2.10GHz', 8, 16, 21, 24, 8, 11, 85, 'U0'],
  ]),
  ...group({ family: 'Cascade Lake-SP', socket: 'LGA3647', cpuid: '50657', microcode: '5003707', stepping: 'B1' }, [
    ['6248r', 'Intel(R) Xeon(R) Gold 6248R CPU @ 3.00GHz', 24, 48, 30, 36, 24, 35.75, 205],
  ]),
  ...group({ family: 'Ice Lake-SP', socket: 'LGA4189', cpuid: '606A6', microcode: 'D0003F5', stepping: 'D2' }, [
    ['6330', 'Intel(R) Xeon(R) Gold 6330 CPU @ 2.00GHz', 28, 56, 20, 26, 35, 42, 205],
  ]),
  ...group({ family: 'Sapphire Rapids', socket: 'LGA4677', cpuid: '806F8', microcode: '2B0004D0', stepping: 'E3' }, [
    ['w53435x', 'Intel(R) Xeon(R) w5-3435X', 16, 32, 31, 45, 32, 45, 270],
    ['w72495x', 'Intel(R) Xeon(R) w7-2495X', 24, 48, 25, 42, 48, 45, 225],
  ]),
  ...group({ family: 'Broadwell-DE', socket: 'FCBGA1667', cpuid: '50663', microcode: '7000009', stepping: 'V2', minRatio: 8 }, [
    ['d1541', 'Intel(R) Xeon(R) CPU D-1541 @ 2.10GHz', 8, 16, 21, 21, 2, 12, 45],
  ]),
  ...group({ family: 'Bay Trail', socket: 'FCBGA1170', cpuid: '30678', microcode: '838', stepping: 'C0', integratedGraphics: 'Intel HD Graphics', bclkMHz: 83.33 }, [
    ['j1800', 'Intel(R) Celeron(R) CPU J1800 @ 2.41GHz', 2, 2, 29, 29, 1, 0, 10],
    ['j2900', 'Intel(R) Pentium(R) CPU J2900 @ 2.41GHz', 4, 4, 29, 29, 2, 0, 10],
  ]),
  ...group({ family: 'Braswell', socket: 'FCBGA1170', cpuid: '406C4', microcode: '411', stepping: 'D1', integratedGraphics: 'Intel HD Graphics 400', bclkMHz: 80 }, [
    ['j3160', 'Intel(R) Celeron(R) CPU J3160 @ 1.60GHz', 4, 4, 20, 20, 2, 0, 6],
  ]),
  ...group({ family: 'Apollo Lake', socket: 'FCBGA1296', cpuid: '506C9', microcode: '40', stepping: 'B1', integratedGraphics: 'Intel HD Graphics 505' }, [
    ['j4205', 'Intel(R) Pentium(R) CPU J4205 @ 1.50GHz', 4, 4, 15, 15, 2, 0, 10],
  ]),
  ...group({ family: 'Gemini Lake', socket: 'FCBGA1090', cpuid: '706A1', microcode: '40', stepping: 'B0', integratedGraphics: 'Intel UHD Graphics 600' }, [
    ['j4105', 'Intel(R) Celeron(R) J4105 CPU @ 1.50GHz', 4, 4, 15, 15, 4, 0, 10],
  ]),
  ...group({ family: 'Jasper Lake', socket: 'FCBGA1338', cpuid: '906C0', microcode: '24000024', stepping: 'A1', integratedGraphics: 'Intel UHD Graphics' }, [
    ['n5105', 'Intel(R) Celeron(R) N5105 @ 2.00GHz', 4, 4, 20, 20, 1.5, 4, 10],
  ]),
  ...group({ family: 'Alder Lake-N', socket: 'FCBGA1264', cpuid: 'B06E0', microcode: '1A', stepping: 'A0', integratedGraphics: 'Intel UHD Graphics' }, [
    ['n100', 'Intel(R) N100', 4, 4, 8, 29, 2, 6, 6],
  ]),
  ...group({ family: 'Avoton', socket: 'FCBGA1283', cpuid: '406D8', microcode: '12D', stepping: 'B0' }, [
    ['c2750', 'Intel(R) Atom(TM) CPU C2750 @ 2.40GHz', 8, 8, 24, 24, 4, 0, 20],
  ]),
  ...group({ family: 'Denverton', socket: 'FCBGA1310', cpuid: '506F1', microcode: '38', stepping: 'B1' }, [
    ['c3758', 'Intel(R) Atom(TM) CPU C3758 @ 2.20GHz', 8, 8, 22, 22, 16, 0, 25],
  ]),

  ...group({ family: 'Summit Ridge', socket: 'AM4', cpuid: '800F11', microcode: '8001138', stepping: 'B1' }, [
    ['1600', ryzen('5 1600', 'Six-Core'), 6, 12, 32, 32, 3, 16, 65],
    ['1800x', ryzen('7 1800X', 'Eight-Core'), 8, 16, 36, 36, 4, 16, 95],
  ]),
  ...group({ family: 'Raven Ridge', socket: 'AM4', cpuid: '810F10', microcode: '8101016', stepping: 'B0', integratedGraphics: 'AMD Radeon Vega 11 Graphics' }, [
    ['2400g', 'AMD Ryzen 5 2400G with Radeon Vega Graphics', 4, 8, 36, 36, 2, 4, 65],
  ]),
  ...group({ family: 'Pinnacle Ridge', socket: 'AM4', cpuid: '800F82', microcode: '800820D', stepping: 'B2' }, [
    ['2600', ryzen('5 2600', 'Six-Core'), 6, 12, 34, 34, 3, 16, 65],
    ['2700x', ryzen('7 2700X', 'Eight-Core'), 8, 16, 37, 37, 4, 16, 105],
  ]),
  ...group({ family: 'Picasso', socket: 'AM4', cpuid: '810F81', microcode: '8108109', stepping: 'B1', integratedGraphics: 'AMD Radeon RX Vega 11 Graphics' }, [
    ['3400g', 'AMD Ryzen 5 3400G with Radeon Vega Graphics', 4, 8, 37, 37, 2, 4, 65],
  ]),
  ...group({ family: 'Matisse', socket: 'AM4', cpuid: '870F10', microcode: '8701030', stepping: 'B0' }, [
    ['3600', ryzen('5 3600', '6-Core'), 6, 12, 36, 36, 3, 32, 65],
    ['3700x', ryzen('7 3700X', '8-Core'), 8, 16, 36, 36, 4, 32, 65],
    ['3900x', ryzen('9 3900X', '12-Core'), 12, 24, 38, 38, 6, 64, 105],
    ['3950x', ryzen('9 3950X', '16-Core'), 16, 32, 35, 35, 8, 64, 105],
  ]),
  ...group({ family: 'Renoir', socket: 'AM4', cpuid: '860F01', microcode: '860010D', stepping: 'A1', integratedGraphics: 'AMD Radeon Graphics' }, [
    ['4750g', 'AMD Ryzen 7 PRO 4750G with Radeon Graphics', 8, 16, 36, 36, 4, 8, 65],
  ]),
  ...group({ family: 'Vermeer', socket: 'AM4', cpuid: 'A20F10', microcode: 'A20102E', stepping: 'B0' }, [
    ['5600x', ryzen('5 5600X', '6-Core'), 6, 12, 37, 37, 3, 32, 65],
    ['5800x', ryzen('7 5800X', '8-Core'), 8, 16, 38, 38, 4, 32, 105],
    ['5900x', ryzen('9 5900X', '12-Core'), 12, 24, 37, 37, 6, 64, 105],
  ]),
  ...group({ family: 'Vermeer', socket: 'AM4', cpuid: 'A20F12', microcode: 'A201210', stepping: 'B2' }, [
    ['5700x', ryzen('7 5700X', '8-Core'), 8, 16, 34, 34, 4, 32, 65],
    ['5800x3d', ryzen('7 5800X3D', '8-Core'), 8, 16, 34, 34, 4, 96, 105],
  ]),
  ...group({ family: 'Cezanne', socket: 'AM4', cpuid: 'A50F00', microcode: 'A500011', stepping: 'A0', integratedGraphics: 'AMD Radeon Graphics' }, [
    ['5700g', 'AMD Ryzen 7 5700G with Radeon Graphics', 8, 16, 38, 38, 4, 16, 65],
  ]),
  ...group({ family: 'Raphael', socket: 'AM5', cpuid: 'A60F12', microcode: 'A60120A', stepping: 'B2', integratedGraphics: 'AMD Radeon Graphics' }, [
    ['7600x', ryzen('5 7600X', '6-Core'), 6, 12, 47, 47, 6, 32, 105],
    ['7700x', ryzen('7 7700X', '8-Core'), 8, 16, 45, 45, 8, 32, 105],
    ['7800x3d', ryzen('7 7800X3D', '8-Core'), 8, 16, 42, 42, 8, 96, 120],
    ['r7900x', ryzen('9 7900X', '12-Core'), 12, 24, 47, 47, 12, 64, 170],
    ['7950x3d', ryzen('9 7950X3D', '16-Core'), 16, 32, 42, 42, 16, 128, 120],
  ]),
  ...group({ family: 'Phoenix', socket: 'AM5', cpuid: 'A70F52', microcode: 'A705208', stepping: 'A2', integratedGraphics: 'AMD Radeon 760M Graphics' }, [
    ['8600g', 'AMD Ryzen 5 8600G w/ Radeon 760M Graphics', 6, 12, 43, 43, 6, 16, 65],
  ]),
  ...group({ family: 'Granite Ridge', socket: 'AM5', cpuid: 'B40F40', microcode: 'B404035', stepping: 'B0', integratedGraphics: 'AMD Radeon Graphics' }, [
    ['9600x', ryzen('5 9600X', '6-Core'), 6, 12, 39, 39, 6, 32, 65],
    ['9700x', ryzen('7 9700X', '8-Core'), 8, 16, 38, 38, 8, 32, 65],
    ['r9900x', ryzen('9 9900X', '12-Core'), 12, 24, 44, 44, 12, 64, 120],
    ['9950x3d', ryzen('9 9950X3D', '16-Core'), 16, 32, 43, 43, 16, 128, 170],
  ]),
  ...group({ family: 'Gulftown', socket: 'LGA1366', cpuid: '206C2', microcode: '1F', stepping: 'B1', bclkMHz: 400 / 3, minRatio: 12 }, [
    ['980x', 'Intel(R) Core(TM) i7 CPU       X 980  @ 3.33GHz', 6, 12, 25, 25, 1.5, 12, 130],
    ['990x', 'Intel(R) Core(TM) i7 CPU       X 990  @ 3.47GHz', 6, 12, 26, 26, 1.5, 12, 130],
    ['w3680', 'Intel(R) Xeon(R) CPU           W3680  @ 3.33GHz', 6, 12, 25, 25, 1.5, 12, 130],
    ['x5690', 'Intel(R) Xeon(R) CPU           X5690  @ 3.47GHz', 6, 12, 26, 26, 1.5, 12, 130],
  ]),
  ...group({ family: 'Bloomfield', socket: 'LGA1366', cpuid: '106A5', microcode: '1D', stepping: 'D0', bclkMHz: 400 / 3, minRatio: 12 }, [
    ['920', 'Intel(R) Core(TM) i7 CPU         920  @ 2.67GHz', 4, 8, 20, 20, 1, 8, 130],
    ['930', 'Intel(R) Core(TM) i7 CPU         930  @ 2.80GHz', 4, 8, 21, 21, 1, 8, 130],
    ['965', 'Intel(R) Core(TM) i7 CPU         965  @ 3.20GHz', 4, 8, 24, 24, 1, 8, 130],
  ]),
  ...group({ family: 'Lynnfield', socket: 'LGA1156', cpuid: '106E5', microcode: 'A', stepping: 'B1', bclkMHz: 400 / 3, minRatio: 9 }, [
    ['875k', 'Intel(R) Core(TM) i7 CPU       K 875  @ 2.93GHz', 4, 8, 22, 22, 1, 8, 95],
    ['860', 'Intel(R) Core(TM) i7 CPU         860  @ 2.80GHz', 4, 8, 21, 21, 1, 8, 95],
    ['750', 'Intel(R) Core(TM) i5 CPU         750  @ 2.67GHz', 4, 4, 20, 20, 1, 8, 95],
  ]),
  ...group({ family: 'Clarkdale', socket: 'LGA1156', cpuid: '20655', microcode: '7', stepping: 'K0', bclkMHz: 400 / 3, minRatio: 9, integratedGraphics: 'Intel HD Graphics' }, [
    ['655k', 'Intel(R) Core(TM) i5 CPU       K 655  @ 3.20GHz', 2, 4, 24, 24, 0.5, 4, 73],
    ['i3540', 'Intel(R) Core(TM) i3 CPU         540  @ 3.07GHz', 2, 4, 23, 23, 0.5, 4, 73],
  ]),
  ...group({ family: 'Yorkfield', socket: 'LGA775', cpuid: '1067A', microcode: 'A0B', stepping: 'E0', bclkMHz: 1000 / 3, minRatio: 6 }, [
    ['q9650', 'Intel(R) Core(TM)2 Quad CPU    Q9650  @ 3.00GHz', 4, 4, 9, 9, 12, 0, 95],
    ['q9550', 'Intel(R) Core(TM)2 Quad CPU    Q9550  @ 2.83GHz', 4, 4, 8.5, 8.5, 12, 0, 95],
  ]),
  ...group({ family: 'Wolfdale', socket: 'LGA775', cpuid: '1067A', microcode: 'A0B', stepping: 'E0', bclkMHz: 1000 / 3, minRatio: 6 }, [
    ['e8600', 'Intel(R) Core(TM)2 Duo CPU     E8600  @ 3.33GHz', 2, 2, 10, 10, 6, 0, 65],
    ['e8400', 'Intel(R) Core(TM)2 Duo CPU     E8400  @ 3.00GHz', 2, 2, 9, 9, 6, 0, 65],
  ]),
  ...group({ family: 'Kentsfield', socket: 'LGA775', cpuid: '6FB', microcode: 'BA', stepping: 'G0', bclkMHz: 800 / 3, minRatio: 6 }, [
    ['q6600', 'Intel(R) Core(TM)2 Quad CPU    Q6600  @ 2.40GHz', 4, 4, 9, 9, 8, 0, 95],
  ]),
  ...group({ family: 'Deneb', socket: 'AM3+', cpuid: '100F43', microcode: '10000C8', stepping: 'C3', bclkMHz: 200 }, [
    ['965be', 'AMD Phenom(tm) II X4 965 Processor', 4, 4, 17, 17, 2, 6, 125],
  ]),
  ...group({ family: 'Propus', socket: 'AM3+', cpuid: '100F53', microcode: '10000C8', stepping: 'C3', bclkMHz: 200 }, [
    ['640', 'AMD Athlon(tm) II X4 640 Processor', 4, 4, 15, 15, 2, 0, 95],
  ]),
  ...group({ family: 'Thuban', socket: 'AM3+', cpuid: '100FA0', microcode: '10000DC', stepping: 'E0', bclkMHz: 200 }, [
    ['1100t', 'AMD Phenom(tm) II X6 1100T Processor', 6, 6, 16.5, 16.5, 3, 6, 125],
  ]),
  ...group({ family: 'Zambezi', socket: 'AM3+', cpuid: '600F12', microcode: '600063E', stepping: 'B2', bclkMHz: 200 }, [
    ['fx8150', 'AMD FX(tm)-8150 Eight-Core Processor', 8, 8, 18, 18, 8, 8, 125],
  ]),
  ...group({ family: 'Vishera', socket: 'AM3+', cpuid: '600F20', microcode: '6000852', stepping: 'C0', bclkMHz: 200 }, [
    ['fx4300', 'AMD FX(tm)-4300 Quad-Core Processor', 4, 4, 19, 19, 4, 4, 95],
    ['fx6300', 'AMD FX(tm)-6300 Six-Core Processor', 6, 6, 17.5, 17.5, 6, 8, 95],
    ['fx9590', 'AMD FX(tm)-9590 Eight-Core Processor', 8, 8, 23.5, 23.5, 8, 8, 220],
  ]),
  ...group({ family: 'Llano', socket: 'FM1', cpuid: '300F10', microcode: '3000027', stepping: 'B0', integratedGraphics: 'AMD Radeon HD 6530D' }, [
    ['a43400', 'AMD A4-3400 APU with Radeon(tm) HD Graphics', 2, 2, 27, 27, 1, 0, 65, 'B0', 'AMD Radeon HD 6410D'],
    ['a63650', 'AMD A6-3650 APU with Radeon(tm) HD Graphics', 4, 4, 26, 26, 4, 0, 100],
  ]),
  ...group({ family: 'Trinity', socket: 'FM2', cpuid: '610F01', microcode: '600111F', stepping: 'A1', integratedGraphics: 'AMD Radeon HD 7660D' }, [
    ['a105800k', 'AMD A10-5800K APU with Radeon(tm) HD Graphics', 4, 4, 38, 38, 4, 0, 100],
  ]),
  ...group({ family: 'Richland', socket: 'FM2', cpuid: '610F31', microcode: '6001119', stepping: 'A1', integratedGraphics: 'AMD Radeon HD 8570D' }, [
    ['a86600k', 'AMD A8-6600K APU with Radeon(tm) HD Graphics', 4, 4, 39, 39, 4, 0, 100],
    ['a46300', 'AMD A4-6300 APU with Radeon(tm) HD Graphics', 2, 2, 37, 37, 1, 0, 65, 'A1', 'AMD Radeon HD 8370D'],
  ]),
  ...group({ family: 'Kaveri', socket: 'FM2+', cpuid: '630F01', microcode: '6003106', stepping: 'A1' }, [
    ['860k', 'AMD Athlon(tm) X4 860K Quad Core Processor', 4, 4, 37, 37, 4, 0, 95],
    ['a87600', 'AMD A8-7600 Radeon R7, 10 Compute Cores 4C+6G', 4, 4, 31, 31, 4, 0, 65, 'A1', 'AMD Radeon R7 Graphics'],
  ]),
  ...group({ family: 'Godavari', socket: 'FM2+', cpuid: '630F81', microcode: '6003106', stepping: 'B1', integratedGraphics: 'AMD Radeon R7 Graphics' }, [
    ['a107870k', 'AMD A10-7870K Radeon R7, 12 Compute Cores 4C+8G', 4, 4, 39, 39, 4, 0, 95],
  ]),
  ...group({ family: 'Kabini', socket: 'AM1', cpuid: '700F01', microcode: '700010F', stepping: 'A1', integratedGraphics: 'AMD Radeon R3 Graphics' }, [
    ['s3850', 'AMD Sempron(tm) 3850 APU with Radeon(tm) R3', 4, 4, 13, 13, 2, 0, 25],
  ]),
  ...group({ family: 'Zacate', socket: 'FT1', cpuid: '500F20', microcode: '5000119', stepping: 'C0', integratedGraphics: 'AMD Radeon HD 6320' }, [
    ['e450', 'AMD E-450 APU with Radeon(tm) HD Graphics', 2, 2, 16.5, 16.5, 1, 0, 18],
  ]),
  ...group({ family: 'Whitehaven', socket: 'TR4', cpuid: '800F11', microcode: '8001137', stepping: 'B1' }, [
    ['1920x', tr('1920X', '12-Core Processor'), 12, 24, 35, 35, 6, 32, 180],
  ]),
  ...group({ family: 'Colfax', socket: 'TR4', cpuid: '800F82', microcode: '800820D', stepping: 'B2' }, [
    ['2950x', tr('2950X', '16-Core Processor'), 16, 32, 35, 35, 8, 32, 180],
    ['2990wx', tr('2990WX', '32-Core Processor'), 32, 64, 30, 30, 16, 64, 250],
  ]),
  ...group({ family: 'Castle Peak', socket: 'sTRX4', cpuid: '830F10', microcode: '830104D', stepping: 'B0' }, [
    ['t3960x', tr('3960X', '24-Core Processor'), 24, 48, 38, 38, 12, 128, 280],
    ['3990x', tr('3990X', '64-Core Processor'), 64, 128, 29, 29, 32, 256, 280],
  ]),
  ...group({ family: 'Chagall', socket: 'sWRX8', cpuid: 'A00F82', microcode: 'A008209', stepping: 'B2' }, [
    ['5975wx', tr('PRO 5975WX', '32-Cores'), 32, 64, 36, 36, 16, 128, 280],
  ]),
  ...group({ family: 'Storm Peak', socket: 'sTR5', cpuid: 'A10F81', microcode: 'A108108', stepping: 'B1' }, [
    ['7960x', tr('7960X', '24-Cores'), 24, 48, 42, 42, 24, 128, 350],
    ['7970x', tr('7970X', '32-Cores'), 32, 64, 40, 40, 32, 128, 350],
  ]),
  ...group({ family: 'Shimada Peak', socket: 'sTR5', cpuid: 'B00F81', microcode: 'B008121', stepping: 'B0' }, [
    ['9980x', tr('9980X', '64-Cores'), 64, 128, 32, 32, 64, 256, 350],
  ]),
  ...group({ family: 'Naples', socket: 'SP3', cpuid: '800F12', microcode: '800126E', stepping: 'B2' }, [
    ['7551', 'AMD EPYC 7551 32-Core Processor', 32, 64, 20, 20, 16, 64, 180],
  ]),
  ...group({ family: 'Rome', socket: 'SP3', cpuid: '830F10', microcode: '830104D', stepping: 'B0' }, [
    ['7702', 'AMD EPYC 7702 64-Core Processor', 64, 128, 20, 20, 32, 256, 200],
  ]),
  ...group({ family: 'Milan', socket: 'SP3', cpuid: 'A00F11', microcode: 'A0011D5', stepping: 'B1' }, [
    ['7763', 'AMD EPYC 7763 64-Core Processor', 64, 128, 24.5, 24.5, 32, 256, 280],
  ]),
  ...group({ family: 'Genoa', socket: 'SP5', cpuid: 'A10F11', microcode: 'A101148', stepping: 'B1' }, [
    ['9354', 'AMD EPYC 9354 32-Core Processor', 32, 64, 32.5, 32.5, 32, 256, 280],
  ]),
];
