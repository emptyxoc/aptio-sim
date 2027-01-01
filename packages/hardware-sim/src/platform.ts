import type { FirmwareIdentity, HardwarePreset, HardwareState, MemorySlot, Variant } from '@aptio/contracts';
import type { SimulatedBoard } from './board.ts';
import { NO_HARDWARE, PRESETS } from './presets.ts';

/** Board names that carry no chipset. Longest numeral first, so that VIII is not read as VII or VI. */
const NAME_TO_CHIPSET: readonly [RegExp, string][] = [
  [/\bMAXIMUS XIII\b/i, 'Z590'], [/\bMAXIMUS XII\b/i, 'Z490'], [/\bMAXIMUS XI\b/i, 'Z390'], [/\bMAXIMUS X\b/i, 'Z370'],
  [/\bMAXIMUS IX\b/i, 'Z270'], [/\bMAXIMUS VIII\b/i, 'Z170'], [/\bMAXIMUS VII\b/i, 'Z97'], [/\bMAXIMUS VI\b/i, 'Z87'],
  [/\bMAXIMUS III\b/i, 'P55'], [/\bMAXIMUS II\b/i, 'P45'], [/\bRAMPAGE II(?:I)?\b/i, 'X58'], [/^P6[TX]/i, 'X58'], [/^P7P/i, 'P55'], [/^P5Q/i, 'P45'], [/^P5K/i, 'P35'],
  [/\bMAXIMUS V\b/i, 'Z77'], [/\bMAXIMUS IV\b/i, 'Z68'],
  [/\bRAMPAGE VI\b/i, 'X299'], [/\bRAMPAGE V\b/i, 'X99'], [/\bRAMPAGE IV\b/i, 'X79'],
  [/\bCROSSHAIR VIII\b/i, 'X570'], [/\bCROSSHAIR VII\b/i, 'X470'], [/\bCROSSHAIR VI\b/i, 'X370'],
  [/\bCROSSHAIR V\b/i, '990FX'], [/\bM5A97/i, '970'], [/\bM5A99X/i, '990X'], [/\bM5A99FX/i, '990FX'], [/\bM5A88/i, '880G'], [/\bM5A78/i, '760G'], [/\bE350/i, 'A50M'], [/\bAM1/i, 'AM1'], [/\bZ10P/i, 'C612'], [/^ROMED/i, 'SP3'],
];

const CHIPSET = /(?:^|[^A-Z0-9]|(?<=P8))((?:[ZHBQWX][1-9][0-9]{1,2}|A[3568]20|A300|C2[0-5][0-9]|C[4-6][0-9]{2})E?)(?=$|[^0-9])/i;

/** Names in which the chipset follows other letters, and the AMD chipsets before Ryzen. */
const OTHER_CHIPSET = /(TRX[45]0|WRX[89]0E?|A[BX](?=[34][57]0)|(?<![0-9])(?:990FX|990X|970|980G|760G|770|780G|785G|790FX|790GX|790X|870|880G|890FX|890GX)|P55|P[34]5|P43|G[34][135]|A(?:55|58|68H|75|78|85X?|88X))(?:([34][57]0)|(?![0-9]))/i;

/** Boards with one module per channel; everything else keeps the slot count of the preset. */
const TWO_SLOT_BOARDS = /\b(APEX|TACHYON|IMPACT|UNIFY-X|KINGPIN|DARK|AQUA OC|OC FORMULA|ITX|STX|MAXIMUS XI GENE|Z[67]90 GENE|SOC FORCE LN2)\b|M-(?:HVS|DGS|HDS|HDV|DVS|VS|DGV)\b|-I\b|\bI AORUS\b/i;
const NOT_TWO_SLOT = /\bZ(97|87|170)M? OC FORMULA\b/i;

export interface Platform {
  chipset: string | null;
  /** How it was found, for display. */
  source: 'identity' | 'board name' | 'unknown';
  memory: 'DDR3' | 'DDR4' | 'DDR5' | null;
  /** Set when the chipset exists for two sockets and the name tells which. */
  socket?: string;
}

export function platformOf(identity: Pick<FirmwareIdentity, 'chipset' | 'board'>): Platform {
  const board = identity.board.value ?? '';
  const memory = /\b(D4|DDR4)\b/i.test(board) ? 'DDR4' : /\bDDR5\b/i.test(board) ? 'DDR5' : /\bDDR3\b/i.test(board) ? 'DDR3' : null;
  const both = `${identity.chipset.value ?? ''} ${board}`;
  if (/\bZ10P/i.test(board)) return { chipset: 'C612', source: 'board name', memory };
  const direct = CHIPSET.exec(identity.chipset.value ?? '')?.[1];
  if (direct) return { chipset: direct.toUpperCase(), source: 'identity', memory };
  for (const [re, chipset] of NAME_TO_CHIPSET) if (re.test(board)) return { chipset, source: 'board name', memory };
  const inName = CHIPSET.exec(board)?.[1];
  if (inName) return { chipset: inName.toUpperCase(), source: 'board name', memory };
  const other = OTHER_CHIPSET.exec(both);
  if (other) {
    const chipset = (other[2] ? `${other[1]![1]}${other[2]}` : /F2A85/i.test(both) ? 'A85X' : other[1]!).toUpperCase();
    const twoSockets = /^A(55|75)$/.test(chipset);
    return { chipset, source: other[1] && (identity.chipset.value ?? '').includes(other[1]) ? 'identity' : 'board name', memory, ...(twoSockets ? { socket: /F(M)?2/i.test(board) ? 'FM2' : 'FM1' } : {}) };
  }
  return { chipset: null, source: 'unknown', memory };
}

