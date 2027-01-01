# MSI Click BIOS X interface pack

Drawn from the image: X870 Tomahawk 1.A94 and Z890 Tomahawk 1.AD0 (`msi-clickx`, 1920x1080), one code path, no branch for a board. **Never compared with a real screen**: `finished` is false, `verifiedBoards` is empty. The older MSI designs have no such tables; see [pack-msi-click5.md](pack-msi-click5.md).

Parts: `packages/interface-assets/src/msi` (reader), `packages/interface-packs/src/msi` (`profile.ts` numbers and rules, `info.ts` hardware fields, `view.ts`, `windows.ts`). Layout and painting use the interpreter of the ASUS pack.

## Format in AMITSE

- Same records as ASUS (page tables, widget trees, style sheets), but a third property numbering, `'m'`. The applier is at 0x103124 (X870).
- Every sheet exists 24 times: 8 product series x 3 sizes (1920, 1280, 1024). The code loads them in that order, which is how the reader picks one set.
- Pictures: `004D5349-GGGG-IIII-55AA-55AA55AA55AA`. IIII is the picture number, the low byte of GGGG the group, the high byte is set at run time to size and series. Containers are files with a `$MsI$` header: count, then number, size, file.
- One outline font: D83EC4A4-9F1C-4DE9-B02C-6B16AF0CE7A7.
- Pages: 0x614000 Advanced, 0x602000 EZ Mode, 0x507000 M-Flash.

## Read from the code

- The left column has an opaque 360x835 picture (group 00, number 85) that **covers** the menus. 0x88A10 and 0x88D74 slide it in and out; 0x8BCAB leaves it open while the pointer is over the menus. It is not a background.
- Rows: 0x674D0, 0x679AE, 0x698D2. Clock text: 0x74009.

## Windows

- The image holds each window as a complete widget tree in a list without a role. Root styles: 6A000 Hardware Monitor, 607000 M-Flash, 609000 Profile, 606000 Core Center, 604000 BIOS Log, 60A000 Favorites. The same numbers on both boards.
- Header buttons: strings 613 to 624 list their names in the order of the widget numbers (M-Flash, Favorites, BIOS Log, MSI Performance Preset, Smart Button, Profile, Hardware Monitor).
- Fans, limits, choices and defaults come from the form "Hardware Monitor" no menu leads to, as on Click BIOS 5.
- M-Flash is a play: stick, file and progress are simulated, nothing is written.
- Core Center: values follow their captions, because Intel and AMD boards have other rows.

## Assumed

| Rule | Why |
|---|---|
| Menu icon by menu name | the styles carry only the icon |
| Column open at start; Left and Tab enter it, Right, Tab and Enter leave it | the screen says "Tab: Next Group"; the start state and the arrow keys were not read |
| Help area empty while the column has the focus | no question has the focus then |
| Heights of option lists, place of the scroll bar, boot icons by device name | not found in the data |
| Property 147 is an opacity from 0 to 255 | its values fit |
| Which row style stands where in the fan settings | by their sizes |
| Axes of the fan graph (temperature across, speed up), full length of the bars in Profile, rows of the memory table | not found in the data |

## Not drawn

The sliding motion itself; the EZ Mode lists (EZ Config, EZ On/Off, Storage, Fan Profile) and its Game Boost, AI Boost and Memory switches, which show the stored text and not the setting; the MSI Performance Preset, Secure Erase+ and Smart Button windows; the languages of "BIOS Log"; sizes 1280x720 and 1024x768. Buttons for these say so.

## How numbers are written

AMITSE decides per question, with tables of offsets in "Setup" (`msi/number-text.ts` in interface-assets, `msi-numbers.ts` and `msi-typing.ts` in bindings). Found in all 37 MSI images from Z87 and A320 on; older ones have none. The rules below were read from the code of the boards. AM4 images of 32 MB hold two setups, each with its own tables.

AMD boards
- A record has the offset, flags and the steps above and below the default. Flags: bits 0-3 decimals, 4-7 digits, bit 8 "Auto" for the default, bits 12 and 13 round up or down to the steps, bit 15 fills missing digits ("36" is a ratio of 36.00), bits 16-22 the unit (V, A, MHz, W, T, ns, mA). Examples: "1.350 V", "16 T".
- Further tables hold the limits, lists of allowed values (tCWL, CPU Ratio) and, on AM5, larger steps for high memory voltages.
- Enter: a number below the lowest or above the highest value becomes that value. With a list, the next higher value of the list is taken.
- + and -: below the lowest value comes the default, above the highest nothing. There is no turn from one end to the other.

Intel boards
- Voltages are in millivolts ("1.350"), or in tenths of them when the maximum is 10000 or more. There is no unit. Clocks and some fan voltages are in hundredths ("100.00"). Whole numbers of a third table show "Auto" for the default.
- Enter: voltages and whole numbers are rounded down to the steps. Too low gives "Auto". Too high keeps the old value, except for the few questions that the code names, such as the CPU ratio on Z87 and Z97. Clocks go to the nearest limit.
- Termination and some timing questions take the values of one list only. The code builds these lists for each generation; they are in `number-text.ts`.

Boards of 2012 and 2013
- FM2: a shorter form of the AMD tables with the same rules.
- Z77 MPower: memory timings show "Auto" for 0 and 2999. Each has its own lowest value; typing that or less gives "Auto", and + goes from "Auto" to the value after it. Six voltages in 1/10000 V and "Adjust CPU Ratio" show "Auto" for their default.
- Z77A-G45, 970 and 990FX: no number reads "Auto"; 0 is written as 0.

All other decimal numbers are written as they are. A typed number outside the form's range leaves the old value without a message.

Not simulated
- Limits that a board changes at run time from processor data are taken from the file.
- Z170 and Z270 boards lock some ratios for processors without an unlocked multiplier.
- For a few ratio questions of Z790 the value 0 reads "Auto" even when it is not the default.
