# ASUS interface pack

The pack is an **interpreter**: ASUS setups from the Z97 generation on carry their screens as data in `AMITSE` (widget trees and style records, see [assets-asus.md](assets-asus.md)). The pack draws those trees with the image's own pictures, colours, fonts and texts. P8Z68 and Rampage IV use another scheme and are left out.

Reference pictures: `captures-local\asus\sources.md` (hwj = XI GENE 1005, kg = VII IMPACT 2102). All are JPEG and from other BIOS versions than ours (1602, 3503), so the best possible statement is **"looks the same"**. `finished` is false and `verifiedBoards` is empty.

## Parts (`packages\interface-packs\src\asus`)

| File | Content |
|---|---|
| `interpreter\` | Vendor-neutral: `style` (properties, states), `widget` (tree), `layout` (panel, row, column, flow), `paint`, `glyphs`. Takes its rules as objects; can be moved. |
| `profile.ts` | Everything ASUS: widget classes, style numbers of rows, key map, measured constants |
| `sheets.ts` | Finds the parts of a page by structure, texts by their English form |
| `rows.ts`, `monitor.ts`, `dialogs.ts`, `view.ts` | What the setup code adds at run time |
| `qfan-model.ts`, `qfan.ts` | Q-Fan Control page (F6) and the "Qfan Tuning" question |

There is no branch for a board. The same code also draws VIII to XII, Z690, Z790, Z890 (1920 x 1080), B550; those were not compared with pictures. **B850-I Neo** (new design) is drawn since 25 Dec 2026, not compared with a picture. Rules there: `monitor-line-styles`, `heading-icon-styles` (texts starting with `$SubtitleIcon$`). Known gaps: the On/Off switch names no pictures in its style; the title font C4D1172F is not in the file, the main font stands in; places inside the clock are scaled from the older design; the bar of the focused row is dark red as stored, the board may recolour it.

The tab style is the one whose number lies next to the root style of Advanced Mode (78xx). RAMPAGE VI EXTREME had shown the tab icons of EZ Flash.

## Read from the image

- Positions, sizes, colours, pictures and fonts of header, tabs, list, help area, monitor, bottom bar and windows. Row styles have the same numbers in every generation: 10000 question, 10011 way back, 10020 text, 10022 submenu, 1000A drop-down, 10012 edit field, 10004 switch.
- Key list: `F1` help, `F2` previous values, `F5` optimized defaults, `F10` save, `F12` print screen, `Esc` back. Shown in the help window.
- Colour codes inside texts: `\x1b[1;33;m` and `[;44;m` yellow, `[1;45;m` normal.

## Measured, because the image has it only as code

| Rule | Evidence |
|---|---|
| Whole-pixel pen steps, bytecode hinting | 13 texts of 12 to 18 px end at the right pixel only with this |
| Glyph edges thinner than Skia's: coverage to the power 1.6 (white, yellow) or 2.2 (orange, grey) | least difference in hwj-41 and kg-01 |
| Scaling without smoothing | 18 x 15 monitor icon in an 18 x 18 box |
| Line distance = round(1.164 x size) + 2 | 12, 13, 14 px |
| Rows: content + 10 for questions and submenus, no pads for text, gap 2; an empty heading costs only the gap | hwj-12, -16, -41, -63 |
| Focus bar 3 px lower than the row's top and shorter by as much below | hwj-13, kg-03 |
| Boxes: 3 px smaller than the control on each side; the 1 px line lies centred on the edge, so half of it shows on two pixel rows, and the fill covers the inner one | white 888888, focus 9a041f instead of ff0037 (kg-02) |
| Button width = text + icon room + 9; bar gap 15 | 11 buttons hwj-13, 8 buttons kg-01 |
| Option list 8 px below the box, 22 px per entry with 14 px text (line distance + 4; other sizes follow from that) | hwj-16 |
| The way back is the first line of a sub page, scrolls with it and has the focus when the page opens | hwj-41 to -52 |

## Q-Fan Control (F6) and Qfan Tuning, 26 Dec 2026

Drawn on all 13 ASUS boards of this pack from their own stored page. The fans, their settings, limits and stored curves come from the forms of the Monitor menu. Laid beside pictures: VII IMPACT (lan-12), Z390 HERO (tpu-67, the question) and Z890 HERO (tpu-14, tpu-15). The B850-I NEO page was never compared.

- Changes stay only after "Apply"; "Exit" and Esc put the old values back.
- `inferred`: the curves of Silent and Turbo (code in the image; ours are plausible only), Standard of boards with 3 points (read off lan-12), Full Speed on boards without such a value (stored as Manual with 100 %), the PWM side of the switch when the fan is on Auto, the order of the keyboard focus.
- Measured: curve colour, fan pictures, line distance on 1920 x 1080 pages, the darkened menu around the page.
- "Fan off" is left out for a fan whose forms have no such question (lan-12).
- Qfan Tuning measures nothing: it shows the image's question and closing message with unchanged numbers (`simulated`).
- Not drawn: "Apply To" (seen on no picture), "Save To" (the app says so), the turning of the fan picture, "Redo" (always grey).

## Comparison with the pictures

Our lossless picture was passed through the reference's own JPEG tables first. Share of pixels that differ by more than 48 of 255:

| Region | Main (hwj-12) | Platform Misc (hwj-41) | Boot (hwj-63) |
|---|---|---|---|
| Title, logo | 0.00 % | 0.00 % | 0.00 % |
| Header | 0.9 % | 0.9 % | 0.9 % |
| Tabs | 0.9 % | 0.9 % | 0.8 % |
| List | 1.3 % | 0.4 % | 0.8 % |
| Help area | 0.8 % | 0.7 % | 0.8 % |

Other regions differ in content (values, time, version). A search over shifts of up to 2 px gave 0,0 as the best fit for every text compared.

## Known differences

1. **Version line**: the image holds `Version %x.%02x.%04x`; the numbers are inside the setup module's code. We show `?`.
2. **EZ Tuning Wizard bulb** is larger in hwj; our picture is the one in 1602. Probably another BIOS version. Not proven.
3. **Prediction** (XI GENE): `-` as stored in the image. The board computes these numbers.
4. **Yellow target lines** and the **order of monitor values** are rules from the pictures (`inferred`). The yellow rule looks at the English text, so it does not work in other languages.
5. **Save window**: the window is the image's own; how a change is written in its list is a guess (`inferred`, `change-line-format`).
6. **Password** uses the plain message window, not the image's password window.
7. **Mouse pointer** is not drawn.
8. **Not drawn, the app is told** (`blocked-function`): AURA, EZ Tuning Wizard, ReSize BAR, Q-Dashboard, "Switch all", "Search on FAQ", MemTest86, the help pages of the Z890 boards, and Search on nine boards (B250M-A, M9 and M10 APEX, X399-A, X299-DELUXE, B150M-A, H110M-K, R6E, Z370-A).
9. Voltage boxes left of the edit fields (kg-04) and the CHA/CHB columns of DRAM timings are not drawn.
10. Hover colours come from the data but only few states are visible in the pictures.

## Captures wanted from the owner

Take them with **F12** to a FAT32 USB stick (the board writes BMP files). Copy the files unchanged; no phone photos, no conversion. For each board note: BIOS version (please **XI GENE stock 1602** and **VII IMPACT 3503**, the versions we have), CPU, memory, language English, all settings at **Optimized Defaults**, "Full HD Setup" if it exists. Move the mouse pointer to the bottom left corner first; without a mouse is best.

Both boards:

1. Main: top, and scrolled to the end
2. Extreme Tweaker: top; scrolled so that voltages with their measured values show; the end
3. Extreme Tweaker: focus on Ai Overclock Tuner, option list closed, then open, then open with the second entry marked
4. One edit field (BCLK Frequency or a voltage): focused, then while typing, then changed (not saved)
5. DRAM Timing Control: top and end
6. Advanced: list; CPU Configuration top and after 5 x Down; Onboard Devices Configuration
7. One On/Off switch (Boot, "AMI Native NVMe Driver Support", or any): not focused, focused, and set to the other side
8. A greyed-out row, if there is one
9. Monitor: top, focus on CPU Temperature, and its open list
10. Boot: the page, and Boot Configuration
11. Tool and Exit: the page
12. Windows: F1; F5; F10 after two changes; Esc on a tab page; an invalid number
13. My Favorites, EZ Mode (F7), Q-Fan (F6): one picture each, for later
14. If a mouse is connected: pointer over a drop-down, over a tab, over a header button

XI GENE only: F11 (AI OC Guide), F9 (Search). VII IMPACT only: F9 (Quick Note), F11 (EZ Tuning Wizard).

Most valuable, if time is short: 1, 3, 4, 7, 12.

## More boards, 26 Dec 2026

- The style list of the rows is chosen by the width of the panel too, and a page with a size does not use up a sheet without one. Before this, AM5
  boards (A620M-K, X670E-PRO, X870E-E) drew narrow rows.
- Version and year of the bottom line are read from AMITSE's code in four forms of call, so also on Z97 (2.16.1240) and 64-bit builds up to 2.22.
- X99-A and Rampage V Extreme: the menu order list of the file lacks tabs that its page list has. When two or more with new names are missing, the
  page list is used.
- Empty ratios, voltages and timings show "Auto" (inferred, docs/bindings.md). They were blank on all boards from Z97 on.
- "Prediction" in the hardware monitor shows "-".

## EZ Mode and windows, 26 Dec 2026

Drawn: EZ Mode (`ez.ts`), My Favorite, Quick Note, Last Modified, Boot Menu, Search, date window, language list, EZ Flash and further windows
stored in the file (`stored-window.ts`, `windows.ts`). Open: B850-I shows colour codes in its favourites and lacks the buttons below;
the gauge picture 0x704 and long SATA lists were not checked.
