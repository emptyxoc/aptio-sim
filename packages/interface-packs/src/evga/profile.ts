import type { InterfaceResources, Origin } from '@aptio/contracts';
import type { SetupKeyMap } from '@aptio/renderer';

/** Picture files named by a GUID of their own: first part. AMI's names for them are in a list in AMITSE. */
export const PICTURE = {
  background: 'EFCB2FDB', home: '3DD936F6',
  on: 'C3AB5EE6', onHover: '4283AE87', off: '9F33C70E', offHover: '1BEEACDD',
  up: 'AB50A6CA', upPressed: '052B6F77', down: 'D77CBDA0', downPressed: '8C6B9AE3', open: 'CE218DB4', openDisabled: 'BAB21A93',
} as const;

/** Files named by numbers, 00000000-0000-0000-00GG-00000000NNNN: here GG and NNNN. */
export const NUMBERED = {
  heading: '0003-0000', plus: '0003-0001', minus: '0003-0002', plusOff: '0003-0003', minusOff: '0003-0004', onDisabled: '0003-0005', offDisabled: '0003-0006',
  link: '0004-0000', linkFocus: '0004-0001', linkDisabled: '0004-0002', track: '0005-0000', thumb: '0005-0001', thumbHover: '0005-0002',
  window: '0006-0000', button: '0006-0001', buttonFocus: '0006-0002',
  extras: '0007-0009', extrasOpen: '0007-000A', extrasMenu: '0007-001A', hyperThreading: '0002-001E', slotMarker: '0002-0038',
} as const;

export const KEY_MAP: SetupKeyMap = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'tab-previous', ArrowRight: 'tab-next', PageUp: 'page-up', PageDown: 'page-down', Home: 'home', End: 'end',
  Enter: 'select', Tab: 'next-field', Escape: 'back', '+': 'increase', '-': 'decrease',
  F1: 'help', F5: 'optimized-defaults', F9: 'previous-values', F10: 'save-exit', F12: 'screenshot',
};

/** From AMITSE (heading and disabled text, frames of a field) and from a published screen of an X299 Dark with BIOS 1.19. */
export const COLOUR = {
  white: 0xffffffff, heading: 0xff01ffff, grayed: 0xff646464, focusBar: 0xff025355, frame: 0xff1c6769, frameFocus: 0xff0acbcc, frameDisabled: 0xff464646,
  black: 0xff000000, window: 0xff0d1b1c, buttonText: 0xff101010,
} as const;

export const INFERRED = {
  dialog: { tag: 'inferred', rule: 'evga-dialog-look-not-read' },
  rows: { tag: 'inferred', rule: 'evga-rows-measured-on-x299-dark-119' },
} as const satisfies Record<string, Origin>;

/** A number made of digit pictures: file group, place, digits before and after the point. */
export interface NumberSpot { set: string; x: number; y: number; whole: number; decimals?: number }

export interface Panel {
  list: { x: number; y: number; height: number };
  field: { x: number; width: number };
  scroll: { x: number };
  help: { x: number; y: number; width: number; bottom: number };
  version: NumberSpot;
  numbers: Partial<Record<'ratio' | 'bclk' | 'clock' | 'vcore' | 'dram' | 'size' | 'speed' | 'cpuTemp' | 'vrmTemp', NumberSpot>>;
  cores: { x: number; y: number };
  hyperThreading: { x: number; y: number };
  /** Places by slot number. `marker` is the lamp above the slot. */
  memory: { x: readonly number[]; y: number; marker: { x: readonly number[]; y: number } | null };
  /** Lanes and generation of the first slot with a card. */
  pcie: { lanes: { x: number; y: number }; generation: { x: number; y: number } };
}

export const LINE = 22;
export const TEXT = 19;

