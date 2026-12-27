import type { Origin, Rect } from '@aptio/contracts';
import type { Painter } from '@aptio/renderer';
import { wrapText } from '@aptio/renderer';
import type { Face } from '../gigabyte-windows/drawn.ts';
import { DrawnWindow } from '../gigabyte-windows/drawn.ts';
import type { DropDown, WindowActions } from '../gigabyte-windows/window.ts';
import type { SetupMemory } from '../shared/memory.ts';

const LOOK: Origin = { tag: 'inferred', rule: 'asus-2011-dialog-look-not-read' };
const BOX: Rect = { x: 262, y: 194, width: 500, height: 380 };

export interface NoteKit {
  face: Face;
  size: { width: number; height: number };
  window(p: Painter, r: Rect, title: string): void;
  pieces(p: Painter, r: Rect, state: 0 | 1 | 2): void;
}

/** "Quick Note": free text that the board keeps. */
export class NoteWindow2011 extends DrawnWindow {
  readonly #k: NoteKit;
  readonly #memory: SetupMemory;
  #text: string;

  constructor(kit: NoteKit, memory: SetupMemory, actions: WindowActions) {
    super(actions);
    this.#k = kit;
    this.#memory = memory;
    this.#text = memory.note;
    this.focus = 'note';
  }

  protected face(): Face { return this.#k.face; }

  protected override own(key: string): boolean {
    if (this.focus !== 'note') return false;
    if (key === 'Backspace') this.#text = this.#text.slice(0, -1);
    else if (key === 'Enter') this.#text += '\n';
    else if ([...key].length === 1 && this.#text.length < 1000) this.#text += key;
    else return false;
    return true;
  }

  protected paint(p: Painter): void {
    p.modal();
    p.region({ id: 'outside', role: 'region', rect: { x: 0, y: 0, ...this.#k.size } }, { click: (b) => { if (b === 2) this.back(); } });
    this.#k.window(p, BOX, 'Quick Note');
    p.region({ id: 'dialog', role: 'dialog', rect: BOX, label: 'Quick Note', origin: LOOK });
    const field = { x: BOX.x + 24, y: BOX.y + 60, width: BOX.width - 48, height: 252 };
    const focused = this.control(p, { id: 'note', rect: field, label: this.#text, role: 'value', press: () => {}, origin: LOOK });
    p.rect(field, 0xffa0a0a0);
    const lines = wrapText(this.#text, this.#k.face.font, field.width - 12).map((l) => l.text).slice(-13);
    lines.forEach((l, i) => this.write(p, l, field.x + 6, field.y + 3 + 19 * i, 0xff000000));
    const last = lines.at(-1) ?? '';
    if (focused) p.rect({ x: field.x + 6 + this.#k.face.measure(last), y: field.y + 18 + 19 * Math.max(0, lines.length - 1), width: 8, height: 2 }, 0xff000000);
    const buttons: [string, string, () => void][] = [['save', 'Save', () => { this.#memory.note = this.#text; this.actions.close(); }], ['cancel', 'Cancel', () => this.back()]];
    buttons.forEach(([id, label, press], i) => {
      const r = { x: BOX.x + 110 + 150 * i, y: BOX.y + BOX.height - 50, width: 130, height: 29 };
      const lit = this.control(p, { id, rect: r, label, press, origin: LOOK });
      this.#k.pieces(p, r, lit ? 1 : p.hovered(id) ? 2 : 0);
      this.centre(p, label, r);
    });
  }

  protected paintDrop(_p: Painter, _d: DropDown): void {}
}
