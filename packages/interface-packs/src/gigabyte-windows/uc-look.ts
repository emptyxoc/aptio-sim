import type { Rect } from '@aptio/contracts';
import type { Painter, Picture } from '@aptio/renderer';
import type { Strip } from '../gigabyte-old/layout.ts';
import type { Face } from './drawn.ts';
import type { ModernLook } from './modern.ts';
import { ninePicture } from './modern.ts';

/** The skin of the picture of an X870 AORUS ELITE WIFI7 with an early BIOS. Its art is in the Z790 AORUS ELITE AX image. */
export function ucLook(pic: (n: number) => Picture | null, strip: (p: Painter, s: Strip, r: Rect) => void, font: (n: number) => Face): ModernLook {
  const orange = 0xffff6400;
  const white = 0xffffffff;
  return {
    text: white, accent: orange, onAccent: white, faint: 0xff303030, field: 0xff505050, fieldText: white, cell: 0xff3a3535,
    rows: [0xff1f1f1f, 0xff0f0f0f], rowX: 42, panel: 0xff181818, panelText: white, buttonText: white,
    fan: pic(0x0a08), thermometer: pic(0x0b08), small: pic(0x3308), warning: pic(0x4608), point: null, rule: pic(0x0801), arrow: null,
    usb: { normal: [pic(0x030a), pic(0x070a), pic(0x010a)], active: [pic(0x030a), pic(0x070a), pic(0x010a)] },
    chip: [pic(0x0c0a), pic(0x0b0a)], reboot: [pic(0x200a), pic(0x1f0a)], radio: [pic(0x1409), pic(0x1509)], check: [pic(0x3c01), pic(0x3e01)],
    bar: (p, r, full) => strip(p, full ? [0x140a, 0x150a, 0x160a] : [0x170a, 0x180a, 0x190a], r),
    button: (p, r, state) => { p.picture(pic(state === 'active' ? 0x5102 : 0x5002), r.x, r.y, { width: r.width, height: r.height, filter: 'linear' }); },
    chosen: (p, r) => strip(p, [0x2c02, 0x2d02, 0x2e02], r),
    dialog: (p, r, title) => {
      const back = pic(0x3203);
      if (back) ninePicture(p, back, { x: r.x - 26, y: r.y - 26, width: r.width + 52, height: r.height + 52 }, { x: 80, y: 80 });
      const f = font(28);
      p.text(f.font, title, r.x + Math.trunc((r.width - f.measure(title)) / 2), r.y + 26 + f.baseline, orange);
    },
  };
}
