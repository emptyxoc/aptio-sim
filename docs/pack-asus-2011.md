# ASUS, first graphical setups

Pack `asus-ezsetup` in `packages/interface-packs/src/asus-2011`, reader in `packages/interface-assets/src/asus/old.ts`. 1024x768 only.
60 to 80 series, X79, AM1, AM3+, FM1 and FM2; the 28 files are in [tested-boards.md](tested-boards.md). Numbers and offsets below are from
P8Z68-V 3603, Rampage IV Extreme 4901 and Rampage IV Black Edition 0801 unless a board is named.

## How these boards draw

- AMITSE draws through the driver AGI (`E79A7050`). Text sits on cells of 8x19 pixels, in the font of file `DAC2B117`.
- There are no widget tables. Positions are numbers inside AMITSE's code, read from the disassembly and kept in the pack.
  So a third design would need new numbers; a board with other pictures is shown as text.
- Read from each image: all pictures, texts, the font, the 16 text colours (AGI), the colour table of the ROG design
  (AMITSE), and the three numbers of the version line.
- The colour table starts two entries later when entry 4 is magenta (P8Z77-V).
- Pictures are Windows resources in `3D9D911C` (Advanced Mode) and `0E0DB566` (shared pieces), with the same numbers
  on all boards. The 32-bit bitmaps carry transparency in the fourth byte; magenta is transparent too.

## Two designs

| | ROG (Rampage IV) | Blue (P8Z68-V) |
|---|---|---|
| Recognised by | `0E0DB566` picture 0x200, 1024x768 | `3D9D911C` picture 0x109, 162x72 |
| First list row, rows | 7, 28 | 9, 27 |
| Tabs | icon and text, second page when they do not fit | one picture each |
| Buttons | three pieces, 0x250 to 0x258 | whole pictures, 0x11b to 0x123 |
| Scroll bar | 0x320 to 0x32e | 0x132 to 0x135 and a line |

- The English name of a tab chooses its picture, because form numbers differ between boards. Exit is no tab: its rows are the buttons of
  the Exit window. A text `:--:` is a dividing line.
- The logo and title are pictures of their own only when picture 0x141 is 167 pixels wide. Maximus V Gene and Crosshair V Formula-Z have both
  in the background.

## EZ Mode and windows

- `ez.ts` draws EZ Mode from the pictures of the file (`EZ_PICTURES`), `note.ts` the Quick Note window. Last Modified, Shortcut and
  My Favorites are drawn too.
- F7 changes the mode, F8 opens the boot menu; F3 and F4 work on boards whose key list names them.

## Lines written by the driver

"CPU Configuration" (AMD boards) and "ASUS SPD Information" are empty lines in the file. `bindings/src/asus-lines.ts` writes the driver's own
sentences into them. Which memory line is which follows from the string numbers:

- Up to the 80 series the order is that of the driver's table (Sabertooth 990FX 1604, PE32 offset 12ED8). Which line is "Command Rate" and
  which is "tCWL" is inferred. Only pages whose string numbers have exactly this order are filled.
- Later boards ([pack-asus.md](pack-asus.md)) have two numberings of their own, counted from the string number of the heading:
  - Z97, X99, LGA1151, LGA1200, AM4: 1 frequency, 2-6 tCL tRCD tRP tRAS tRC, 7 Command Rate, 8 voltage, 9-15 tWR tRRD tRFC tWTR tRTP tFAW tCWL,
    16-21 tRRD_S tRRD_L tRFC1 tRFC2 tRFC4 tCCD_L. Texts from the driver, order inferred from the page and the older table.
  - LGA1700, LGA1851, AM5: read from the calls in Setup (TUF GAMING B850I 1804, ROG STRIX B760-F 1860). DDR5: 2 frequency, 3-7 tCL to tRC, 8 tWR;
    17 EXPO heading, 18-24 the same for EXPO. DDR4: 2 frequency, 3 voltage, 4-8 tCL to tRC, 16 Command Rate.
- "DIMM Slot Number" is matched to the virtual slot by name ("DIMM_B1").

## Compared with real screens

- Rampage IV Black Edition, against 1024x768 screenshots of a TechPowerUp review. Share of pixels that differ by more than 48 of 255: tabs, help,
  key list and footer 0.00 %. The rest of the difference in the title and the list comes from other settings, another picture of the changing
  logo, and the pointer.
- P8Z77-V, EZ Mode and windows, against pictures by TechPowerUp: only values differ, and perhaps one pixel at the boot hint text.
- P8Z68-V: only by eye, with photos of the monitor of a P8Z68-V PRO in a
  [review by PC Perspective](https://pcper.com/2011/05/intel-z68-chipset-review-dgpu-and-igpu-living-together-ssd-caching-and-overclocking/3/).
- All other boards were checked by eye without a picture of the real screen.

## Not done, or a guess

- Look of the option, password and message windows (`asus-2011-dialog-look-not-read`): right pieces, guessed sizes.
- "TDC Limit" and "TDP Limit" show "Auto" when empty, by assumption. The other text fields follow the board's own table; see [bindings.md](bindings.md).
- The measured voltages and timings that stand beside some names are missing.
- ROG logo: stays on its first picture. The order of the pictures is known, their speed is not.
- SPD page: the lines behind number 24 (tRRDL, tCCDL and others for EXPO) stay empty, and so does the second page (VDD, tRFC) that a hidden
  item selects.
