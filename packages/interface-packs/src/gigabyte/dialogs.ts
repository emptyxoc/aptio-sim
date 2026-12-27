import type { DialogTheme } from '../shared/dialogs.ts';
import type { PageAssets, PageData } from './page.ts';
import { drawDialog } from './look.ts';
import { INFERRED } from './profile.ts';

/** Frame and buttons are pictures of the theme; where the texts stand in them is not read from the image. */
export function dialogTheme(data: PageData, assets: PageAssets): DialogTheme {
  const { font, baseline, line, measure } = assets.font(24)!;
  const text = data.colour('window', 'text', 0xff000000);
  return {
    font, baseline, line, measure, text, selectedText: text,
    // Dark text needs a light window and the other way round; themes come in both kinds.
    back: luminance(text) < 128 ? 0xfff4f4f5 : 0xff18181b,
    frame: data.state('info-panel', 0, 'frame') ?? text,
    accent: data.state('tab', 5, 'frame') ?? text,
    grayed: data.colour('row', 'grayedText'),
    selected: data.state('row', 5, 'fill') ?? 0,
    editText: data.colour('row', 'editText', 0xffffffff),
    editFill: data.colour('row', 'editFill', 0xff404040),
    item: 32,
    scale: 1,
    origin: INFERRED.dialog,
    window: { side: 56, header: 88 - line, bottom: 44, draw: (p, r, title) => drawDialog(p, data, assets, r, title) },
    button: (p, r, label, focused) => {
      p.picture(assets.picture(focused ? 0x452 : 0x450), r.x, r.y, { width: r.width, height: r.height, filter: 'linear' });
      p.text(font, label, r.x + Math.trunc((r.width - measure(label)) / 2), r.y + Math.trunc((r.height - line) / 2) + baseline, data.state('button', 0, 'text') ?? text);
    },
  };
}

function luminance(argb: number): number {
  return 0.299 * ((argb >>> 16) & 255) + 0.587 * ((argb >>> 8) & 255) + 0.114 * (argb & 255);
}
