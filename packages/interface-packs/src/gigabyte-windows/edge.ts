import type { Rect } from '@aptio/contracts';
import type { Painter, Picture } from '@aptio/renderer';
import type { Frame, Strip } from '../gigabyte-old/layout.ts';
import type { ClassicKit, FlashTexts } from './classic.ts';
import { ClassicFlashWindow, inside } from './classic.ts';
import { middle } from './drawn.ts';
import { WINDOW } from './model.ts';
import type { FlashJob } from './flash.ts';
import type { WindowActions } from './window.ts';

/**
 * Q-Flash of the 100 series. Places, picture numbers and the order of the pieces are those of CoolGUIDxe in
 * Z170X-SOC FORCE F20k: 318d8 and 31c54 (bands, steps, arrows), 33d1c (pictures of the steps), table at 8b0.
 */
export interface EdgeKit extends ClassicKit {
  /** Pictures of the Q-Flash sheet, which has numbers of its own. */
  art(number: number): Picture | null;
}

const YELLOW = 0xffffd800;
const ORANGE = 0xffff6a00;
const WHITE = 0xffffffff;
const PANEL: Frame = [0x2907, 0x2a07, 0x2b07, 0x2c07, 0x2d07, 0x2e07, 0x2f07, 0x3007, 0x3107];
const BAND: Strip = [0x3504, 0x3604, 0x3704];
const STEP: Strip = [0x3804, 0x3a04, 0x3c04];
const STEP_NOW: Strip = [0x3904, 0x3b04, 0x3d04];
const LABEL = 26;
const SPINNER = { first: 0x0b00, count: 12, back: 0x1700 };

export class EdgeFlashWindow extends ClassicFlashWindow {
  readonly #kit: EdgeKit;
  /** The board asks for the depth of the check before it shows the start button. */
  #asked = false;
  #time = 0;

  constructor(kit: EdgeKit, actions: WindowActions, title: string, about: FlashTexts, reboot: () => void) {
    super(kit, actions, title, about, reboot);
    this.#kit = kit;
  }

