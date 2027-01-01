# Renderer toolkit

Package `@aptio/renderer`. Software CanvasKit only. All coordinates are native screen pixels, all colours are `0xAARRGGBB` numbers.
The API below is stable: additions only. `packages/interface-packs/src/ami-text` is the reference pack.

## Host

| Call | Purpose |
|---|---|
| `await loadCanvasKit({ wasmUrl? })` | One instance per realm. Node finds the wasm itself, Vite bundles it, another origin is refused. |
| `createRasterHost({ canvasKit, size })` | `.draw(view, timeMs?)` gives RGBA pixels, `.paint(canvas => ...)` the same for loose parts, `.png()` the last frame, `.dispose()`. |
| `mountView(canvasElement, viewOrFactory, { canvasKit, size, scale, keyTarget, onFrame })` | Browser: blits, scales as a whole (`'fit'`, `'integer'`, number), converts pointer positions, draws only after `requestRedraw()`. `.sendKey('F10')` serves the key bar. |

```ts
const mounted = mountView(el, (requestRedraw) => pack.createView({ ...ctx, canvasKit, requestRedraw }), { canvasKit, size: ctx.size });
```

## A pack's view

```ts
import { FontLibrary, PictureCache, Scene, SetupController } from '@aptio/renderer';

function createView(ctx: PackContext): PackView {
  const scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
  const pictures = new PictureCache(ctx.canvasKit, ctx.resources);
  const fonts = new FontLibrary(ctx.canvasKit);
  const setup = new SetupController(ctx, { keyMap: MY_KEYS, viewport: 18 });
  return {
    draw: (canvas, timeMs) => scene.frame(canvas, timeMs, (p) => {
      p.picture(pictures.get('pack:12'), 0, 0);
      const font = fonts.outline(ctx.resources.fonts[0]!, { size: 20 })!;
      p.region({ id: 'tab:0', role: 'tab', rect: { x: 20, y: 60, width: 120, height: 32 }, label: 'Main' },
        { click: () => setup.selectTab(0), cursor: 'pointer' });
      p.text(font, 'Main', 30, 82, p.hovered('tab:0') ? 0xffffffff : 0xffc0c0c0);
    }),
    pointer: (e) => scene.pointer(e),
    key: (k) => setup.key(k),
    regions: () => scene.regions(),
    masks: () => scene.masks(),
    cursor: () => scene.cursor(),
    dispose: () => { setup.dispose(); scene.dispose(); pictures.dispose(); fonts.dispose(); },
  };
}
```

## Parts

- **`Painter`** (the `p` above): `clear`, `rect`, `frame`, `roundRect`, `gradient`, `line`, `polyline`, `polygon`, `circle`, `picture` (source part, size, alpha, tint), `ninePatch`, `tile`, `text` (baseline, align, `maxWidth` + ellipsis), `textBlock` (wrapped, scrolled), `clip`, `fade`, `region`, `modal`, `mask`, `hovered`, `pressed`.
- **`region(sceneRegion, handlers)`**: handlers are `click`, `press`, `drag`, `release`, `enter`, `wheel`, `cursor`. The topmost region wins. After `p.modal()` only later regions react. Give every region the row's `origin` for the overlay.
- **`PictureCache`**: `get('packId:index')` gives a decoded picture or null. Decoded once, limited in memory, raw file colours without colour management. Do not keep a `Picture` between frames, ask again. `failures()` says what could not be decoded.
- **`Backdrop`** (used by `picture`): large pictures at the bottom of a frame are kept as finished pixels from the second frame on. They are
  used again only when nothing but `clear` and the same pictures lie beneath, so the result is the same, pixel by pixel. At most 64 MB.
  Pictures without any transparency are marked as opaque, which the software renderer draws much faster.
- **Fonts** share the `TextFont` interface (`width`, `draw`, `ascent`, `lineHeight`): `FontLibrary.outline(fontRef, { size, hinting, edging, wholeAdvances, letterSpacing, fallback })`, `new BitmapFont(ck, uefiFontData(fontRef)!)`, `new PictureFont(ck, { glyph, colour: 'as-is' | 'tint', ... })`. `fonts.add(font)` frees it with the library. There are no system fonts: a missing glyph uses `fallback` or shows the font's own gap.
- **`wrapText(text, font, width, rule)`**, **`cutText`**: rules for word or character breaks, long words, kept spaces, line limit and ellipsis.
- **`plainText(text)`**, **`splitMarkup(text)`**: strings of ASRock and ASUS hold codes such as `ESC{p200#` and `ESC[1;37;m`, ASUS also with a literal `\x1b`. `plainText` removes them and other control characters; `splitMarkup` gives `{ codes, text }[]` for a pack that wants to use them. Codes without ESC are left alone, no image had any.
- **`DoubleClick`**: `hit(id)` is true on the second click on the same thing within 500 ms.
- **`ColourTable(records, theme?)`**: `get(widget, property, fallback)`; `missing()` lists what fell back.

## Controls

State machines without look, for keyboard and mouse. A pack draws their state and calls their methods from its regions.

- **`SetupController(ctx, options)`** is the whole behaviour of a setup utility: tabs, submenu stack, focus, editors, dialogs.
  - Draw `tabs`, `tabBar.index`, `page`, `rows`, `list` (`visible()`, `scroll`, `index`), `focused`, `dateTime` and, on top, `overlay` (`kind`: options, number, text, password, ordered, message, save, help, search).
  - Call `key(k)`, `run(command)`, `selectTab(i)`, `focus(i)`, `activate(row)`, `step(row, 1 | -1)`, `commit()`, `cancel()`, `back()`.
  - Options: `keyMap` and `viewport` are required. `rowHeight`, `popupViewport`, `texts` (the firmware's own words), `wrap`, `tabsInSubmenu`, `outOfRange`, `typeToEdit`, `focusButton`, and `onCommand` / `onActivate` for what only one family does.
  - A page opens at its top, even if the first selectable row is below the visible part. A number that is typed is taken over by Enter, Up, Down and Tab. A row that leads to its own page runs its action (save, defaults) and is not opened again.
- **`ListModel`**: focus and scrolling for rows of any height. **`scrollThumb`**, **`scrollFromThumb`**: scroll bar there and back.
- **`NumericInput`**, **`TextInput`**, **`DateTimeInput`**, **`OptionPopup`** (skips grayed options), **`OrderedListEditor`**, **`MessageDialog`**, **`SaveDialog`**, **`PasswordDialog`** (keeps the length only), **`HelpPanel`**, **`SearchPanel`**, **`TabBar`** can be used alone.

## Tests a pack can copy

`packages/interface-packs/test/ami-text/drive.ts` uses a view like a person. `walk(driver, keyboard(driver))` and `walk(driver, mouse(driver))` go to every row of every page and open everything that opens.
