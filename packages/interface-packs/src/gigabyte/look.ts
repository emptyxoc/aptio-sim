import type { Rect } from '@aptio/contracts';
import type { Painter } from '@aptio/renderer';
import type { ModernLook } from '../gigabyte-windows/modern.ts';
import { ninePicture } from '../gigabyte-windows/modern.ts';
import type { PageAssets, PageData } from './page.ts';

const luminance = (argb: number): number => 0.299 * ((argb >>> 16) & 255) + 0.587 * ((argb >>> 8) & 255) + 0.114 * (argb & 255);
/** The light or the dark one of two colours, whichever can be read on the ground. */
const readable = (ground: number, own: number): number => (Math.abs(luminance(ground) - luminance(own)) >= 70 ? own : luminance(ground) < 128 ? 0xffffffff : 0xff1c1c1f);

export function drawDialog(p: Painter, d: PageData, a: PageAssets, r: Rect, title: string): void {
  const pic = a.picture(0x532);
  // The picture has a soft shadow around the window.
  const edge = 10;
  if (pic) ninePicture(p, pic, { x: r.x - edge, y: r.y - edge, width: r.width + 2 * edge, height: r.height + 2 * edge }, { x: Math.trunc(pic.width * 0.36), y: Math.trunc(pic.height * 0.36) });
  else p.rect(r, d.entry(44, 0xff202020));
  const f = a.font(28);
  if (f) p.text(f.font, title, r.x + Math.trunc((r.width - f.measure(title)) / 2), r.y + 26 + f.baseline, d.entry(35, d.colour('window', 'text')));
}

/** A bar of three pictures: the caps keep their width, the middle fills the rest. */
export function pictureStrip(p: Painter, a: PageAssets, ids: readonly [number, number, number], r: Rect): void {
  const [left, centre, right] = ids.map((id) => a.picture(id));
  if (!left || !centre || !right) return;
  const cap = Math.min(left.width, r.width >> 1);
  p.picture(left, r.x, r.y, { width: cap, height: r.height });
  p.picture(centre, r.x + cap, r.y, { width: r.width - 2 * cap, height: r.height });
  p.picture(right, r.x + r.width - cap, r.y, { width: cap, height: r.height });
}

/**
 * Pictures and colour table entries of the theme. Which entry a part takes was found by comparing the table with
 * pictures of the light and the dark theme of a Z890 and an X870 board.
 */
export function modernLook(d: PageData, a: PageAssets): ModernLook {
  const text = d.colour('window', 'text', 0xff000000);
  const accent = d.entry(1, text);
  const field = d.entry(4, 0xff707070);
  const panel = d.entry(44, 0xff333333);
  const light = luminance(text) < 128;
  const pic = (id: number) => a.picture(id);
  const strip = (p: Painter, ids: readonly [number, number, number], r: Rect): void => pictureStrip(p, a, ids, r);
  return {
    text, accent, field, panel,
    onAccent: readable(accent, text), faint: d.entry(9, 0xff808080), fieldText: readable(field, text),
    cell: light ? d.entry(20, 0xffbbbbbb) : 0xff3a3a3a, rows: light ? [d.entry(20, 0xffbbbbbb), d.entry(21, 0xffcfcfcf)] : [0xff1f1f1f, 0xff0f0f0f], rowX: 2,
    panelText: readable(panel, 0xffecedee), buttonText: d.state('button', 0, 'text') ?? text,
    fan: pic(0xa0a), thermometer: pic(0xa0b), small: pic(0xa33), warning: pic(0xa46), point: pic(0x333), rule: pic(0x30a), arrow: null,
    usb: { normal: [pic(0xc78)], active: [pic(0xc79)] }, chip: [pic(0xc0c), pic(0xc0b)], reboot: [pic(0xc20), pic(0xc1f)],
    radio: [pic(0xb14), pic(0xb15)], check: [pic(0x33c), pic(0x33e)],
    bar: (p, r, full) => strip(p, full ? [0xc14, 0xc15, 0xc16] : [0xc17, 0xc18, 0xc19], r),
    button: (p, r, state) => { p.picture(pic(state === 'active' ? 0x420 : 0x41e), r.x, r.y, { width: r.width, height: r.height, filter: 'linear' }); },
    chosen: (p, r) => p.rect(r, accent),
    dialog: (p, r, title) => drawDialog(p, d, a, r, title),
  };
}
