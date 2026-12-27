# Gigabyte interface pack (UC BIOS 2.0, 800 series)

Advanced Mode at 1920 x 1080, drawn from the records of `extractGigabyte()` ([assets-gigabyte.md](assets-gigabyte.md)) in the theme the board starts with. **No picture of a real screen was available**: positions and colours come from the code and data of the image, nothing has been compared. `finished` is false, `verifiedBoards` is empty.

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
| Date in size 24, then the time in size 48 at 4 pixels after it, both centred in a 52 pixel window | 32f9e to 33082 |
| Date and time values stand in square brackets, all other values do not | 6de18, 6dee6; no brackets in the option builder 58ee4 |
| Fourth header button at 1505, 16 | header code, not in the records |
| Lower scroll arrow is the upper one mirrored | 5c2d to 5cb9 |

## Inferred (tagged so in the app)

- State 5 is the active tab and the selected row.
- The icons mean help, screenshot, search and language: taken from their pictures.
- The icon of the fourth header button is centred in it.
- The list scrolls by whole rows.
- Windows (option list, questions, help, search) and the scroll bar's thumb: the frame is the theme's own picture (0x532), the thumb is a plain shape.

Boards: X870 AORUS TACHYON ICE, X870 AORUS ELITE WIFI7, Z890 AORUS TACHYON ICE, Z890 AORUS MASTER AI TOP. Smart Fan 6, SPD Info and Q-Flash: [pack-gigabyte-windows.md](pack-gigabyte-windows.md).

## Not drawn

- Easy Mode, favourites, profiles and the language list are drawn (`gigabyte-windows/easy.ts`, `shared/extras.ts`). F9 opens the file's own "System Info" page where there is one, else the app says that it cannot draw it.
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
| Ratio, clock or timing typed in | "Auto" outside the limits | limits from the chip maker's page, else plausible ones (`bindings/src/numbers.ts`), inferred |
