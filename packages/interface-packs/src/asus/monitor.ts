import type { HardwareState } from '@aptio/contracts';
import type { Widget } from './interpreter/index.ts';
import { make } from './interpreter/index.ts';
import type { MonitorLines, MonitorStyles, ProgramTexts } from './sheets.ts';

type Cell = [caption: string, value: string | null, wide?: boolean];

const volts = (v: number | undefined): string | null => (v === undefined ? null : `${v.toFixed(3)} V`);

/**
 * Captions by their English text in the image, values from the virtual hardware. Two arrangements
 * exist: with "CPU/Memory" and "Prediction" when the image has these texts (hwj-16), else "CPU",
 * "Memory" and "Voltage" (kg-01). The order is code in the image and was read from the screenshots.
 * Boards for AMD processors have both sets of texts, and without AI overclocking they show the second
 * one, without a memory voltage (screen of a ROG STRIX B550-F GAMING, 1004).
 */
function groups(hw: HardwareState, texts: ProgramTexts): [string, Cell[]][] {
  const { cpu, memory } = hw;
  const populated = memory.slots.filter((s) => s.populated);
  const capacity = `${populated.reduce((a, s) => a + s.capacityMB, 0)} MB`;
  const temperature = hw.temperatures['cpu'];
  const both = texts.idOf('CPU/Memory') !== null && texts.idOf('Prediction') !== null;
  const plainAmd = both && cpu.manufacturer === 'AMD' && !texts.hasAiOverclocking;
  const ai = both && !plainAmd;
  const vcore = texts.idOf('Core Voltage') !== null ? 'Core Voltage' : 'Vcore';
  const main: Cell[] = [
    ['Frequency', `${Math.round(cpu.currentRatio * cpu.bclkMHz)} MHz`],
    ['Temperature', temperature === undefined ? null : `${Math.round(temperature)}°C`],
    [plainAmd && texts.idOf('BCLK Freq') !== null ? 'BCLK Freq' : 'BCLK', `${cpu.bclkMHz.toFixed(ai ? 2 : 1)} MHz`],
    [vcore, volts(hw.voltages['vcore'])],
    ['Ratio', `${cpu.currentRatio}x`],
  ];
  if (ai) {
    return [
      ['CPU/Memory', [...main, ['DRAM Freq.', `${memory.speedMTs} MHz`], ['DRAM Volt.', volts(hw.voltages['dram'])], ['Capacity', capacity]]],
      // The board learns these numbers over several starts, so there is nothing to show.
      ['Prediction', [
        ['Cooler', null, true], ['NonAVX V req for Target', null], ['Max nonAVX Stable', null], ['AVX V req for Target', null],
        ['Max AVX Stable', null], ['Cache V req for Target', null], ['Max Cache Stable', null],
      ]],
    ];
  }
  return [
    ['CPU', main],
    ['Memory', [['Frequency', `${memory.speedMTs} MHz`], ...(plainAmd ? [] : [['Voltage', volts(hw.voltages['dram'])] as Cell]), ['Capacity', capacity]]],
    ['Voltage', [['+12V', volts(hw.voltages['12v'])], ['+5V', volts(hw.voltages['5v'])], ['+3.3V', volts(hw.voltages['3v3'])]]],
  ];
}

/** Fills the two stored groups of the newer monitor. Which line style belongs to which part is a rule. */
export function fillMonitorLines(hw: HardwareState, texts: ProgramTexts, s: MonitorLines): void {
  const all = groups(hw, texts).map(([title, cells], g) => [
    make('flow', s.headingRow, { children: [make('label', s.heading, { text: texts.find(title) ?? title })], origin: { tag: 'inferred', rule: 'monitor-line-styles' } }),
    make('flow', s.group, { children: cells.map(([caption, value], i) => make('flow', s.line, {
      region: {
        id: `monitor:${g}:${i}`, role: 'value', label: `${caption}: ${value ?? '-'}`,
        origin: value === null ? { tag: 'inferred', rule: 'monitor-value-not-simulated' } : { tag: 'simulated' },
      },
      children: [make('label', s.caption, { text: texts.find(caption) ?? caption }), make('label', s.value, { text: value ?? '-' })],
    })) }),
  ]);
  s.first.children = all[0] ?? [];
  s.second.children = all.slice(1).flat();
}

export function monitorWidgets(hw: HardwareState, texts: ProgramTexts, s: MonitorStyles): Widget[] {
  const out: Widget[] = [];
  groups(hw, texts).forEach(([title, cells], g) => {
    if (g > 0 && s.divider) out.push(make('picture', s.divider));
    out.push(make('label', s.heading, { text: texts.find(title) ?? title }));
    cells.forEach(([caption, value, wide], i) => {
      // '-' is what the image itself stores for a value that is not there yet.
      const text = value ?? '-';
      out.push(make('flow', wide ? s.wideCell : s.cell, {
        region: {
          id: `monitor:${g}:${i}`, role: 'value', label: `${caption}: ${text}`,
          origin: value === null ? { tag: 'inferred', rule: 'monitor-value-not-simulated' } : { tag: 'simulated' },
        },
        children: [
          make('label', wide ? s.wideCaption : s.caption, { text: texts.find(caption) ?? caption }),
          make('label', wide ? s.wideValue : s.value, { text }),
        ],
      }));
    });
  });
  return out;
}