/** X299 Dark up to 2018: metal frame with round slots. Numbers and places are constants of the function that draws them. */
const METAL: Panel = {
  list: { x: 56, y: 299, height: 462 }, field: { x: 486, width: 190 }, scroll: { x: 681 },
  help: { x: 738, y: 309, width: 218, bottom: 710 },
  version: { set: '0002-005', x: 921, y: 740, whole: 1, decimals: 2 },
  numbers: {
    ratio: { set: '0002-000', x: 428, y: 33, whole: 2 }, bclk: { set: '0002-000', x: 495, y: 33, whole: 3, decimals: 1 },
    clock: { set: '0002-000', x: 475, y: 107, whole: 1, decimals: 2 }, vcore: { set: '0001-000', x: 95, y: 168, whole: 1, decimals: 3 },
    dram: { set: '0001-000', x: 246, y: 168, whole: 1, decimals: 2 }, vrmTemp: { set: '0001-000', x: 704, y: 168, whole: 2 },
    cpuTemp: { set: '0001-000', x: 841, y: 168, whole: 3 }, size: { set: '0002-002', x: 117, y: 125, whole: 3 },
    // The place of the speed was not found; it follows from the room before "MHz" on the background.
    speed: { set: '0002-002', x: 236, y: 125, whole: 4 },
  },
  cores: { x: 394, y: 112 }, hyperThreading: { x: 598, y: 106 },
  memory: { x: [271, 242, 210, 180, 149, 119, 88, 58], y: 32, marker: null },
  pcie: { lanes: { x: 725, y: 32 }, generation: { x: 691, y: 126 } },
};

/** X299 Dark from 2019, Z590 Dark: smoke, slots on lines, and a start screen. */
const SMOKE: Panel = {
  list: { x: 33, y: 242, height: 506 }, field: { x: 463, width: 256 }, scroll: { x: 725 },
  help: { x: 760, y: 252, width: 226, bottom: 712 },
  version: { set: '0002-005', x: 953, y: 742, whole: 1, decimals: 2 },
  numbers: {
    clock: { set: '0002-000', x: 471, y: 62, whole: 1, decimals: 2 }, ratio: { set: '0001-000', x: 461, y: 115, whole: 2 },
    bclk: { set: '0001-000', x: 506, y: 115, whole: 3, decimals: 1 }, cpuTemp: { set: '0002-008', x: 249, y: 7, whole: 3 },
    vcore: { set: '0002-008', x: 718, y: 7, whole: 1, decimals: 3 }, dram: { set: '0002-002', x: 272, y: 106, whole: 1, decimals: 3 },
    size: { set: '0002-002', x: 170, y: 97, whole: 3 }, speed: { set: '0002-002', x: 44, y: 89, whole: 4 },
  },
  cores: { x: 401, y: 75 }, hyperThreading: { x: 607, y: 71 },
  memory: { x: [188, 163, 137, 111, 86, 60, 35, 9], y: 32, marker: { x: [187, 162, 136, 110, 85, 59, 34, 8], y: 9 } },
  pcie: { lanes: { x: 695, y: 83 }, generation: { x: 695, y: 105 } },
};

/** Start screen: four pictures each (at rest, chosen, pressed) from a table in AMITSE, around an animated logo. */
export const HOME = {
  buttons: [
    { id: 'setup', name: 'Enter Setup', group: '0008-000', x: 89, y: 209 }, { id: 'gamer', name: 'Gamer Mode', group: '0008-002', x: 599, y: 209 },
    { id: 'default', name: 'Default Mode', group: '0008-001', x: 89, y: 386 }, { id: 'robot', name: 'EVGA OC Robot', group: '0008-003', x: 599, y: 386 },
  ],
  logo: { x: 376, y: 229, frames: 30, ms: 100 },
} as const;

/** Menu behind the button at the left. */
export const EXTRAS = { x: 0, y: 160, menu: { x: 32, y: 215 }, entries: ['Home', 'Stress Test', 'OC Robot', 'BIOS Update', 'OC Profiles'] } as const;

export const panelOf = (files: ReadonlyMap<string, string>): Panel => (files.has(NUMBERED.extras) ? SMOKE : METAL);

/** Picture files by the first part of their GUID, and the numbered ones by their two numbers. */
export function pictureFiles(resources: InterfaceResources): Map<string, string> {
  const map = new Map<string, string>();
  for (const p of resources.pictures) {
    const guid = p.origin.moduleGuid;
    if (guid) map.set(guid.startsWith('00000000-') ? `${guid.slice(19, 23)}-${guid.slice(-4)}` : guid.slice(0, 8), p.id);
  }
  return map;
}
