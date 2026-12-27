import type { Origin, Rect } from '@aptio/contracts';
import type { Painter } from '@aptio/renderer';
import type { FlashTexts } from '../gigabyte-windows/classic.ts';
import { FlashRun } from '../gigabyte-windows/flash.ts';
import { WINDOW } from '../gigabyte-windows/model.ts';
import type { WindowActions } from '../gigabyte-windows/window.ts';
import { BoardWindow } from '../gigabyte-windows/window.ts';
import { CELL } from './skin.ts';

/** Pieces of the skin a window is made of. Rows are 25 pixels, columns 8. */
export interface SkinKit {
  size: { width: number; height: number };
  page(p: Painter): void;
  window(p: Painter, r: Rect, title: string, close: () => void): void;
  entry(p: Painter, r: Rect, text: string, focused: boolean): void;
  button(p: Painter, r: Rect, text: string, focused: boolean): void;
  write(p: Painter, text: string, x: number, y: number): void;
  centre(p: Painter, text: string, r: Rect): void;
  measure(text: string): number;
  bar(p: Painter, r: Rect): void;
}

/** The module asks AMITSE for its windows (protocol calls +20, +78, +88), so their place and size are the skin's. */
const PLACE: Origin = { tag: 'inferred', rule: 'gigabyte-skin-dialog-size-not-read' };
type Stage = 'menu' | 'device' | 'file' | 'ask' | 'run' | 'end';

/**
 * Q-Flash Utility v1.05. Order and words of its windows are those of the module QFlash (132EC73B) in Z77X-UP7 F5
 * and Z97 SOC Force X04, which holds them as constants: 2983 the menu, 1fb1 the drives, 15ce the question.
 */
export class SkinFlashWindow extends BoardWindow {
  readonly run = new FlashRun();
  readonly #k: SkinKit;
  readonly #about: FlashTexts;
  readonly #reboot: () => void;
  #stage: Stage = 'menu';

  constructor(kit: SkinKit, actions: WindowActions, about: FlashTexts, reboot: () => void) {
    super(actions);
    this.#k = kit;
    this.#about = about;
    this.#reboot = reboot;
  }

  protected paintDrop(): void {}

