import type { FirmwareIdentity, HardwareState } from '@aptio/contracts';
import type { ProgramTexts } from '../asus/sheets.ts';
import type { Widget } from '../asus/interpreter/index.ts';
import { P, walk } from '../asus/interpreter/index.ts';

const EMPTY = 'N/A';

/** What the setup code writes over the stored "N/A", by the English caption next to it. */
function valueOf(caption: string, hw: HardwareState, id: FirmwareIdentity, ez: boolean): string | null {
  const { cpu, memory, board } = hw;
  const volts = (rail: string): string | null => (hw.voltages[rail] === undefined ? null : `${hw.voltages[rail]!.toFixed(3)} V`);
  const degrees = (sensor: string): string | null => (hw.temperatures[sensor] === undefined ? null : `${Math.round(hw.temperatures[sensor]!)}°C`);
  const mhz = `${(cpu.currentRatio * cpu.bclkMHz / 1000).toFixed(2)} GHz`;
  switch (caption) {
    case 'Motherboard': return id.board.value || board.model;
    case 'BIOS Ver.': return id.biosVersion.value || board.biosVersion;
    case 'BIOS Build Date': return id.biosDate.value || board.biosDate;
    case 'System Temperature': return degrees('board');
    case 'CPU': return cpu.model;
    case 'Frequency': return mhz;
    case 'Core Temperature': return degrees('cpu');
    case 'Core Voltage': return volts('vcore');
    case 'Size': return `${memory.slots.reduce((a, s) => a + (s.populated ? s.capacityMB : 0), 0)} MB`;
    case 'Speed': return ez ? mhz : `${memory.generation} ${memory.speedMTs} MT/s`;
    case 'Memory Info': return `${memory.generation} ${memory.speedMTs} MT/s`;
    case 'Voltage': return volts('dram');
    case 'System 12V': return volts('12v');
    case 'System 5V': return volts('5v');
    case 'System 3.3V': return volts('3v3');
    default: return null;
  }
}

export interface InfoField { widget: Widget; caption: string }

/**
 * Pairs every stored "N/A" with its caption: the element before it in a row or column, else the text
 * left of it on the same line, else the nearest text above. The code sets them by number; the place
 * says the same and holds for all images.
 */
export function infoFields(roots: readonly Widget[], texts: ProgramTexts): InfoField[] {
  const out: InfoField[] = [];
  const english = (w: Widget): string => (w.kind === 'label' && w.text ? texts.toEnglish(w.text).trim() : '');
  for (const parent of walk(roots)) {
    parent.children.forEach((w, i) => {
      if (english(w) !== EMPTY) return;
      let caption: string | undefined;
      if (parent.kind !== 'panel') caption = english(parent.children[i - 1] ?? w);
      if (parent.kind === 'row' && i === 0) {
        // The value has a row of its own, next to the caption.
        const above = [...walk(roots)].find((x) => x.children.includes(parent));
        caption = above ? english(above.children[above.children.indexOf(parent) - 1] ?? w) : undefined;
      }
      if (parent.kind === 'panel') {
        const x = w.style.px(P.x);
        const y = w.style.px(P.y);
        const others = parent.children.filter((c) => { const t = english(c); return t !== '' && t !== EMPTY; });
        const left = others.filter((c) => c.style.px(P.y) === y && c.style.px(P.x) < x).sort((a, b) => b.style.px(P.x) - a.style.px(P.x))[0];
        const above = others.filter((c) => c.style.px(P.x) === x && c.style.px(P.y) < y).sort((a, b) => b.style.px(P.y) - a.style.px(P.y))[0];
        const found = left ?? above;
        caption = found && english(found);
      }
      if (caption && caption !== EMPTY) out.push({ widget: w, caption });
    });
  }
  return out;
}

export function fillInfo(fields: readonly InfoField[], hw: HardwareState, id: FirmwareIdentity, ez: boolean): void {
  fields.forEach(({ widget, caption }, i) => {
    const value = valueOf(caption, hw, id, ez);
    widget.text = value ?? EMPTY;
    widget.region = {
      id: `info:${i}`, role: 'value', label: `${caption}: ${widget.text}`,
      origin: value === null ? { tag: 'inferred', rule: 'value-not-simulated' } : { tag: 'simulated' },
    };
  });
}
