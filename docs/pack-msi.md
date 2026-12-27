# MSI Click BIOS X interface pack

Drawn from the image: X870 Tomahawk 1.A94 and Z890 Tomahawk 1.AD0 (`msi-clickx`, 1920x1080), one code path, no branch for a board. **Never compared with a real screen**: `finished` is false, `verifiedBoards` is empty. The older MSI designs have no such tables; see pack-msi-click5.md.

Parts: `packages\interface-assets\src\msi` (reader), `packages\interface-packs\src\msi` (`profile.ts` numbers and rules, `info.ts` hardware fields, `view.ts`). Layout and painting use the interpreter of the ASUS pack.

## Format in AMITSE

- Same records as ASUS (page tables, widget trees, style sheets), but a third property numbering, `'m'`. The applier is at 0x103124 (X870).
- Every sheet exists 24 times: 8 product series x 3 sizes (1920, 1280, 1024). The code loads them in that order, which is how the reader picks one set.
- Pictures: `004D5349-GGGG-IIII-55AA-55AA55AA55AA`. IIII is the picture number, the low byte of GGGG the group, the high byte is set at run time to size and series. Containers are files with a `$MsI$` header: count, then number, size, file.
- One outline font: D83EC4A4-9F1C-4DE9-B02C-6B16AF0CE7A7.
- Pages: 0x614000 Advanced, 0x602000 EZ Mode, 0x507000 M-Flash.

## Read from the code

- The left column has an opaque 360x835 picture (group 00, number 85) that **covers** the menus. 0x88A10 and 0x88D74 slide it in and out; 0x8BCAB leaves it open while the pointer is over the menus. It is not a background.
- Rows: 0x674D0, 0x679AE, 0x698D2. Clock text: 0x74009.

## Assumed

| Rule | Why |
|---|---|
| Menu icon by menu name | the styles carry only the icon |
| Column open at start; Left and Tab enter it, Right, Tab and Enter leave it | the screen says "Tab: Next Group"; the start state and the arrow keys were not read |
| Help area empty while the column has the focus | no question has the focus then |
| Heights of option lists, place of the scroll bar, boot icons by device name | not found in the data |
| Property 147 is an opacity from 0 to 255 | its values fit |

## Not drawn yet

The sliding motion itself; the EZ Mode lists (EZ Config, EZ On/Off, Storage, Fan Profile) and its Game Boost, AI Boost and Memory switches, which show the stored text and not the setting; MSI Performance Preset, Search, Secure Erase+ and Smart Button windows; the languages of "BIOS Log"; sizes 1280x720 and 1024x768. Buttons for these say so.

## Windows, 26 Dec 2026
Code: `src/msi/windows.ts`. Test: `test/msi/windows.test.ts`. Checked on X870 and Z890 Tomahawk, never against a real screen.
- The image holds each window as a complete widget tree in a list without a role. Root styles: 6A000 Hardware Monitor, 607000 M-Flash, 609000 Profile, 606000 Core Center, 604000 BIOS Log, 60A000 Favorites. The same numbers on both boards.
- Header buttons: strings 613 to 624 list their names in the order of the widget numbers (M-Flash, Favorites, BIOS Log, MSI Performance Preset, Smart Button, Profile, Hardware Monitor).
- Fans, limits, choices and defaults come from the form "Hardware Monitor" no menu leads to, as on Click BIOS 5.
- Inferred: which row style stands where in the fan settings (by their sizes), the axes of the graph (temperature across, speed up), the full length of the bars in Profile, the rows of the memory table.
- M-Flash is a play: stick, file and progress are simulated, nothing is written.
- Core Center: values follow their captions, because Intel and AMD boards have other rows.
