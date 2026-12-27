import type { BoardState } from '@aptio/contracts';

/**
 * Board facts that only some setups show. All optional: a row without a value stays unbound.
 * `fru`, `me` and `bmc` are keyed by the prompt or a short name, as the setup shows them.
 */
export interface BoardExtras {
  /** One address per network port, for "LAN1 MAC Address", "LAN2 MAC Address". */
  lanMacs?: string[];
  /** Serial ports of the Super I/O chip. Their setup pages are hidden without them. */
  serialPorts?: number;
  /** Counts and text of the USB page. */
  usb?: { ehci: number; xhci: number; devices?: string };
  /** Boot options that are no drives. `bbs` names the legacy list the option belongs to. */
  bootDevices?: { id: string; label: string; bbs?: string }[];
  /** Management controller of a server board. */
  bmc?: Record<string, string>;
  fru?: Record<string, string>;
  /** Management engine firmware, part of the BIOS file and therefore bound to `biosVersion`. */
  me?: Record<string, string>;
  /** Version of the legacy support module, also bound to `biosVersion`. */
  csm?: string;
}

export type SimulatedBoard = BoardState & BoardExtras;