  protected override back(): void {
    if (this.#stage === 'run' || this.#stage === 'end') return;
    const before: Record<string, Stage> = { device: 'menu', file: 'device', ask: 'file' };
    const to = before[this.#stage];
    if (to) this.#go(to); else this.actions.close();
  }

  #go(stage: Stage): void { this.#stage = stage; this.focus = ''; }

  protected paint(p: Painter, timeMs: number): void {
    this.#k.page(p);
    p.modal();
    p.region({ id: 'outside', role: 'region', rect: { x: 0, y: 0, ...this.#k.size } }, { click: (b) => { if (b === 2) { this.back(); this.actions.redraw(); } } });
    const { run } = this;
    if (this.#stage === 'run') {
      run.tick(timeMs);
      if (run.running) this.actions.redraw();
      else if (run.job === 'update') this.#go('end');
      else this.#go('menu');
    }
    switch (this.#stage) {
      case 'menu': this.#list(p, 'Q-Flash Utility v1.05', [
        ['flash-update', 'Update BIOS From Drive', () => { run.choose('update'); this.#go('device'); }],
        ['flash-save', 'Save BIOS to Drive', () => { run.choose('save'); this.#go('device'); }],
        ['flash-exit', 'Exit Q-Flash', () => this.actions.close()],
      ]); break;
      case 'device': this.#list(p, 'Select Device', [['flash-stick', 'USB STICK (simulated)', () => { if (run.job === 'save') this.#start(); else this.#go('file'); }]]); break;
      case 'file': this.#list(p, 'USB STICK (simulated)', [['flash-file', this.#about.file, () => this.#go('ask')]]); break;
      case 'ask': {
        const { model, version, date } = this.#about;
        this.#message(p, [`Model Name : ${model}`, `BIOS Version : ${version}`, `BIOS Date : ${date}`, '', 'Are you sure to update BIOS?'], [
          ['flash-yes', 'Yes', () => this.#start()], ['flash-no', 'No', () => this.#go('menu')],
        ]);
        break;
      }
      case 'run': this.#progress(p); break;
      case 'end': this.#message(p, ['BIOS update is completed.'], [['flash-reboot', 'Reboot', this.#reboot], ['flash-off', 'Power off', this.#reboot]]); break;
    }
  }

  #start(): void { this.run.take(); this.run.start(); this.#go('run'); }

  /** 36 columns wide and 8 rows higher than the list, as the option windows on F12 pictures. */
  #box(p: Painter, rows: number, columns: number, title: string): Rect {
    const width = columns * CELL.width;
    const height = rows * CELL.height;
    const r = { x: (this.#k.size.width - width) >> 1, y: (this.#k.size.height - height) >> 1, width, height };
    p.region({ id: 'flash-window', role: 'dialog', rect: r, label: `${title} (simulated: no file is written)`, origin: PLACE });
    this.#k.window(p, r, title, () => { this.back(); this.actions.redraw(); });
    return r;
  }

  #list(p: Painter, title: string, entries: [string, string, () => void][]): void {
    const r = this.#box(p, entries.length + 8, 36, title);
    entries.forEach(([id, label, press], i) => {
      const at = { x: r.x + 12, y: r.y + (3 + i) * CELL.height, width: r.width - 24, height: CELL.height };
      const focused = this.control(p, { id, rect: at, label, press, origin: WINDOW.flash });
      this.#k.entry(p, at, label, focused);
    });
  }

  #message(p: Painter, lines: string[], buttons: [string, string, () => void][]): void {
    const columns = Math.max(46, Math.ceil(Math.max(...lines.map((l) => this.#k.measure(l))) / CELL.width) + 8);
    const r = this.#box(p, lines.length + 7, columns, 'Q-Flash');
    lines.forEach((l, i) => {
      const at = { x: r.x, y: r.y + (3 + i) * CELL.height, width: r.width, height: CELL.height };
      this.#k.centre(p, l, at);
      if (l) p.region({ id: `flash-line:${i}`, role: 'text', rect: at, label: l, origin: WINDOW.flash });
    });
    const width = 14 * CELL.width;
    const total = buttons.length * width + (buttons.length - 1) * 16;
    buttons.forEach(([id, label, press], i) => {
      const at = { x: r.x + ((r.width - total) >> 1) + i * (width + 16), y: r.y + (4 + lines.length) * CELL.height, width, height: CELL.height };
      this.#k.button(p, at, label, this.control(p, { id, rect: at, label, press, origin: WINDOW.flash }));
    });
  }

  #progress(p: Painter): void {
    const { run } = this;
    const words = { idle: '', reading: 'Reading file...', verifying: 'Verifying now...', updating: 'Updating now...', saving: 'Saving now...', done: '' };
    const r = this.#box(p, 10, 52, 'Q-Flash');
    const line = (n: number, text: string): void => this.#k.centre(p, text, { x: r.x, y: r.y + n * CELL.height, width: r.width, height: CELL.height });
    line(3, "Don't turn off power or reset system");
    line(4, words[run.phase]);
    const bar = { x: r.x + 3 * CELL.width, y: r.y + 6 * CELL.height, width: r.width - 6 * CELL.width, height: CELL.height };
    p.frame(bar, 0xff43aecc);
    const done = Math.trunc((bar.width * run.progress) / 100);
    if (done > 3 * CELL.width) this.#k.bar(p, { ...bar, width: done });
    line(7, `${run.progress}%`);
    p.region({ id: 'flash-progress', role: 'text', rect: r, label: `${words[run.phase]} ${run.progress}%`, origin: WINDOW.flash });
    p.mask(r);
  }
}
