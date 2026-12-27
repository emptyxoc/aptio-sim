/** Rule R1: every item carries where it came from. */
export type OriginTag = 'extracted' | 'measured' | 'inferred' | 'simulated';

export interface Origin {
  tag: OriginTag;
  /** Upper-case GUID of the module the data was read from. */
  moduleGuid?: string;
  /** Byte offset inside that module's payload (the section body), not the image. */
  offset?: number;
  /** Index into FirmwareModule.sections, needed when a module has several (Setup up to Z97). Missing = 0. */
  section?: number;
  /** Name of the rule that derived an `inferred` value, or the capture id of a `measured` one. */
  rule?: string;
}

export type Confidence = 'high' | 'medium' | 'low';

/** A value shown in the report: "not found" is `value: null`. */
export interface Sourced<T = string> {
  value: T | null;
  confidence: Confidence;
  origin: Origin;
  /** Human-readable source, e.g. "AMI firmware ID structure ($FID)". */
  source: string;
}

export interface Warning {
  code: string;
  message: string;
  severity: 'info' | 'warn' | 'error';
  origin?: Origin;
}

/** Limits from section 11. Checked by every parser that allocates or loops on untrusted sizes. */
export interface Limits {
  maxInputBytes: number;
  maxTotalOutputBytes: number;
  maxRatio: number;
  maxDepth: number;
  maxMillis: number;
  maxWasmBytes: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxInputBytes: 128 * 1024 * 1024,
  maxTotalOutputBytes: 1024 * 1024 * 1024,
  maxRatio: 200,
  maxDepth: 32,
  maxMillis: 60_000,
  maxWasmBytes: 2 * 1024 * 1024 * 1024,
};

/** Thrown when a limit is hit or the input is structurally impossible. Never a crash. */
export class FirmwareError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'FirmwareError';
    this.code = code;
  }
}
