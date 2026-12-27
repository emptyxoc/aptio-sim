import type { FirmwareIdentity } from '@aptio/contracts';

/**
 * What Q-Flash does, without its look. Nothing is ever read or written: the stick, the file on it and the
 * progress are simulated, and the opened firmware file is never touched.
 */
export type FlashStep = 0 | 1 | 2 | 3;
export type FlashJob = 'update' | 'save';
export type FlashPhase = 'idle' | 'reading' | 'verifying' | 'updating' | 'saving' | 'done';

/** File name the maker gives this version: "Z390 AORUS XTREME-CF", "F10" -> "Z390AORUSXTREME.F10". */
export function flashFileName(identity: FirmwareIdentity): string {
  const board = (identity.board.value ?? 'BIOS').replace(/-CF$/i, '').replace(/[^A-Za-z0-9-]/g, '').toUpperCase();
  const version = (identity.biosVersion.value ?? 'BIN').replace(/[^A-Za-z0-9]/g, '');
  return `${board}.${version || 'BIN'}`;
}

/** "2014-04-28" -> "04/28/2014", as on a picture of a Z890 AORUS ELITE X ICE and in the format text of the QFlash module. */
export function flashDate(identity: FirmwareIdentity): string {
  return (identity.biosDate.value ?? '-').replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$2/$3/$1');
}

/** Time each phase takes on the clock of the picture, in ms. A real chip needs minutes. */
const TIMES: Record<FlashJob, [FlashPhase, number][]> = {
  update: [['reading', 1200], ['verifying', 1800], ['updating', 6000]],
  save: [['reading', 1200], ['saving', 3000]],
};

export class FlashRun {
  step: FlashStep = 0;
  job: FlashJob = 'update';
  phase: FlashPhase = 'idle';
  intact = false;
  backup = false;
  /** 0 to 100 within the phase. */
  progress = 0;
  #started = -1;

  get running(): boolean { return this.phase !== 'idle' && this.phase !== 'done'; }

  choose(job: FlashJob): void { this.job = job; this.phase = 'idle'; this.step = 1; }
  take(): void { this.step = 2; this.phase = 'idle'; this.progress = 0; }
  start(): void { if (this.step === 2 && this.phase === 'idle') { this.phase = 'reading'; this.#started = -1; } }

  /** One step back; false when the window should close. Not possible while it runs. */
  back(): boolean {
    if (this.running) return true;
    if (this.step === 0) return false;
    this.step = this.step === 3 ? 0 : (this.step - 1) as FlashStep;
    this.phase = 'idle';
    return true;
  }

  tick(timeMs: number): void {
    if (!this.running) return;
    if (this.#started < 0) this.#started = timeMs;
    let left = timeMs - this.#started;
    for (const [phase, length] of TIMES[this.job]) {
      if (left < length) { this.phase = phase; this.progress = Math.max(0, Math.trunc((left * 100) / length)); return; }
      left -= length;
    }
    this.phase = 'done';
    this.progress = 100;
    this.step = 3;
  }
}
