import type { FanHeader, HardwarePreset, HardwareState, StorageDevice } from '@aptio/contracts';
import type { SimulatedBoard } from './board.ts';
import { cpuState } from './cpus.ts';
import { drive, fan, KITS, slots } from './parts.ts';
import type { KitId } from './parts.ts';
import { morePresets } from './more-presets.ts';

interface Spec {
  id: string;
  label: string;
  socket: string;
  chipsets: RegExp[];
  cpu: string;
  kit: KitId;
  slotCount: 2 | 4 | 6 | 8;
  modules: number;
  /** Profile the memory runs at. */
  profile?: string;
  board: Omit<SimulatedBoard, 'biosVersion' | 'biosDate'> & { biosVersion?: string; biosDate?: string };
  temps: { cpu: number; board: number; chipset: number; vrm?: number };
  volts: Record<string, number>;
  storage: StorageDevice[];
  cooling: FanHeader[];
}

const LGA1700 = /^(Z690|H670|B660|H610|W680|Q670|Z790|H770|B760)$/i;
const WINDOWS = 'Windows Boot Manager';

function build(s: Spec): HardwarePreset {
  const k = KITS[s.kit];
  const active = k.profiles.find((p) => p.id === (s.profile ?? 'oc1')) ?? k.profiles[0]!;
  const temperatures: Record<string, number> = { cpu: s.temps.cpu, board: s.temps.board, chipset: s.temps.chipset, ...(s.temps.vrm ? { vrm: s.temps.vrm } : {}) };
  const state: Omit<HardwareState, 'presetId' | 'clockMs'> = {
    cpu: cpuState(s.cpu),
    memory: {
      generation: k.generation,
      slots: slots(s.kit, s.slotCount, s.modules),
      speedMTs: active.speedMTs,
      timings: { ...active.timings, cr: k.generation === 'DDR3' ? 1 : 2 },
      profiles: structuredClone(k.profiles) as HardwareState['memory']['profiles'],
      activeProfile: active.id,
    },
    storage: s.storage,
    cooling: s.cooling,
    // Empty until the firmware supplies them (presetFromIdentity).
    board: { biosVersion: '', biosDate: '', ...s.board } as SimulatedBoard,
    voltages: { '12v': 12.096, '5v': 5.04, '3v3': 3.312, vbat: 3.024, dram: active.voltage, ...s.volts },
    temperatures,
  };
  return { id: s.id, label: s.label, sockets: [s.socket], chipsets: s.chipsets, state };
}

function cooling(cpuTemp: number, boardTemp: number, pump = false): FanHeader[] {
  return [
    fan('cpu_fan', 'CPU_FAN', 'cpu', true, 2000, 'cpu', cpuTemp),
    fan('cpu_opt', 'CPU_OPT', 'cpu', false, 2000, 'cpu', cpuTemp),
    fan('cha_fan1', 'CHA_FAN1', 'chassis', true, 1500, 'board', boardTemp),
    fan('cha_fan2', 'CHA_FAN2', 'chassis', true, 1500, 'board', boardTemp),
    fan('cha_fan3', 'CHA_FAN3', 'chassis', false, 1500, 'board', boardTemp),
    fan('pump', 'AIO_PUMP', 'pump', pump, 2800, 'cpu', cpuTemp),
  ];
}

const MAC = '02-00-00-12-34-56';

/**
 * Complete systems. Sensor values are plausible idle values, not measurements of these boards.
 * The MAC address is from the locally administered range, so it belongs to nobody.
 */
