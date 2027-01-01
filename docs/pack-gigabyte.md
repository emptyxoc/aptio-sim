# Gigabyte interface pack (UC BIOS 2.0, 800 series)

Advanced Mode at 1920 x 1080, drawn from the records of `extractGigabyte()` ([assets-gigabyte.md](assets-gigabyte.md)) in the theme the board starts with. Positions and colours come from the code and data of the image. **Nothing was compared pixel by pixel with a real screen.** `finished` is false, `verifiedBoards` is empty.

Boards: X870 AORUS TACHYON ICE, X870 AORUS ELITE WIFI7, Z890 AORUS TACHYON DUO X ICE, Z890 AORUS MASTER AI TOP, X670E AORUS MASTER F43. Smart Fan 6, SPD Info and Q-Flash:
[pack-gigabyte-windows.md](pack-gigabyte-windows.md). Easy Mode, favourites, profiles and the language list: `gigabyte-windows/easy.ts`,
`shared/extras.ts`.

Addresses are RVAs in `CoolGUIDxe` of the X870 AORUS TACHYON ICE F10.

## From the image

- Background, logo, tab bar, tabs, item list, rows, help text, panel frame, bottom buttons, three header icons: position, size, picture, colour.
- Menus, values, help texts: the form data, as in every pack.
- `Smart Fan 6` by its string number in the button call; `Q-Flash`, ` [F6]` and ` [F8]` are fixed texts in the module (file offset 74828).
- Key list from `AMITSE` (F1, F5, F7, F10, F12, arrows, Esc), shown by F1.

## Read from the code, kept in `profile.ts`

| Rule | Evidence |
|---|---|
| Letters are 0.8 of the asked size; Noto Sans JP first, then Noto Sans | font code, the same in all three images |
| Baseline = top + (ascender + descender) of the letters + 0.08 of the size, cut to whole pixels | the same |
| Every letter's width is cut to whole pixels, no kerning; a space is half the letter size, and measuring counts one pixel more for it | the same |
| Line step = ascender + line gap, cut | the same |
| Button text in size 20, centred | 22de7 to 22e82 |
| Date and, below it, the day of the week in size 24, then the time in size 48 at 4 pixels after it, both centred in a 52 pixel window | 32f9e to 33082 |
| Headings take table colour 111. The code gives it to one row type; that this is the heading follows from the manual's pictures | 467ec |
| Star of a favourite: picture 0x350, right edge 8 before the value | 467ec |
| Date and time values stand in square brackets, all other values do not | 6de18, 6dee6; no brackets in the option builder 58ee4 |
| Fourth header button at 1505, 16 | header code, not in the records |
| Lower scroll arrow is the upper one mirrored | 5c2d to 5cb9 |

## Themes of 2023 in this engine

X670E AORUS MASTER F43 and Z890 AORUS MASTER AI TOP F21b start with `ThemeAorus2023` (record version 21). The engine draws another page for versions 21 to 30. Addresses are from the F43.

| Part | Evidence |
|---|---|
| Starts with version 21, else with the first theme | 12133 to 12169 |
| Six tabs as wide as picture 0x41e, spread over 1840 pixels from x 40, y 108; active and hovered 0x41f | 336f4 |
| Four buttons: Smart Fan (icon 0x835), Q-Flash (0x833), Help (0x83d), search (0x83c) at y 952 | 334b0 |
| No icons in the header; mode tabs at 876 and 876 + 373 | 5aa44, 5a814 |
| Rows striped ff1f1f1f and ff0f0f0f: metric 18 is one number of 64 bits | theme |
| Marker and label two columns further right when metric 23 is set | 45f2a |
| Chosen row: pictures 0x42c, 0x42d, 0x42e | theme |
| "Back" with picture 0x448, centred in theme rectangle 6 | 1d71c, 34aae |
| Title of a window on picture 0x505 at 708, 29, size 30 | 1a3f4 |

Compared by eye with pictures in Gigabyte's BIOS manual of the AMD 600 series (261019). Most of them show the engine before this one, which has other letters and rows of 31 pixels. The path line above the list is taken from the one picture with the newer letters and is tagged inferred. Not drawn: the current values right of a setting. The favourites page starts empty; in the manual it has entries.

## Inferred (tagged so in the app)

- State 5 is the active tab and the selected row.
- The icons mean help, screenshot, search and language: taken from their pictures.
- The icon of the fourth header button is centred in it.
- The list scrolls by whole rows.
- Windows (option list, questions, help, search) and the scroll bar's thumb: the frame is the theme's own picture (0x532), the thumb is a plain shape.

## Not drawn

- System Information (F9) on boards whose file has no "System Info" page to open.
- Icons of the two bottom buttons: not found in any theme.

## Information panel

- Content: an ordinary form of the main form set, "Standard Profile". `CoolSetupDataDxe` hands its number to the setup (X870 2A27, file offset 154c; Z890 2CC4, 14b0); the reader takes it from that code (`PANEL_PAGE`).
- Layout from 341a8, 53c2c, 339fc: subtitle = heading (28, table colour 35) or, when empty, a line (picture 308); text row = card with label (24, colour 34), number (36), unit (24, what follows the last digit, at most 8 characters) and a second part after "|" (22). Two cards side by side at x 32 and 288, 70 per line; a heading takes 36.
- Suppressed, grayed and disabled rows are skipped. The numbers come from the virtual hardware. Their decimals follow format strings of the module, which one belongs to which card is **not proven**.
- Z890 leaves "Module MFG ID" and "DRAM MFG ID" empty: no value known.

## How number settings are written

AMITSE (67f34) asks the overclocking service in `GenericComponentDxeEntry` (F2BB8606-47E2-4B26-86F7-3EEED25A7F47). Its tables are read by `setup-data.ts` in interface-assets, the rows are filled by `provider.ts` in bindings.

| Items | Shown | Status |
|---|---|---|
| Voltages, loadlines, DVID (item table) | 0 = "Auto", 1 = "Normal" unless text flag 2000 | read from the code, same in X870 Tachyon, X870 Elite and Z890 |
| Clocks (item table) | 0 = "Auto" when item flag 2 or 8 | the same |
| Ratios, memory multiplier, timings (list) | 0 = "Auto" | inferred: the "Auto" flag of these items is set at run time; some may say "Disabled" |
| 16-bit numbers with default 65535 | "Auto" | a position that does not exist is "Auto" (72c4) |
| Voltage typed in | the next step that is not smaller; past the last one "Auto" | steps from the item's first driver; which chip is fitted is probed at run time |
| Ratio, clock or timing typed in | "Auto" outside the limits; items with a step take the next one that is not smaller | read from the code (16f0c) |
| The same with + and − | one step up from "Auto" is the lowest value; past either end comes "Auto"; − on "Auto" does nothing | read from the code (17189) |
| Limits: graphics clock of AMD boards | 200 to 3000, 400 to 3200 or 400 to 4500 MHz | read from each image |
| Limits: CPU ratio, current and power limits of AM4, AM5 and Intel 100 to 800 series | AMD ratios 8.00 to 63.75 in steps of 0.25, Intel up to 127 | read from the code of nine images (`FROM_CODE` in `bindings/src/numbers.ts`), used for boards with the same chipsets: inferred |
| Limits: timings, memory multiplier, other ratios | from the chip manufacturer's page, else plausible ones | inferred: the board works them out while it starts |
