import type { HardwarePreset, StorageDevice } from '@aptio/contracts';
import { cpuInfo, cpuState } from './cpus.ts';
import { drive, KITS, slots } from './parts.ts';
import type { DriveId, KitId } from './parts.ts';

const WINDOWS = 'Windows Boot Manager';

/** Disks of a further system: the first one holds the operating system. */
const DISKS: Record<string, [DriveId, string][]> = {
  office: [['crucialMx100', 'SATA6G_1'], ['seagate2tb', 'SATA6G_2'], ['lgDvd', 'SATA6G_3']],
  oneSsd: [['samsung850evo', 'SATA6G_1'], ['sandiskUsb', 'USB1']],
  hdd: [['wdBlack1tb', 'SATA6G_1'], ['asusDvd', 'SATA6G_2'], ['kingstonUsb', 'USB1']],
  raid: [['intel530', 'SATA6G_1'], ['wdRed4tb', 'SATA6G_2'], ['wdRed4tb', 'SATA6G_3'], ['lgDvd', 'SATA6G_4']],
  nvme3: [['samsung970evo', 'M2_1'], ['crucialMx500', 'SATA6G_1'], ['seagate4tb', 'SATA6G_2']],
  nvme4: [['wdSn850x', 'M2_1'], ['samsung980pro', 'M2_2'], ['samsung870evo', 'SATA6G_1']],
  nvme5: [['crucialT705', 'M2_1'], ['kingstonKc3000', 'M2_2'], ['sandiskUsb', 'USB1']],
  server: [['samsungPm883', 'SATA_0'], ['toshiba8tb', 'SATA_1'], ['toshiba8tb', 'SATA_2']],
};

interface Further { from: string; cpu: string; kit: KitId; modules: number; disks: keyof typeof DISKS; slotCount?: 2 | 4 | 6 | 8; chipsets?: RegExp[]; board?: { manufacturer: string; model: string; chipset: string }; id?: string; label?: string }

/** The same kind of board as an existing preset with another processor, memory and drives. */
function further(base: readonly HardwarePreset[], f: Further): HardwarePreset {
  const from = base.find((p) => p.id === f.from);
  if (!from) throw new Error(`Unknown preset ${f.from}`);
  const state = structuredClone(from.state) as HardwarePreset['state'];
  const kit = KITS[f.kit];
  const active = kit.profiles.at(-1)!;
  state.cpu = cpuState(f.cpu);
  state.memory = {
    generation: kit.generation, slots: slots(f.kit, f.slotCount ?? (state.memory.slots.length as 2 | 4 | 6 | 8), f.modules), speedMTs: active.speedMTs,
    timings: { ...active.timings, cr: kit.generation === 'DDR3' ? 1 : 2 }, profiles: structuredClone(kit.profiles), activeProfile: active.id,
  };
  state.voltages['dram'] = active.voltage;
  state.storage = DISKS[f.disks]!.map(([part, port], i): StorageDevice => drive(`d${i + 1}`, part, port, i === 0 ? WINDOWS : undefined));
  if (f.board) state.board = { ...state.board, ...f.board };
  const info = cpuInfo(state.cpu.model)!;
  const name = info.model.replace(/\((R|TM)\)/gi, '').replace(/^\d+th Gen /, '').replace(/^(Intel|AMD) /, '').replace(/ @.*$/, '')
    .replace(/ CPU| APU| Processor| \S+-Cores?| Quad Core/g, '').replace(/ (with|w\/) Radeon.*$| Radeon R7,.*$/, '').trim();
  const place = f.label ?? (/\(([^)]*)\)$/.exec(from.label)?.[1] ?? info.socket);
  return {
    id: f.id ?? `${f.from.split('-')[0]}-${f.cpu}-${kit.generation.toLowerCase()}`,
    label: `${name}, ${(kit.moduleMB * f.modules) / 1024} GB ${kit.generation}-${active.speedMTs} (${place})`,
    sockets: [info.socket], chipsets: f.chipsets ?? from.chipsets, state,
  };
}