const FIRST: readonly HardwarePreset[] = [
  build({
    id: 'x58-980x', label: 'Core i7-980X, 12 GB DDR3-1600 (X58)', socket: 'LGA1366', chipsets: [/^X58$/i, /^55[02]0$/],
    cpu: '980x', kit: 'ddr3_1600', slotCount: 6, modules: 3, board: { manufacturer: 'ASUSTeK Computer INC.', model: 'Rampage III Extreme', revision: 'Rev 1.xx', chipset: 'X58', lanMac: MAC },
    temps: { cpu: 36, board: 31, chipset: 48 }, volts: { vcore: 1.208, pll: 1.804, vccio: 1.204, ioh: 1.114, ioh_pcie: 1.512, pch: 1.114, ich_pcie: 1.512 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA3G_3')],
    cooling: cooling(36, 31),
  }),
  build({
    id: 'p55-875k', label: 'Core i7-875K, 8 GB DDR3-1600 (P55)', socket: 'LGA1156', chipsets: [/^(P55|H55|H57|Q57)$/i, /^34[0245]0$/],
    cpu: '875k', kit: 'ddr3_1600', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK Computer INC.', model: 'Maximus III Formula', revision: 'Rev 1.xx', chipset: 'P55', lanMac: MAC },
    temps: { cpu: 35, board: 30, chipset: 45 }, volts: { vcore: 1.192, pll: 1.804, vccio: 1.102, pch: 1.05 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA3G_3')],
    cooling: cooling(35, 30),
  }),
  build({
    id: 'p45-q9650', label: 'Core 2 Quad Q9650, 8 GB DDR3-1333 (P45)', socket: 'LGA775', chipsets: [/^(P35|P43|P45|G31|G33|G35|G41|G43|G45|Q35|Q45|X38|X48)$/i],
    cpu: 'q9650', kit: 'ddr3_1333', profile: 'jedec', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK Computer INC.', model: 'P5Q3', revision: 'Rev 1.xx', chipset: 'P45', lanMac: MAC },
    temps: { cpu: 38, board: 32, chipset: 46 }, volts: { vcore: 1.224, pll: 1.504, vccio: 1.208, soc: 1.114, pch: 1.114 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA3G_3')],
    cooling: cooling(38, 32),
  }),
  build({
    id: 'z68-2600k', label: 'Core i7-2600K, 8 GB DDR3-1600 (Z68)', socket: 'LGA1155', chipsets: [/^[ZPHQB]6[1578]$/i, /^C20[246]$/i],
    cpu: '2600k', kit: 'ddr3_1600', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'P8Z68-V', revision: 'Rev 1.xx', chipset: 'Z68', lanMac: MAC },
    temps: { cpu: 38, board: 30, chipset: 46 }, volts: { vcore: 1.232, vccio: 1.05, vccsa: 0.925, pch: 1.05 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA3G_3')],
    cooling: cooling(38, 30),
  }),
  build({
    id: 'z77-3770k', label: 'Core i7-3770K, 16 GB DDR3-2400 (Z77)', socket: 'LGA1155', chipsets: [/^[ZHQB]7[157]$/i, /^C216$/i],
    cpu: '3770k', kit: 'ddr3_2400', slotCount: 4, modules: 2, board: { manufacturer: 'Gigabyte Technology Co., Ltd.', model: 'Z77X-UP7', revision: '1.0', chipset: 'Z77', lanMac: MAC },
    temps: { cpu: 36, board: 29, chipset: 42 }, volts: { vcore: 1.104, vccio: 1.05, vccsa: 0.925, pch: 1.05 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA3G_3')],
    cooling: cooling(36, 29),
  }),
  build({
    id: 'x79-4930k', label: 'Core i7-4930K, 16 GB DDR3-2133 (X79)', socket: 'LGA2011', chipsets: [/^X79$/i, /^C60[0-9]$/i],
    cpu: '4930k', kit: 'ddr3_2133', slotCount: 8, modules: 4, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'RAMPAGE IV EXTREME', revision: 'Rev 1.xx', chipset: 'X79', lanMac: MAC },
    temps: { cpu: 37, board: 31, chipset: 48 }, volts: { vcore: 1.12, vccio: 1.05, vccsa: 0.92, pch: 1.1 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA3G_3')],
    cooling: cooling(37, 31, true),
  }),
  build({
    id: 'z97-4790k', label: 'Core i7-4790K, 16 GB DDR3-2400 (Z97)', socket: 'LGA1150', chipsets: [/^[ZHQB]8[157]$/i, /^[ZH]97$/i, /^C22[246]$/i],
    cpu: '4790k', kit: 'ddr3_2400', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'MAXIMUS VII HERO', revision: 'Rev 1.xx', chipset: 'Z97', lanMac: MAC },
    temps: { cpu: 38, board: 30, chipset: 44 }, volts: { vcore: 1.184, vccin: 1.792, vccsa: 0.848, pch: 1.05, cache: 1.152 },
    storage: [drive('d1', 'samsung850evo', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA6G_3')],
    cooling: cooling(38, 30),
  }),
  build({
    id: 'x99-5960x', label: 'Core i7-5960X, 16 GB DDR4-3000 (X99)', socket: 'LGA2011-3', chipsets: [/^X99$/i, /^C61[0-9]$/i],
    cpu: '5960x', kit: 'ddr4_3000q', slotCount: 8, modules: 4, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'RAMPAGE V EXTREME', revision: 'Rev 1.xx', chipset: 'X99', lanMac: MAC },
    temps: { cpu: 36, board: 30, chipset: 45 }, volts: { vcore: 1.056, vccin: 1.792, vccsa: 0.944, vccio: 1.05, pch: 1.05, cache: 1.056 },
    storage: [drive('n1', 'samsung950pro', 'M.2_1', WINDOWS), drive('d2', 'samsung850evo', 'SATA6G_1'), drive('d3', 'wdBlue1tb', 'SATA6G_2')],
    cooling: cooling(36, 30, true),
  }),
  build({
    id: 'x299-7900x', label: 'Core i9-7900X, 32 GB DDR4-3200 (X299)', socket: 'LGA2066', chipsets: [/^X299$/i, /^C42[0-9]$/i],
    cpu: '7900x', kit: 'ddr4_3200q', slotCount: 8, modules: 4, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'ROG RAMPAGE VI EXTREME', revision: 'Rev 1.xx', chipset: 'X299', lanMac: MAC },
    temps: { cpu: 38, board: 31, chipset: 47, vrm: 43 }, volts: { vcore: 1.04, vccin: 1.792, vccsa: 0.88, vccio: 1.02, pch: 1.0, cache: 0.95 },
    storage: [drive('n1', 'samsung970evo', 'M.2_1', WINDOWS), drive('d2', 'samsung850evo', 'SATA6G_1'), drive('d3', 'wdBlue1tb', 'SATA6G_2')],
    cooling: cooling(38, 31, true),
  }),
  build({
    id: 'z170-6700k', label: 'Core i7-6700K, 16 GB DDR4-3200 (Z170)', socket: 'LGA1151', chipsets: [/^(Z170|H170|B150|Q170|H110|C23[26])$/i],
    cpu: '6700k', kit: 'ddr4_3200', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'MAXIMUS VIII HERO', revision: 'Rev 1.xx', chipset: 'Z170', lanMac: MAC },
    temps: { cpu: 34, board: 29, chipset: 42 }, volts: { vcore: 1.248, vccio: 0.952, vccsa: 1.056, pch: 1.0 },
    storage: [drive('n1', 'samsung950pro', 'M.2', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_1'), drive('d3', 'asusDvd', 'SATA6G_2')],
    cooling: cooling(34, 29, true),
  }),
  build({
    id: 'z270-7700k', label: 'Core i7-7700K, 16 GB DDR4-3200 (Z270)', socket: 'LGA1151', chipsets: [/^(Z270|H270|B250|Q270)$/i],
    cpu: '7700k', kit: 'ddr4_3200c14', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'MAXIMUS IX HERO', revision: 'Rev 1.xx', chipset: 'Z270', lanMac: MAC },
    temps: { cpu: 38, board: 30, chipset: 43 }, volts: { vcore: 1.232, vccio: 1.016, vccsa: 1.12, pch: 1.0 },
    storage: [drive('n1', 'samsung970evo', 'M.2_1', WINDOWS), drive('d2', 'samsung850evo', 'SATA6G_1'), drive('d3', 'wdBlue1tb', 'SATA6G_2')],
    cooling: cooling(38, 30, true),
  }),
  build({
    id: 'z370-8700k', label: 'Core i7-8700K, 16 GB DDR4-3200 (Z370)', socket: 'LGA1151', chipsets: [/^(Z370|H370|B360|B365|H310|Q370|C24[26])$/i],
    cpu: '8700k', kit: 'ddr4_3200c14', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'ROG MAXIMUS X HERO', revision: 'Rev 1.xx', chipset: 'Z370', lanMac: MAC },
    temps: { cpu: 36, board: 30, chipset: 43 }, volts: { vcore: 1.184, vccio: 1.008, vccsa: 1.104, pch: 1.0 },
    storage: [drive('n1', 'samsung970evo', 'M.2_1', WINDOWS), drive('d2', 'samsung850evo', 'SATA6G_1'), drive('d3', 'wdBlue1tb', 'SATA6G_2')],
    cooling: cooling(36, 30, true),
  }),
  build({
    id: 'z390-9900k', label: 'Core i9-9900K, 32 GB DDR4-3600 (Z390)', socket: 'LGA1151', chipsets: [/^(Z390|Z370)$/i],
    cpu: '9900k', kit: 'ddr4_3600', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'ROG MAXIMUS XI HERO', revision: 'Rev 1.xx', chipset: 'Z390', lanMac: MAC },
    temps: { cpu: 37, board: 30, chipset: 45, vrm: 41 }, volts: { vcore: 1.172, vccio: 0.95, vccsa: 1.05, pch: 1.05 },
    storage: [drive('n1', 'samsung970evo', 'M.2_1', WINDOWS), drive('d2', 'samsung870evo', 'SATA6G_1'), drive('d3', 'seagate4tb', 'SATA6G_2')],
    cooling: cooling(37, 30, true),
  }),
  build({
    id: 'z490-10900k', label: 'Core i9-10900K, 32 GB DDR4-3600 (Z490)', socket: 'LGA1200', chipsets: [/^(Z490|H470|B460|H410|W480|Z590|B560|H570|H510)$/i],
    cpu: '10900k', kit: 'ddr4_3600', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'ROG MAXIMUS XII HERO (WI-FI)', revision: 'Rev 1.xx', chipset: 'Z490', lanMac: MAC },
    temps: { cpu: 36, board: 30, chipset: 46, vrm: 41 }, volts: { vcore: 1.252, vccio: 0.95, vccsa: 1.05, pch: 1.05 },
    storage: [drive('n1', 'samsung980pro', 'M.2_1', WINDOWS), drive('d2', 'samsung870evo', 'SATA6G_1'), drive('d3', 'seagate4tb', 'SATA6G_2')],
    cooling: cooling(36, 30, true),
  }),
  build({
    id: 'z590-11900k', label: 'Core i9-11900K, 32 GB DDR4-3600 (Z590)', socket: 'LGA1200', chipsets: [/^(Z590|B560|H570|H510|W580|Z490|C25[26])$/i],
    cpu: '11900k', kit: 'ddr4_3600', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'ROG MAXIMUS XIII HERO', revision: 'Rev 1.xx', chipset: 'Z590', lanMac: MAC },
    temps: { cpu: 38, board: 30, chipset: 47, vrm: 42 }, volts: { vcore: 1.31, vccio: 1.05, vccsa: 1.05, pch: 1.05 },
    storage: [drive('n1', 'samsung980pro', 'M.2_1', WINDOWS), drive('d2', 'samsung870evo', 'SATA6G_1'), drive('d3', 'seagate4tb', 'SATA6G_2')],
    cooling: cooling(38, 30, true),
  }),
  build({
    id: 'z690-12900k-ddr5', label: 'Core i9-12900K, 32 GB DDR5-6000 (Z690)', socket: 'LGA1700', chipsets: [LGA1700],
    cpu: '12900k', kit: 'ddr5_6000', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'ROG MAXIMUS Z690 HERO', revision: 'Rev 1.xx', chipset: 'Z690', lanMac: MAC },
    temps: { cpu: 34, board: 29, chipset: 48, vrm: 40 }, volts: { vcore: 1.252, vccsa: 0.92, vdd2: 1.1, pch: 0.82, dramvddq: 1.35, dramvpp: 1.8 },
    storage: [drive('n1', 'samsung980pro', 'M.2_1', WINDOWS), drive('n2', 'wdSn850x', 'M.2_2'), drive('d3', 'seagate4tb', 'SATA6G_1')],
    cooling: cooling(34, 29, true),
  }),
  build({
    id: 'z690-12900k-ddr4', label: 'Core i9-12900K, 32 GB DDR4-3600 (Z690, DDR4 boards)', socket: 'LGA1700', chipsets: [LGA1700],
    cpu: '12900k', kit: 'ddr4_3600', slotCount: 4, modules: 2, board: { manufacturer: 'Gigabyte Technology Co., Ltd.', model: 'Z690 AORUS ELITE DDR4', revision: '1.0', chipset: 'Z690', lanMac: MAC },
    temps: { cpu: 34, board: 29, chipset: 48, vrm: 40 }, volts: { vcore: 1.252, vccsa: 0.92, vdd2: 1.35, pch: 0.82 },
    storage: [drive('n1', 'samsung980pro', 'M.2_1', WINDOWS), drive('n2', 'wdSn850x', 'M.2_2'), drive('d3', 'seagate4tb', 'SATA6G_1')],
    cooling: cooling(34, 29, true),
  }),
  build({
    id: 'z790-14900k', label: 'Core i9-14900K, 32 GB DDR5-7200 (Z790)', socket: 'LGA1700', chipsets: [LGA1700],
    cpu: '14900k', kit: 'ddr5_7200', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'ROG MAXIMUS Z790 HERO', revision: 'Rev 1.xx', chipset: 'Z790', lanMac: MAC },
    temps: { cpu: 36, board: 30, chipset: 50, vrm: 42 }, volts: { vcore: 1.296, vccsa: 1.2, vdd2: 1.35, pch: 0.82, dramvddq: 1.4, dramvpp: 1.8 },
    storage: [drive('n1', 'samsung990pro', 'M.2_1', WINDOWS), drive('n2', 'wdSn850x', 'M.2_2'), drive('d3', 'samsung870evo', 'SATA6G_1')],
    cooling: cooling(36, 30, true),
  }),
  build({
    id: 'z890-285k', label: 'Core Ultra 9 285K, 32 GB DDR5-8000 (Z890)', socket: 'LGA1851', chipsets: [/^(Z890|B860|H810|W880|Q870)$/i],
    cpu: '285k', kit: 'ddr5_8000', slotCount: 4, modules: 2, board: { manufacturer: 'Gigabyte Technology Co., Ltd.', model: 'Z890 AORUS MASTER', revision: '1.0', chipset: 'Z890', lanMac: MAC },
    temps: { cpu: 34, board: 30, chipset: 45, vrm: 41 }, volts: { vcore: 1.21, vccsa: 1.2, vdd2: 1.4, pch: 0.82, dramvddq: 1.45, dramvpp: 1.8, vnnaon: 0.77 },
    storage: [drive('n1', 'crucialT705', 'M2A_CPU', WINDOWS), drive('n2', 'samsung990pro', 'M2P_SB'), drive('d3', 'samsung870evo', 'SATA3 0')],
    cooling: cooling(34, 30, true),
  }),
  build({
    id: 'x570-5950x', label: 'Ryzen 9 5950X, 32 GB DDR4-3600 (AM4)', socket: 'AM4', chipsets: [/^(X[345]70|B[345]50|A[35]20|[XA]300M?)$/i],
    cpu: '5950x', kit: 'ddr4_3600n', slotCount: 4, modules: 2, board: { manufacturer: 'ASRock', model: 'X570 Taichi', revision: '', chipset: 'X570', lanMac: MAC },
    temps: { cpu: 42, board: 31, chipset: 55, vrm: 43 }, volts: { vcore: 1.424, soc: 1.1, vddg: 0.95, vddp: 0.9 },
    storage: [drive('n1', 'samsung980pro', 'M2_1', WINDOWS), drive('d2', 'samsung870evo', 'SATA3_1'), drive('d3', 'seagate4tb', 'SATA3_2')],
    cooling: cooling(42, 31, true),
  }),
  ...([
    ['x870e-9950x', '9950x', 'Ryzen 9 9950X', 45],
    ['x870e-9800x3d', '9800x3d', 'Ryzen 7 9800X3D', 46],
    ['x870e-7950x', '7950x', 'Ryzen 9 7950X', 47],
    ['x870e-8700g', '8700g', 'Ryzen 7 8700G', 40],
  ] as const).map(([id, cpu, name, temp]) => build({
    id, label: `${name}, 32 GB DDR5-6000 (AM5)`, socket: 'AM5', chipsets: [/^(X[68]70E?|B650E?|B8[45]0|A620)$/i],
    cpu, kit: 'ddr5_6000n', slotCount: 4, modules: 2, board: { manufacturer: 'Gigabyte Technology Co., Ltd.', model: 'X870E AORUS MASTER', revision: '1.0', chipset: 'X870E', lanMac: MAC },
    temps: { cpu: temp, board: 31, chipset: 52, vrm: 42 }, volts: { vcore: 1.296, soc: 1.2, vddio: 1.35, vddp: 1.0, vddmisc: 1.1, vdd18: 1.8, pm1v0: 1.0, pm1v8: 1.8, dramvddq: 1.35, dramvpp: 1.8 },
    storage: [drive('n1', 'crucialT705', 'M2A_CPU', WINDOWS), drive('n2', 'samsung990pro', 'M2C_SB'), drive('d3', 'samsung870evo', 'SATA3 0')],
    cooling: cooling(temp, 31, true),
  })),
  build({
    id: '990fx-fx8350', label: 'FX-8350, 8 GB DDR3-1600 (AM3+)', socket: 'AM3+', chipsets: [/^(970|990X|990FX|980G|760G|770|780G|785G|790X|790GX|790FX|880G|890GX|890FX|870)$/i],
    cpu: 'fx8350', kit: 'ddr3_1600', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'SABERTOOTH 990FX R2.0', revision: '', chipset: '990FX', lanMac: MAC },
    temps: { cpu: 36, board: 31, chipset: 47 }, volts: { vcore: 1.344, soc: 1.188, pch: 1.1 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA6G_3')],
    cooling: cooling(36, 31),
  }),
  build({
    id: 'a75-3870k', label: 'A8-3870K, 8 GB DDR3-1600 (FM1)', socket: 'FM1', chipsets: [/^A(55|75)$/i],
    cpu: 'a83870k', kit: 'ddr3_1600', slotCount: 4, modules: 2, board: { manufacturer: 'ASRock', model: 'A75M-HVS', revision: '', chipset: 'A75', lanMac: MAC },
    temps: { cpu: 34, board: 30, chipset: 42 }, volts: { vcore: 1.4, soc: 1.15, pch: 1.1 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA6G_3')],
    cooling: cooling(34, 30),
  }),
  build({
    id: 'a85x-6800k', label: 'A10-6800K, 8 GB DDR3-1600 (FM2)', socket: 'FM2', chipsets: [/^A(55|75|85X)$/i],
    cpu: 'a106800k', kit: 'ddr3_1600', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'F2A85-M', revision: '', chipset: 'A85X', lanMac: MAC },
    temps: { cpu: 33, board: 30, chipset: 41 }, volts: { vcore: 1.352, soc: 1.2, pch: 1.1 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA6G_3')],
    cooling: cooling(33, 30),
  }),
  build({
    id: 'a88x-7850k', label: 'A10-7850K, 16 GB DDR3-2400 (FM2+)', socket: 'FM2+', chipsets: [/^A(58|68H|78|88X)$/i],
    cpu: 'a107850k', kit: 'ddr3_2400', slotCount: 4, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'A88X-PRO', revision: '', chipset: 'A88X', lanMac: MAC },
    temps: { cpu: 33, board: 30, chipset: 41 }, volts: { vcore: 1.304, soc: 1.2, pch: 1.1 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA6G_3')],
    cooling: cooling(33, 30),
  }),
  build({
    id: 'am1-5350', label: 'Athlon 5350, 8 GB DDR3-1600 (AM1)', socket: 'AM1', chipsets: [/^AM1$/i],
    cpu: 'a5350', kit: 'ddr3_1600', slotCount: 2, modules: 2, board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'AM1M-A', revision: '', chipset: 'AM1', lanMac: MAC },
    temps: { cpu: 31, board: 29, chipset: 36 }, volts: { vcore: 1.288, soc: 1.15, pch: 0.95 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA6G_3')],
    cooling: cooling(31, 29),
  }),
  build({
    id: 'a50m-e350', label: 'E-350, 8 GB DDR3-1333 (A50M)', socket: 'FT1', chipsets: [/^A(45|50)M$/i],
    cpu: 'e350', kit: 'ddr3_1600', slotCount: 2, modules: 2, profile: 'jedec', board: { manufacturer: 'ASRock', model: 'E350M1', revision: '', chipset: 'A50M', lanMac: MAC },
    temps: { cpu: 42, board: 34, chipset: 45 }, volts: { vcore: 1.3, soc: 1.0, pch: 1.1 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA6G_3')],
    cooling: cooling(42, 34),
  }),
  build({
    id: 'j1900-soc', label: 'Celeron J1900, 8 GB DDR3-1333 (Bay Trail)', socket: 'FCBGA1170', chipsets: [],
    cpu: 'j1900', kit: 'ddr3_1600', slotCount: 2, modules: 2, profile: 'jedec', board: { manufacturer: 'ASRock', model: 'Q1900M', revision: '', chipset: '', lanMac: MAC },
    temps: { cpu: 38, board: 32, chipset: 38 }, volts: { vcore: 0.88, pch: 1.05 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA6G_3')],
    cooling: cooling(38, 32),
  }),
  build({
    id: 'j3455-soc', label: 'Celeron J3455, 8 GB DDR3-1600 (Apollo Lake)', socket: 'FCBGA1296', chipsets: [],
    cpu: 'j3455', kit: 'ddr3_1600', slotCount: 2, modules: 2, board: { manufacturer: 'ASRock', model: 'J3455-ITX', revision: '', chipset: '', lanMac: MAC },
    temps: { cpu: 38, board: 32, chipset: 38 }, volts: { vcore: 0.8, pch: 1.05 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA6G_3')],
    cooling: cooling(38, 32),
  }),
  build({
    id: 'c2550-soc', label: 'Atom C2550, 8 GB DDR3-1600 (Avoton)', socket: 'FCBGA1283', chipsets: [],
    cpu: 'c2550', kit: 'ddr3_1600', slotCount: 4, modules: 2, board: { manufacturer: 'ASRockRack', model: 'C2550D4I', revision: '', chipset: '', lanMac: MAC },
    temps: { cpu: 36, board: 32, chipset: 36 }, volts: { vcore: 1.0, pch: 1.05 },
    storage: [drive('d1', 'samsung840pro', 'SATA6G_1', WINDOWS), drive('d2', 'wdBlue1tb', 'SATA6G_2'), drive('d3', 'asusDvd', 'SATA6G_3')],
    cooling: cooling(36, 32),
  }),
  build({
    id: 'x399-1950x', label: 'Threadripper 1950X, 32 GB DDR4-3200 (X399)', socket: 'TR4', chipsets: [/^X399$/i],
    cpu: '1950x', kit: 'ddr4_3200q', slotCount: 8, modules: 4, board: { manufacturer: 'ASRock', model: 'X399 Taichi', revision: '', chipset: 'X399', lanMac: MAC },
    temps: { cpu: 40, board: 32, chipset: 52 }, volts: { vcore: 1.248, soc: 1.1, vddp: 0.9 },
    storage: [drive('n1', 'samsung970evo', 'M.2_1', WINDOWS), drive('d2', 'samsung850evo', 'SATA6G_1'), drive('d3', 'wdBlue1tb', 'SATA6G_2')],
    cooling: cooling(40, 32),
  }),
  build({
    id: 'trx40-3970x', label: 'Threadripper 3970X, 32 GB DDR4-3200 (TRX40)', socket: 'sTRX4', chipsets: [/^TRX40$/i],
    cpu: '3970x', kit: 'ddr4_3200q', slotCount: 8, modules: 4, board: { manufacturer: 'ASRock', model: 'TRX40 Taichi', revision: '', chipset: 'TRX40', lanMac: MAC },
    temps: { cpu: 42, board: 32, chipset: 54 }, volts: { vcore: 1.264, soc: 1.1, vddp: 0.9 },
    storage: [drive('n1', 'samsung970evo', 'M.2_1', WINDOWS), drive('d2', 'samsung850evo', 'SATA6G_1'), drive('d3', 'wdBlue1tb', 'SATA6G_2')],
    cooling: cooling(42, 32),
  }),
  build({
    id: 'trx50-7980x', label: 'Threadripper 7980X, 32 GB DDR5-6000 (TRX50)', socket: 'sTR5', chipsets: [/^(TRX50|WRX90E?)$/i],
    cpu: '7980x', kit: 'ddr5_6000n', slotCount: 4, modules: 2, board: { manufacturer: 'Gigabyte Technology Co., Ltd.', model: 'TRX50 AERO D', revision: '', chipset: 'TRX50', lanMac: MAC },
    temps: { cpu: 43, board: 32, chipset: 53 }, volts: { vcore: 1.2, soc: 1.1, vddp: 1.0, vddio: 1.25 },
    storage: [drive('n1', 'samsung970evo', 'M.2_1', WINDOWS), drive('d2', 'samsung850evo', 'SATA6G_1'), drive('d3', 'wdBlue1tb', 'SATA6G_2')],
    cooling: cooling(43, 32),
  }),
  build({
    id: 'sp3-7302', label: 'EPYC 7302, 32 GB DDR4-2133 (SP3)', socket: 'SP3', chipsets: [/^SP3$/i],
    cpu: '7302', kit: 'ddr4_2133r', slotCount: 8, modules: 4, board: { manufacturer: 'ASRockRack', model: 'ROMED8-2T', revision: '', chipset: 'SP3', lanMac: MAC },
    temps: { cpu: 38, board: 31, chipset: 40 }, volts: { vcore: 1.1, soc: 0.95 },
    storage: [drive('n1', 'samsung970evo', 'M.2_1', WINDOWS), drive('d2', 'samsung850evo', 'SATA6G_1'), drive('d3', 'wdBlue1tb', 'SATA6G_2')],
    cooling: cooling(38, 31),
  }),
  build({
    id: 'w790-3495x', label: 'Xeon w9-3495X, 32 GB DDR5-6000 (W790)', socket: 'LGA4677', chipsets: [/^(W790|C741)$/i],
    cpu: 'w93495x', kit: 'ddr5_6000', slotCount: 8, modules: 4, board: { manufacturer: 'ASRock', model: 'W790 WS', revision: '', chipset: 'W790', lanMac: MAC },
    temps: { cpu: 38, board: 31, chipset: 48 }, volts: { vcore: 0.9, vccin: 1.8, vccsa: 0.85, pch: 0.82 },
    storage: [drive('n1', 'samsung970evo', 'M.2_1', WINDOWS), drive('d2', 'samsung850evo', 'SATA6G_1'), drive('d3', 'wdBlue1tb', 'SATA6G_2')],
    cooling: cooling(38, 31),
  }),
  // Values of the pictures in the Gigabyte MB10-DS1 manual (BIOS F06), for the picture comparison. The
  // addresses and the board's serial number are invented; the memory module is an example of that size.
  build({
    id: 'mb10-ds1-manual', label: 'Xeon D-1521, 16 GB DDR4-2133 (MB10-DS1, as in its manual)', socket: 'FCBGA1667', chipsets: [],
    cpu: 'd1521', kit: 'ddr4_2133r', slotCount: 4, modules: 2, profile: 'jedec',
    board: {
      manufacturer: 'GIGABYTE', model: 'MB10-DS1', revision: '', chipset: '', biosVersion: 'F06', biosDate: '2016-04-29 10:43:53',
      lanMac: '02-00-5E-10-00-A0', lanMacs: ['02-00-5E-10-00-A0', '02-00-5E-10-00-A1'], serialPorts: 2,
      usb: { ehci: 1, xhci: 1, devices: '2 Keyboards, 3 Mice, 4 Hubs' },
      bootDevices: [{ id: 'pxe', label: 'IBA GE Slot 0600 v1553', bbs: 'Network Device' }, { id: 'shell', label: 'UEFI: Built-in EFI Shell' }],
      bmc: { firmware: '08.37', sdr: '00.04', fru: '01.00', ip: '10.1.111.46', mask: '255.255.255.0', router: '10.1.111.253', mac: '02-00-5e-10-00-a2', ipv6: '::/0' },
      fru: {
        'System Manufacturer': 'GIGABYTE', 'System Product Name': 'MB10-DS1', 'System Version': '0100', 'System Serial Number': '01234567890123456789AB',
        'Board Manufacturer': 'GIGABYTE', 'Board Product Name': 'MB10-DS1', 'Board Version': '01234567', 'Board Serial Number': 'GG0X0000000',
        'Chassis Manufacturer': 'GIGABYTE', 'Chassis Product Name': '01234567', 'Chassis Serial Number': '01234567890123456789AB',
      },
      me: {
        'Operational Firmware Version': '3.0.3.20', 'ME Firmware Type': 'SPS', 'Recovery Firmware Version': '3.0.3.20',
        // The picture cuts this off after "+PMB"; the module has only one word that begins so.
        'ME Firmware Features': 'SiEn+NM+PECIProxy+ICC+PMBusProxy', 'ME Firmware Status #1': '0x000F0345', 'ME Firmware Status #2': '0x38002000',
        'Current State': 'Operational', 'Error Code': 'No Error',
      },
      csm: '07.79',
    },
    temps: { cpu: 41, board: 32, chipset: 45 }, volts: {}, storage: [], cooling: cooling(41, 32),
  }),
];

export const PRESETS: readonly HardwarePreset[] = [...FIRST, ...morePresets(FIRST)];

/**
 * For a board that no preset fits. Everything is empty, so rows keep the text of the firmware
 * instead of showing a processor that the board could not hold.
 */
export const NO_HARDWARE: HardwarePreset = {
  id: 'none', label: 'No matching hardware (values stay empty)', sockets: [], chipsets: [],
  state: {
    cpu: { manufacturer: 'Intel', model: '', family: '', cpuid: '', microcode: '', cores: 0, threads: 0, baseRatio: 0, currentRatio: 0, bclkMHz: 0, cacheL2KB: 0, cacheL3KB: 0 },
    memory: { generation: 'DDR4', slots: [], speedMTs: 0, timings: { cl: 0, rcd: 0, rp: 0, ras: 0, cr: 1 }, profiles: [], activeProfile: null },
    storage: [], cooling: [], voltages: {}, temperatures: {},
    board: { manufacturer: '', model: '', revision: '', chipset: '', biosVersion: '', biosDate: '' },
  },
};

export function presetById(id: string): HardwarePreset | null {
  return [...PRESETS, NO_HARDWARE].find((p) => p.id === id) ?? null;
}
