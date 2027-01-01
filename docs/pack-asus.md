# ASUS interface pack

Packs `asus-z97` and `asus-z890`. The code is an **interpreter**: ASUS setups from the Z97 generation on carry their screens as data in
`AMITSE` (widget trees and style records, see [assets-asus.md](assets-asus.md)). It draws those trees with the image's own pictures, colours,
fonts and texts. There is no branch for a board. Older boards use another scheme: [pack-asus-2011.md](pack-asus-2011.md).

Pictures of real screens were available only as JPEG files of other BIOS versions or boards, so the best possible statement is
**"looks the same"**. `finished` is false and `verifiedBoards` is empty.

| Screenshots compared | Source |
|---|---|
| Maximus XI Gene 1005 (the file is 1602) | [Hardware Journal](https://www.hardware-journal.de/testberichte/mainboards/4185-asus-rog-maximus-xi-gene-test?start=6) |
| Maximus VII Impact 2102 (the file is 3503) | [KitGuru](https://www.kitguru.net/components/motherboard/luke-hill/asus-maximus-vii-impact-z97-mitx-motherboard-review/11) |
| Maximus XI Hero 1105 and Z890 Hero 1703, for Q-Fan and 1920x1080 | TechPowerUp: [Z390](https://techpowerup.com/review/asus-rog-maximus-xi-hero-wifi/5.html), [Z890](https://www.techpowerup.com/review/asus-rog-maximus-z890-hero/6.html) |

The other boards were not compared with pictures.

## Parts (`packages/interface-packs/src/asus`)

| File | Content |
|---|---|
| `interpreter/` | Vendor-neutral: `style` (properties, states), `widget` (tree), `layout` (panel, row, column, flow), `paint`, `glyphs`. Takes its rules as objects. |
| `profile.ts` | Everything ASUS: widget classes, style numbers of rows, key map, measured constants |
| `sheets.ts` | Finds the parts of a page by structure, texts by their English form |
| `rows.ts`, `monitor.ts`, `dialogs.ts`, `view.ts` | What the setup code adds at run time |
| `qfan-model.ts`, `qfan.ts` | Q-Fan Control page (F6) and the "Qfan Tuning" question |
| `ez.ts` | EZ Mode |
| `windows.ts`, `stored-window.ts` | My Favorite, Quick Note, Last Modified, Boot Menu, Search, AI OC Guide, date window, language list, EZ Flash and further windows stored in the file |

## Read from the image

- Positions, sizes, colours, pictures and fonts of header, tabs, list, help area, monitor, bottom bar and windows. Row styles have the same numbers in every generation: 10000 question, 10011 way back, 10020 text, 10022 submenu, 1000A drop-down, 10012 edit field, 10004 switch.
- The tab style is the one whose number lies next to the root style of Advanced Mode (78xx).
- The style list of the rows is chosen by the width of the panel too, and a page with a size does not use up a sheet without one. AM5 boards need this.
- Version and year of the bottom line: from AMITSE's code, in four forms of call, on 64-bit builds up to 2.22. Where they are not found, the line shows `?`.
- X99-A and Rampage V Extreme: the menu order list of the file lacks tabs that its page list has. When two or more with new names are missing, the page list is used.
- Key list: `F1` help, `F2` previous values, `F5` optimized defaults, `F10` save, `F12` print screen, `Esc` back. Shown in the help window.
- Colour codes inside texts, `\x1b[;44;m`: 30 to 45, looked up in a table of 16 colours. The table is the same on all images from Z97 to Z890.

## Measured, because the image has it only as code

| Rule | Evidence |
|---|---|
| Whole-pixel pen steps, bytecode hinting | 13 texts of 12 to 18 px end at the right pixel only with this |
| Glyph edges thinner than Skia's: coverage to the power 1.6 (white, yellow) or 2.2 (orange, grey) | least difference on both main boards |
| Scaling without smoothing | 18 x 15 monitor icon in an 18 x 18 box |
| Line distance = round(1.164 x size) + 2 | 12, 13, 14 px |
| Rows: content + 10 for questions and submenus, no pads for text, gap 2; an empty heading costs only the gap | four pages of Maximus XI Gene |
| Focus bar 3 px lower than the row's top and shorter by as much below | both main boards |
| Boxes: 3 px smaller than the control on each side; the 1 px line lies centred on the edge, so half of it shows on two pixel rows, and the fill covers the inner one | white 888888, focus 9a041f instead of ff0037 (Maximus VII Impact) |
| Button width = text + icon room + 9; bar gap 15 | 11 buttons of Maximus XI Gene, 8 of Maximus VII Impact |
| Option list 8 px below the box, 22 px per entry with 14 px text (line distance + 4; other sizes follow from that) | Maximus XI Gene |
| The way back is the first line of a sub page, scrolls with it and has the focus when the page opens | Maximus XI Gene |

## Q-Fan Control (F6) and Qfan Tuning

Drawn from each board's own stored page. The fans, their settings, limits and stored curves come from the forms of the Monitor menu.
Laid beside pictures of the Maximus VII Impact, Maximus XI Hero (the question) and Z890 Hero. The page of the B850I was not compared.

- Changes stay only after "Apply"; "Exit" and Esc put the old values back.
- The curves of Standard, Silent and Turbo are tables in the Setup driver from the 500 series on (`fan-curves.ts` in interface-assets). Older boards give them to the fan controller as register lists. Those of four boards from Z87 to Z170 hold the same numbers as the tables of the B560M-A and B660M-A, so all boards with 3 points use them (`inferred`).
- `inferred`: Full Speed on boards without such a value (stored as Manual with 100 %), the PWM side of the switch when the fan is on Auto, the order of the keyboard focus.
- Measured: curve colour, fan pictures, line distance on 1920 x 1080 pages, the darkened menu around the page.
- "Fan off" is left out for a fan whose forms have no such question.
- Qfan Tuning measures nothing: it shows the image's question and closing message with unchanged numbers (`simulated`).
- Not drawn: "Apply To" (seen on no picture), "Save To" (the app says so), the turning of the fan picture, "Redo" (always grey).

## Comparison with the pictures

Maximus XI Gene. Our lossless picture was passed through the screenshot's own JPEG tables first. Share of pixels that differ by more than 48 of 255:

| Region | Main | Platform Misc | Boot |
|---|---|---|---|
| Title, logo | 0.00 % | 0.00 % | 0.00 % |
| Header | 0.9 % | 0.9 % | 0.9 % |
| Tabs | 0.9 % | 0.9 % | 0.8 % |
| List | 1.3 % | 0.4 % | 0.8 % |
| Help area | 0.8 % | 0.7 % | 0.8 % |

Other regions differ in content (values, time, version). A search over shifts of up to 2 px gave 0,0 as the best fit for every text compared.

## Known differences

1. **EZ Tuning Wizard bulb** is larger on the screenshots of 1005; ours is the picture in 1602. Probably another BIOS version. Not proven.
2. **"Prediction"** in the hardware monitor shows `-`, as stored in the image. The board computes these numbers. Boards for AMD processors show it only when the setup offers "AI Optimized"; the others show processor, memory and voltages. That is seen on a ROG STRIX B550-F GAMING and assumed for the rest.
3. **Yellow target lines** and the **order of monitor values** are rules from the pictures (`inferred`). The yellow rule looks at the English text, so it does not work in other languages.
4. **Save window**: the window is the image's own; its list shows each change as `name [old]->[new]`, the format string of AMITSE on every board since 2012.
5. **Password** uses the plain message window, not the image's password window.
6. **Mouse pointer** is not drawn.
7. **Not drawn, the app says so**: AURA, EZ Tuning Wizard, ReSize BAR, Q-Dashboard, "Switch all", "Search on FAQ", MemTest86, the help pages of the Z890 boards, and Search on boards that do not store its window.
8. Voltage boxes left of the edit fields and the CHA/CHB columns of DRAM timings are not drawn.
9. Hover colours come from the data but only few states are visible in the pictures.
10. Ratios, voltages and timings follow the board's own table ([bindings.md](bindings.md)). The few fields without an entry show "Auto" when empty, by assumption.
11. **TUF GAMING B850I** has a newer design, with the rules `monitor-line-styles` and `heading-icon-styles` (texts starting with `$SubtitleIcon$`). Known gaps: the On/Off switch names no pictures in its style; the title font C4D1172F is not in the file, the main font stands in; places inside the clock are scaled from the older design; the bar of the focused row is dark red as stored, the board may recolour it; My Favorite shows colour codes and lacks the buttons below.
12. EZ Mode: the gauge picture 0x704 and long SATA lists were not checked.
