# ASRock, Advanced Mode (90 series on)

Pack `asrock-advanced` in `packages/interface-packs/src/asrock`, reader in `packages/interface-assets/src/asrock`.
Sizes 1920x1080 and 1024x768. The format was read from Z97 OC Formula, Z270 Extreme4, Z790 Pro RS, Z890 Taichi, B650M Pro RS and X870E Taichi;
all files are in [tested-boards.md](tested-boards.md). Boards before the 90 series: [pack-asrock-old.md](pack-asrock-old.md).

## What the image holds

- AMITSE has one style table for each screen size. It names pictures by GUID and gives positions and sizes. It is found by its
  structure. Three arrangements exist: `record` (Z270, Z790, B650M, X870E), `record-890` (two bytes more from 0x38, four from
  0xde) and `blocks` (Z97).
- B650M's table is one picture shorter: no word after the logo, and the row icons start 0x10 earlier.
- Focus colours are constants in the function that draws a submenu row: 14778A / 00FCFF (Z270, Z790, B650M), 434343 / FFFAFA
  (X870E, Z890), 625109 / FFD000 (Z97).
- Fonts: two TrueType files in `ACB93808`, 26 and 22 pixels at 1920, 16 and 14 at 1024.

## Codes in the texts

| Code | Meaning |
|---|---|
| `ESC {pN#` | go on at column N: N x font size / unit of the style table |
| `ESC [1;3N;m` | text colour |
| `{fN#`, `{wN#` | decimals, length limit |
| `{a1#` | the default is shown as "Auto"; typing a letter gives the default |
| `{s1#`, `{z1#` | not known |

A help text may start with `ASRGUID:<GUID>#`, the icon of its row. A reading in white gets a dark box up to the end of the bar.

## Row colours

The code that draws a row tests bit 1000h (greyed out), then `[rsp+98h]` (row chosen), and loads the colour for each case. Some files load both
colours first and then choose; there the bar is the one in the register that also takes "no bar". X570S PG Riptide: text F5F5F5, bar 4C4C4C,
greyed out 646464. B650: text FFFFFF, bar 14778A.

The menu bar's code holds three colours for the tabs: under the pointer, chosen, and the others. 00EAFF on most boards, FF0000 and FFB6B6 on
B450 Gaming K4 and X570S PG Riptide, FFD000 on Z170 OC Formula, 303030 on the light X870 Pro RS and Z890 AQUA.

## Version and date

A block in the `$FID` file, or in another small section, holds letter, major, minor and closing letter ("P2.10", "P4.20G", "L1.51", "4.70") and
the date. It agrees with the name of every ASRock file tested. SMBIOS often holds the core version instead.

## Not done, or a guess

- Measured on screens in ASRock's manuals, not read from the file: places of Easy Mode, My Favorite and Search from core 5.17 on, title and icon
  offsets, row spacing.
- Guessed look: scroll bar (`asrock-scroll-bar-look-not-read`) and windows (`asrock-dialog-look-not-read`).
- The QR code is only outlined (`asrock-qr-code-not-built`).
- Easy Mode (F6, `easy.ts`), My Favorite, the language list and the date window are drawn. A board whose file has no Easy Mode pictures says so.
- The list of row icons has moved by a few entries on some boards. It is found by its first icon (3D9028BD), up to 6 entries before
  or 3 after the usual place.
- "Target CPU Speed", "Target CPU Cache Speed" and "Target Memory Speed" stand in the file as 1600MHz and 1333MHz; the driver replaces them,
  and so does the app. Port links under "Storage Configuration" are numbered in the order of the page.
- Profile rows ("Load XMP Setting", "Load EXPO Setting") are shown when the simulated modules hold such a profile (`profileRows`, [bindings.md](bindings.md)).
- Z97 has a ninth menu, "Chipset", without a picture in the table; it is left out of the tabs.

## My Favorite and Easy Mode buttons

The pictures are named by GUID in `BUTTONS` (`profile.ts`), one set for each screen width.

| Design | Boards | Place |
|---|---|---|
| hanging | X99, H110M, Z170, Z97 OC Formula | below the tab bar, at its right end |
| row | Z270, B360, X299 (core up to 5.13) | in a row below the tab bar |
| measured | later boards | as in the manuals |

## Compared with real screens

Only by eye, never pixel by pixel. The buttons above were compared with review pictures of X99 Extreme4, Z170 OC Formula, X299 Taichi and
Z270 Killer SLI (ocinside.de). On the 400 to 800 series their places are not proven; pictures of an X670E Taichi Carrara (TechPowerUp) show
neither button.
