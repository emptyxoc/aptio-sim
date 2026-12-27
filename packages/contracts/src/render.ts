import type { InterfaceResources } from './assets.ts';
import type { HardwareStore } from './hardware.ts';
import type { FirmwareIdentity, InterfaceInfo } from './model.ts';
import type { SetupSession } from './session.ts';
import type { Origin } from './origin.ts';

export interface Size { width: number; height: number }
export interface Rect { x: number; y: number; width: number; height: number }

/** Input in native screen pixels. The app has already undone the scaling. */
export interface PointerInput {
  type: 'move' | 'down' | 'up' | 'wheel' | 'leave';
  x: number;
  y: number;
  button: 0 | 1 | 2;
  deltaY?: number;
}

/** `key` uses KeyboardEvent.key names: 'ArrowUp', 'Enter', 'Escape', 'F10', '+', 'PageDown', 'a'. */
export interface KeyInput { key: string; shift: boolean; ctrl: boolean; alt: boolean }

export interface KeyBarEntry { key: string; label: string }

/** Requests that leave the BIOS picture. The app decides what to do. */
export type HostRequest =
  | { type: 'exit'; saved: boolean }
  | { type: 'reset'; saved: boolean }
  /** Function that cannot run here, for a note outside the picture. 'not-drawn' = the pack still lacks its screen. */
  | { type: 'blocked-function'; name: string; reason?: 'not-drawn' }
  | { type: 'screenshot' };

/** Everything a pack may use. CanvasKit is typed loosely here so contracts stay dependency-free. */
export interface PackContext {
  session: SetupSession;
  hardware: HardwareStore;
  resources: InterfaceResources;
  identity: FirmwareIdentity;
  interface: InterfaceInfo;
  /** CanvasKit instance (type `CanvasKit` from 'canvaskit-wasm'). */
  canvasKit: unknown;
  size: Size;
  requestRedraw(): void;
  request(req: HostRequest): void;
}

/** A drawn element, for the origin overlay, hit tests and automated tests. */
export interface SceneRegion {
  id: string;
  rect: Rect;
  role: 'tab' | 'row' | 'value' | 'button' | 'dialog' | 'help' | 'picture' | 'text' | 'region';
  label?: string;
  rowKey?: string;
  origin?: Origin;
  focused?: boolean;
}

export interface PackView {
  /** Draw one complete frame. `canvas` is a CanvasKit `Canvas`; `timeMs` drives animation only. */
  draw(canvas: unknown, timeMs: number): void;
  pointer(input: PointerInput): void;
  /** True when the key was used; the app then prevents the browser default. */
  key(input: KeyInput): boolean;
  /** Regions of the last frame. */
  regions(): SceneRegion[];
  /** Rectangles to ignore in the pixel comparison (clock, animation, pointer). */
  masks(): Rect[];
  cursor(): 'default' | 'pointer' | 'text' | 'none';
  /** Keys as this firmware's own legend names them. Overrides InterfacePack.keyBar when present. */
  keyBar?(): KeyBarEntry[];
  dispose(): void;
}

export interface InterfacePack {
  id: string;
  family: string;
  label: string;
  /** Native resolutions, preferred first. */
  sizes: Size[];
  /** 0 = no match. The highest score wins; the stock AMI pack returns a small constant. */
  match(info: InterfaceInfo, identity: FirmwareIdentity): number;
  /** False until a board of this family passed the comparison: drives the fidelity label. */
  finished: boolean;
  verifiedBoards: string[];
  keyBar: KeyBarEntry[];
  createView(ctx: PackContext): PackView;
}