const list = (from: string, disks: Further['disks'], rows: readonly [cpu: string, kit: KitId, modules: number][]): Further[] => rows.map(([cpu, kit, modules]) => ({ from, disks, cpu, kit, modules }));

/** They follow the first system of each platform, which stays the one a board starts with. */
export function morePresets(base: readonly HardwarePreset[]): HardwarePreset[] {
  const all: Further[] = [
    ...list('x58-980x', 'hdd', [['990x', 'ddr3_2133', 3], ['920', 'ddr3_1333', 3], ['930', 'ddr3_1600', 6], ['965', 'ddr3_1866', 3], ['w3680', 'ddr3_1600lp', 3], ['x5690', 'ddr3_1333', 6]]),
    ...list('p55-875k', 'hdd', [['860', 'ddr3_1600', 4], ['750', 'ddr3_1333', 2], ['655k', 'ddr3_1866', 2], ['i3540', 'ddr3_1333', 2]]),
    ...list('p45-q9650', 'hdd', [['q6600', 'ddr3_1333', 2], ['e8600', 'ddr3_1600', 2], ['e8400', 'ddr3_1333', 2], ['q9550', 'ddr3_1333', 4]]),
    ...list('z68-2600k', 'hdd', [['2500k', 'ddr3_1866', 2], ['2700k', 'ddr3_2133', 4], ['2100', 'ddr3_1333', 2]]),
    ...list('z77-3770k', 'office', [['3570k', 'ddr3_1866', 2], ['3220', 'ddr3_1333', 2], ['e31230v2', 'ddr3_1600lp', 4], ['2600k', 'ddr3_2133', 4]]),
    ...list('x79-4930k', 'raid', [['3930k', 'ddr3_1866', 4], ['3960x', 'ddr3_2133', 8], ['4960x', 'ddr3_2400', 4], ['3820', 'ddr3_1600', 4], ['e52697v2', 'ddr3_1600lp', 8]]),
    ...list('z97-4790k', 'oneSsd', [['4690k', 'ddr3_1866', 2], ['4770k', 'ddr3_2666', 2], ['g3258', 'ddr3_1600', 2], ['5775c', 'ddr3_2400', 2]]),
    ...list('x99-5960x', 'raid', [['5820k', 'ddr4_2400', 4], ['5930k', 'ddr4_3000q', 8], ['6800k', 'ddr4_3200q', 4], ['6950x', 'ddr4_3200q', 8], ['e52680v4', 'ddr4_2133r', 8]]),
    ...list('x299-7900x', 'nvme3', [['7820x', 'ddr4_3600b', 4], ['7980xe', 'ddr4_3200q', 8], ['7740x', 'ddr4_4000', 2], ['9980xe', 'ddr4_3600', 4], ['10980xe', 'ddr4_4000', 4]]),
    ...list('z170-6700k', 'oneSsd', [['6600k', 'ddr4_2666', 2], ['6100', 'ddr4_2133', 2]]),
    ...list('z270-7700k', 'nvme3', [['7600k', 'ddr4_3000', 2], ['7350k', 'ddr4_2400', 2], ['6700k', 'ddr4_3600b', 2]]),
    ...list('z370-8700k', 'nvme3', [['8600k', 'ddr4_3000', 2], ['8086k', 'ddr4_4000', 2], ['8350k', 'ddr4_2666', 2]]),
    ...list('z390-9900k', 'nvme3', [['9700k', 'ddr4_3200', 4], ['9600k', 'ddr4_3000', 2], ['9900ks', 'ddr4_4266', 2], ['8700k', 'ddr4_3600b', 2]]),
    ...list('z490-10900k', 'nvme3', [['10700k', 'ddr4_3600b', 2], ['10600k', 'ddr4_3200', 2], ['10400', 'ddr4_2666', 2], ['10100', 'ddr4_2400', 1]]),
    ...list('z590-11900k', 'nvme4', [['11700k', 'ddr4_3600b', 2], ['11600k', 'ddr4_3200', 4], ['11400', 'ddr4_3200', 2], ['10900k', 'ddr4_4266', 2]]),
    ...list('z690-12900k-ddr5', 'nvme4', [['12700k', 'ddr5_5600', 2], ['12600k', 'ddr5_5200', 2], ['12100', 'ddr5_4800', 2]]),
    ...list('z690-12900k-ddr4', 'nvme4', [['12700k', 'ddr4_3200', 4], ['12600k', 'ddr4_3600b', 2], ['12400', 'ddr4_3200', 2], ['13600k', 'ddr4_3600', 2], ['14900k', 'ddr4_4000', 2]]),
    ...list('z790-14900k', 'nvme5', [['14700k', 'ddr5_6400', 2], ['14600k', 'ddr5_6000', 2], ['13900k', 'ddr5_6400', 4], ['13700k', 'ddr5_5600', 2], ['13600k', 'ddr5_5200', 2], ['14900ks', 'ddr5_8000', 2]]),
    ...list('z890-285k', 'nvme5', [['265k', 'ddr5_7200', 2], ['245k', 'ddr5_6400', 2], ['285k', 'ddr5_6400d', 2]]),
    ...list('x570-5950x', 'nvme4', [['5800x3d', 'ddr4_3600b', 2], ['5600x', 'ddr4_3200', 2], ['5900x', 'ddr4_3600n', 4], ['3900x', 'ddr4_3600', 2], ['3600', 'ddr4_3000', 2],
      ['2700x', 'ddr4_3200c14', 2], ['1800x', 'ddr4_2666', 2], ['1600', 'ddr4_2400', 2], ['5700g', 'ddr4_3200', 2], ['4750g', 'ddr4_3200', 2], ['3400g', 'ddr4_2666', 2], ['2400g', 'ddr4_2400', 2]]),
    ...list('x870e-9950x', 'nvme5', [['9950x3d', 'ddr5_6000h', 2], ['9700x', 'ddr5_5600', 2], ['9600x', 'ddr5_5200', 2], ['7800x3d', 'ddr5_6000n', 2], ['7600x', 'ddr5_5200', 2], ['8600g', 'ddr5_8000', 2]]),
    ...list('990fx-fx8350', 'hdd', [['fx8150', 'ddr3_1866', 2], ['fx6300', 'ddr3_1600', 2], ['fx9590', 'ddr3_2133', 4], ['1100t', 'ddr3_1333', 4], ['965be', 'ddr3_1333', 2], ['640', 'ddr3_1333', 2]]),
    ...list('a75-3870k', 'hdd', [['a63650', 'ddr3_1333', 2], ['a43400', 'ddr3_1333', 1]]),
    ...list('a85x-6800k', 'office', [['a105800k', 'ddr3_1866', 2], ['a86600k', 'ddr3_1600', 2], ['a46300', 'ddr3_1333', 1]]),
    ...list('a88x-7850k', 'office', [['a107870k', 'ddr3_2133', 2], ['860k', 'ddr3_1866', 2], ['a87600', 'ddr3_1600', 2], ['a106800k', 'ddr3_2133', 2]]),
    ...list('am1-5350', 'oneSsd', [['s3850', 'ddr3_1333', 1]]),
    ...list('a50m-e350', 'hdd', [['e450', 'ddr3_1333', 2]]),
    ...list('x399-1950x', 'nvme3', [['1920x', 'ddr4_2666', 4], ['2950x', 'ddr4_3200q', 8], ['2990wx', 'ddr4_3200', 8]]),
    ...list('trx40-3970x', 'nvme4', [['t3960x', 'ddr4_3600b', 4], ['3990x', 'ddr4_3600', 8]]),
    ...list('trx50-7980x', 'nvme5', [['7970x', 'ddr5_5200', 4], ['7960x', 'ddr5_4800', 4], ['9980x', 'ddr5_6400', 4]]),
    ...list('sp3-7302', 'server', [['7702', 'ddr4_3200r', 8], ['7763', 'ddr4_3200r', 8], ['7551', 'ddr4_2133r', 8]]),
    ...list('w790-3495x', 'nvme5', [['w53435x', 'ddr5_4800', 4], ['w72495x', 'ddr5_5600', 4]]),
    ...list('j1900-soc', 'oneSsd', [['j2900', 'ddr3_1333', 2], ['j1800', 'ddr3_1333', 1]]),
    ...list('j3455-soc', 'oneSsd', [['j4205', 'ddr3_1600lp', 2]]),
    ...list('c2550-soc', 'server', [['c2750', 'ddr3_1600lp', 4]]),
    // Platforms of their own. Boards with a soldered processor are known by its CPUID or family.
    { from: 'j1900-soc', cpu: 'j3160', kit: 'ddr3_1600lp', modules: 2, disks: 'oneSsd', id: 'j3160-soc', label: 'Braswell', board: { manufacturer: 'ASRock', model: 'J3160-ITX', chipset: '' } },
    { from: 'j3455-soc', cpu: 'j4105', kit: 'ddr4_2400', modules: 2, disks: 'oneSsd', id: 'j4105-soc', label: 'Gemini Lake', board: { manufacturer: 'ASRock', model: 'J4105-ITX', chipset: '' } },
    { from: 'j3455-soc', cpu: 'n5105', kit: 'ddr4_3200j', modules: 2, disks: 'oneSsd', id: 'n5105-soc', label: 'Jasper Lake', board: { manufacturer: 'ASRock', model: 'N5105-ITX', chipset: '' } },
    { from: 'j3455-soc', cpu: 'n100', kit: 'ddr4_3200j', modules: 1, disks: 'nvme3', id: 'n100-soc', label: 'Alder Lake-N', board: { manufacturer: 'ASRock', model: 'N100M', chipset: '' } },
    { from: 'c2550-soc', cpu: 'c3758', kit: 'ddr4_2133r', modules: 2, disks: 'server', id: 'c3758-soc', label: 'Denverton', board: { manufacturer: 'Supermicro', model: 'A2SDi-8C-HLN4F', chipset: '' } },
    { from: 'x299-7900x', cpu: 'w3175x', kit: 'ddr4_2666r', modules: 6, disks: 'nvme3', id: 'c621-w3175x', label: 'C621', chipsets: [/^C62[0-9]$/i], board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'ROG DOMINUS EXTREME', chipset: 'C621' } },
    { from: 'x299-7900x', cpu: '4110', kit: 'ddr4_2666r', modules: 4, disks: 'server', id: 'c621-4110', label: 'C621', chipsets: [/^C62[0-9]$/i], board: { manufacturer: 'Supermicro', model: 'X11SPL-F', chipset: 'C621' } },
    { from: 'x299-7900x', cpu: '6248r', kit: 'ddr4_2666r', modules: 8, disks: 'server', id: 'c621-6248r', label: 'C621', chipsets: [/^C62[0-9]$/i], board: { manufacturer: 'Supermicro', model: 'X11SPL-F', chipset: 'C621' } },
    { from: 'x299-7900x', cpu: '6330', kit: 'ddr4_3200r', modules: 8, disks: 'server', id: 'c621a-6330', label: 'C621A', chipsets: [/^C62[0-9]$/i], board: { manufacturer: 'Supermicro', model: 'X12SPL-F', chipset: 'C621A' } },
    { from: 'trx40-3970x', cpu: '5975wx', kit: 'ddr4_3200r', modules: 8, disks: 'nvme4', id: 'wrx80-5975wx', label: 'WRX80', chipsets: [/^WRX80E?$/i], board: { manufacturer: 'ASRock', model: 'WRX80 Creator', chipset: 'WRX80' } },
    { from: 'sp3-7302', cpu: '9354', kit: 'ddr5_4800r', modules: 8, disks: 'server', id: 'sp5-9354', label: 'SP5', chipsets: [/^SP5$/i], board: { manufacturer: 'ASRockRack', model: 'GENOAD8X-2T/BCM', chipset: 'SP5' } },
  ];
  return all.map((f) => further(base, f));
}