  protected override get main(): Rect { return this.area(284, 184, 706, 366); }
  protected override outline(p: Painter, r: Rect): void { this.#kit.frame(p, PANEL, r); }

  protected override paint(p: Painter, timeMs: number): void {
    this.#time = timeMs;
    if (this.run.step !== 2) this.#asked = false;
    super.paint(p, timeMs);
  }

  protected override back(): void {
    if (this.#asked && this.run.phase === 'idle') { this.#asked = false; this.focus = 'flash-fast'; } else super.back();
  }

  protected override steps(p: Painter): void {
    const { run } = this;
    const k = this.#kit;
    const r = this.area(284, 92, 706, 80);
    k.frame(p, PANEL, r);
    const band = k.picture(BAND[0])?.height ?? 38;
    k.strip(p, BAND, { x: r.x + 16, y: r.y + middle(r.height, band), width: r.width - 32, height: band });
    const height = k.picture(STEP[0])?.height ?? 22;
    const y = r.y + middle(r.height, height);
    const width = Math.trunc((r.width - 96) / 5);
    this.centre(p, this.text('Mode'), { x: r.x + 56, y, width: width - 16, height }, WHITE);
    ['Task', 'File', 'Run', 'Done'].forEach((name, i) => {
      const x = r.x + 48 + (i + 1) * width;
      const active = i === run.step;
      const cell = { x: x - 16, y, width: width + 24, height };
      k.strip(p, active ? STEP_NOW : STEP, cell);
      const mark = k.picture(active ? 0x3f04 : 0x3e04);
      if (mark) p.picture(mark, cell.x + cell.width + 2 * (4 - mark.width), y + middle(height, mark.height));
      const text = this.text(name);
      this.centre(p, text, { x: x + 8, y, width: width - 16, height }, active ? YELLOW : WHITE);
      p.region({ id: `flash-step:${i}`, role: 'tab', rect: cell, label: text, focused: active });
    });
  }

  protected override arrows(p: Painter, main: Rect): void {
    const { run } = this;
    const k = this.#kit;
    const put = (id: string, label: string, right: boolean, pictures: readonly [number, number, number], press: (() => void) | null): void => {
      const size = k.picture(pictures[0]);
      if (!size) return;
      const rect = { x: right ? main.x + main.width - 16 - size.width : main.x + 16, y: main.y + middle(main.height, size.height), width: size.width, height: size.height };
      const on = press !== null && (this.control(p, { id, rect, label, press }) || p.hovered(id));
      p.picture(k.picture(pictures[press === null ? 2 : on ? 1 : 0]), rect.x, rect.y);
    };
    put('flash-back', 'Back', false, [0x1504, 0x1604, 0x1704], run.step > 0 ? () => this.back() : null);
    put('flash-next', 'Next', true, [0x1804, 0x1904, 0x1a04], run.step === 1 ? () => { run.take(); this.focus = 'flash-fast'; } : null);
  }

  /** A picture with its name below, in one half of the window. */
  #choice(p: Painter, r: Rect, half: 0 | 1, id: string, label: string, pictures: readonly [number, number], press: () => void): void {
    const k = this.#kit;
    const normal = k.art(pictures[0]);
    if (!normal) return;
    const width = r.width >> 1;
    const box = { x: r.x + half * width + middle(width, normal.width), y: r.y + middle(r.height, normal.height + LABEL), width: normal.width, height: normal.height + LABEL };
    const on = this.control(p, { id, rect: box, label, press }) || p.hovered(id);
    p.picture(k.art(pictures[on ? 1 : 0]), box.x, box.y);
    this.centre(p, label, { ...box, y: box.y + normal.height, height: LABEL }, on ? YELLOW : WHITE);
  }

  protected override tasks(p: Painter, r: Rect): void {
    (['update', 'save'] as FlashJob[]).forEach((job, i) => this.#choice(p, r, i as 0 | 1, `flash-${job}`, this.text(job === 'update' ? 'Update BIOS' : 'Save BIOS'), job === 'update' ? [0x1f00, 0x2000] : [0x3300, 0x3400], () => {
      this.run.choose(job);
      this.focus = job === 'save' ? 'flash-next' : 'flash-file';
    }));
  }

  protected override progress(p: Painter, r: Rect): void {
    const { run } = this;
    const k = this.#kit;
    if (run.phase === 'idle' && run.job === 'update' && !this.#asked) {
      if (this.focus === 'flash-start') this.focus = 'flash-fast';
      const take = (intact: boolean) => (): void => { run.intact = intact; this.#asked = true; this.focus = 'flash-start'; };
      this.#choice(p, r, 0, 'flash-fast', this.text('Fast'), [0x0200, 0x0200], take(false));
      this.#choice(p, r, 1, 'flash-intact', this.text('Intact'), [0x0100, 0x0100], take(true));
      return;
    }
    const back = k.art(SPINNER.back);
    if (!back) return;
    const words = { idle: 'Press to Start', reading: 'Reading file...', verifying: 'Verifying...', updating: 'Updating...', saving: 'Saving...', done: 'Done' };
    const text = this.text(words[run.phase]);
    const box = { x: r.x + middle(r.width, back.width), y: r.y + middle(r.height, back.height + LABEL), width: back.width, height: back.height + LABEL };
    const label = { ...box, y: box.y + back.height, height: LABEL };
    p.picture(back, box.x, box.y);
    if (run.phase === 'idle') {
      const on = this.control(p, { id: 'flash-start', rect: box, label: text, press: () => run.start() }) || p.hovered('flash-start');
      this.centre(p, text, label, on ? YELLOW : ORANGE);
      return;
    }
    p.picture(k.art(SPINNER.first + 0x100 * (Math.trunc(this.#time / 100) % SPINNER.count)), box.x, box.y);
    this.centre(p, `${text} ${run.progress}%`, label, YELLOW);
    p.region({ id: 'flash-progress', role: 'text', rect: box, label: `${text} ${run.progress}%`, origin: WINDOW.flash });
    p.mask(box);
  }

  protected override done(p: Painter, main: Rect): void {
    const k = this.#kit;
    const r = inside(main, 0);
    const update = this.run.job === 'update';
    const pic = k.art(0x2900);
    if (!update || !pic) { this.centre(p, this.text(update ? 'BIOS Update is Completed' : 'BIOS Image saved'), r, YELLOW); return; }
    const box = { x: r.x + middle(r.width, pic.width), y: r.y + middle(r.height, pic.height + 2 * LABEL), width: pic.width, height: pic.height + 2 * LABEL };
    const label = this.text('Reboot');
    const on = this.control(p, { id: 'flash-reboot', rect: box, label, press: this.reboot }) || p.hovered('flash-reboot');
    this.centre(p, this.text('BIOS Update is Completed'), { ...box, x: r.x, width: r.width, height: LABEL }, YELLOW);
    p.picture(k.art(on ? 0x2a00 : 0x2900), box.x, box.y + LABEL);
    this.centre(p, label, { ...box, y: box.y + LABEL + pic.height, height: LABEL }, on ? YELLOW : WHITE);
  }
}
