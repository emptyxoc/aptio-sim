import type { Limits, Warning } from './origin.ts';

/** One node of the firmware tree as the UEFITool engine reports it. */
export interface FirmwareNode {
  id: number;
  parentId: number | null;
  /** UEFITool item type, lower case: 'capsule' | 'image' | 'region' | 'volume' | 'file' | 'section' | ... */
  type: string;
  subtype?: string;
  guid?: string;
  /** UI-section or parser supplied name. */
  name?: string;
  text?: string;
  /** Absolute offset in the input image, or null when the node lies in decompressed data. */
  offset: number | null;
  headerSize: number;
  bodySize: number;
  tailSize?: number;
  compressed: boolean;
}

export interface UnpackResult {
  nodes: FirmwareNode[];
  messages: string[];
  /** UEFITool text report, for golden comparison. */
  report: string;
  header(nodeId: number): Uint8Array;
  body(nodeId: number): Uint8Array;
  /** Frees the WebAssembly tree. body() must not be called afterwards. */
  dispose(): void;
}

/** Implemented by parser-wasm. */
export interface UnpackEngine {
  unpack(image: Uint8Array, limits?: Partial<Limits>): UnpackResult;
}

/** Implemented by parser-wasm: IFRExtractor-RS, used to cross-check our own form parser. */
export interface IfrTextExtractor {
  /** One text dump per (form package, string package) pair found in the module. */
  extract(module: Uint8Array): { text: string; formOffset: number; stringOffset: number; language: string }[];
}

export type SectionKind =
  | 'pe32' | 'te' | 'raw' | 'freeform' | 'ui' | 'version' | 'depex' | 'volume' | 'other';

export interface ModuleSection {
  kind: SectionKind;
  /** Subtype GUID of a freeform section, or the GUID of a GUID-defined section. */
  guid?: string;
  /**
   * Section payload without the section header. All `Origin.offset` values are relative to this.
   * Empty for 'volume' sections: the files inside are modules of their own.
   */
  data: Uint8Array;
}

/** A firmware file (FFS), flattened: compression and nesting are already resolved. */
export interface FirmwareModule {
  /** Unique in the image: `${guid}#${n}`, n counts repeated GUIDs from 0. */
  id: string;
  /** Upper-case, with dashes. */
  guid: string;
  name?: string;
  /** 'driver' | 'application' | 'peim' | 'freeform' | 'raw' | 'smm' | 'combined' | ... */
  fileType: string;
  volumeGuid?: string;
  /** Index of the containing volume; separates several setups in one image. */
  volumeIndex: number;
  /** Absolute offset in the image when the file is not inside compressed data. */
  imageOffset: number | null;
  sections: ModuleSection[];
}

/** What every analyser works on. Built from an UnpackResult, or from local fixtures in tests. */
export interface FirmwareImage {
  fileName: string;
  /** Taken after container removal, so ZIP, CAP and raw file of one BIOS give the same value. */
  sha256: string;
  /** The raw image after container removal. */
  bytes: Uint8Array;
  containers: ContainerInfo[];
  modules: FirmwareModule[];
  nodes: FirmwareNode[];
  counts: { volumes: number; files: number; peiModules: number; dxeDrivers: number };
  warnings: Warning[];
}

export interface ContainerInfo {
  kind:
    | 'raw' | 'uefi-capsule' | 'ami-aptio-capsule' | 'zip' | 'spi-descriptor'
    | 'ami-pfat' | 'exe' | 'amibios8' | 'unknown';
  detail: string;
  payloadOffset: number;
  payloadSize: number;
}

/** Result of looking at a file before unpacking. */
export type DetectResult =
  | { status: 'ok'; fileName: string; bytes: Uint8Array; containers: ContainerInfo[]; warnings: Warning[] }
  /** ZIP with several possible images: the user chooses. */
  | { status: 'choose'; candidates: { path: string; size: number; score: number }[] }
  /** Level 0: say what it is and stop. */
  | { status: 'reject'; family: RejectFamily; title: string; explanation: string };

export type RejectFamily =
  | 'insyde' | 'phoenix' | 'award' | 'amibios8' | 'encrypted' | 'damaged' | 'not-firmware'
  | 'too-large' | 'unsupported-container' | 'apple-or-other-uefi';