function fits(preset: HardwarePreset, chipset: string): boolean {
  return preset.chipsets.some((re) => re.test(chipset));
}

/** "Broadwell-DE (Xeon D)" and "Kaby Lake / Coffee Lake" as plain names. */
const familyKeys = (s: string): string[] => s.replace(/\([^)]*\)/g, ' ').split('/').map((f) => f.toLowerCase().replace(/[^a-z0-9]/g, '')).filter((f) => f !== '');

/**
 * Presets for this platform, best match first. When none fits, the first one is empty, never a guess;
 * for an unknown platform all others follow it, so that the user can choose.
 */
export function presetsFor(identity: FirmwareIdentity, variants: readonly Variant[] = []): HardwarePreset[] {
  const platform = platformOf(identity);
  // A processor without a microcode update in the file does not start, whatever pages the setup has for it.
  const updates = (identity.cpuFamilies.value ?? []).flatMap(familyKeys);
  const pages = variants.flatMap((v) => v.cpuFamilies ?? []).flatMap(familyKeys);
  let list = platform.chipset ? PRESETS.filter((p) => fits(p, platform.chipset!) && (!platform.socket || p.sockets.includes(platform.socket))) : [...PRESETS];
  const cpuidKey = (p: HardwarePreset): string => `cpuid${p.state.cpu.cpuid.toLowerCase().padStart(8, '0')}h`;
  // Boards with a soldered processor have no chipset name: the microcode updates name the processor.
  const among = (families: readonly string[]): HardwarePreset[] => list.filter((p) => familyKeys(p.state.cpu.family).some((f) => families.includes(f)) || (platform.chipset === null && families.includes(cpuidKey(p))));
  const withUpdate = among(updates);
  const byFamily = withUpdate.length > 0 ? withUpdate : among(pages);
  if (byFamily.length > 0) list = byFamily;
  else if (platform.chipset === null || list.length === 0) return [NO_HARDWARE, ...list];
  // DDR4 variants of LGA1700 boards say so in their name, or offer only DDR4 speeds.
  const generations = new Set(list.map((p) => p.state.memory.generation));
  if (platform.chipset && generations.size > 1) {
    const wanted = platform.memory ?? identity.memoryType?.value ?? 'DDR5';
    if (generations.has(wanted)) list = list.filter((p) => p.state.memory.generation === wanted);
  }
  const exact = (p: HardwarePreset): number => (p.state.board.chipset === platform.chipset ? 0 : 1);
  return list.sort((a, b) => exact(a) - exact(b));
}

function withTwoSlots(all: MemorySlot[]): MemorySlot[] {
  const template = all.find((s) => s.populated);
  return ['A', 'B'].map((channel) => ({ ...(template ?? all[0]!), label: `DIMM_${channel}1`, channel, populated: true }));
}

function slotPrefix(manufacturer: string, generation: string): string {
  if (/gigabyte|asrock/i.test(manufacturer)) return `${generation}_`;
  if (/micro-star|msi/i.test(manufacturer)) return 'DIMM';
  return 'DIMM_';
}

/**
 * The best preset with the board fields taken from the firmware. When no preset fits, only those fields
 * are filled. Fields that the firmware does not give keep the preset's value, except the board name.
 */
export function presetFromIdentity(identity: FirmwareIdentity, variants: readonly Variant[] = []): HardwarePreset {
  return onBoard(presetsFor(identity, variants)[0]!, identity);
}

/** All presets for this firmware, each on the board of the file. The best one is first. */
export function presetsFromIdentity(identity: FirmwareIdentity, variants: readonly Variant[] = []): HardwarePreset[] {
  return presetsFor(identity, variants).map((p, i) => ({ ...onBoard(p, identity), ...(i > 0 && { id: p.id, label: p.label }) }));
}

function onBoard(base: HardwarePreset, identity: FirmwareIdentity): HardwarePreset {
  const state = structuredClone(base.state) as Omit<HardwareState, 'presetId' | 'clockMs'>;
  const platform = platformOf(identity);
  const model = identity.board.value ?? '';
  const buildTime = identity.buildTime.value;
  state.board = {
    ...state.board,
    model,
    manufacturer: identity.manufacturer.value ?? (model ? '' : state.board.manufacturer),
    revision: '',
    chipset: platform.chipset ?? state.board.chipset,
    biosVersion: identity.biosVersion.value ?? '',
    // The build time is the more exact form of the same date.
    biosDate: buildTime !== null && buildTime.startsWith(identity.biosDate.value ?? '') ? buildTime : identity.biosDate.value ?? '',
  };
  const board = state.board as SimulatedBoard;
  if (board.biosVersion !== (base.state.board.biosVersion || null)) { delete board.me; delete board.csm; }
  if (state.memory.slots.length > 0 && TWO_SLOT_BOARDS.test(model) && !NOT_TWO_SLOT.test(model)) state.memory.slots = withTwoSlots(state.memory.slots);
  const prefix = slotPrefix(state.board.manufacturer, state.memory.generation);
  const perChannel = state.memory.slots.length / Math.max(1, new Set(state.memory.slots.map((s) => s.channel)).size);
  const index = new Map<string, number>();
  for (const s of state.memory.slots) {
    const n = (index.get(s.channel) ?? 0) + 1;
    index.set(s.channel, n);
    s.label = `${prefix}${s.channel}${perChannel === 1 && prefix === 'DIMM_' ? 1 : n}`;
  }
  return {
    id: `${base.id}@firmware`, label: `${base.label}${model ? `, board data from the firmware` : ''}`,
    sockets: base.sockets, chipsets: base.chipsets, state,
  };
}
