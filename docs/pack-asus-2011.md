# ASUS, first graphical setups (Z68, X79)

Pack `asus-ezsetup` in `packages/interface-packs/src/asus-2011`, reader in `packages/interface-assets/src/asus/old.ts`.
Boards checked: P8Z68-V 3603, Rampage IV Extreme 4901, Rampage IV Black Edition 0801. 1024x768 only.

## How these boards draw

- AMITSE draws through the driver AGI (`E79A7050`). Text sits on cells of 8x19 pixels, in the font of file `DAC2B117`.
- There are no widget tables. Positions are numbers inside AMITSE's code, read from the disassembly and kept in the pack.
  So a third design would need new numbers; a board with other pictures is shown as text.
- Read from each image: all pictures, texts, the font, the 16 text colours (AGI), the colour table of the ROG design
  (AMITSE), and the three numbers of the version line.
- Pictures are Windows resources in `3D9D911C` (Advanced Mode) and `0E0DB566` (shared pieces). Their numbers are the same
  on all three boards. The 32-bit bitmaps carry transparency in the fourth byte; magenta is transparent too.

## Two designs

| | ROG (Rampage IV) | Blue (P8Z68-V) |
|---|---|---|
| Recognised by | `0E0DB566` picture 0x200, 1024x768 | `3D9D911C` picture 0x109, 162x72 |
| First list row, rows | 7, 28 | 9, 27 |
| Tabs | icon and text, second page when they do not fit | one picture each |
| Buttons | three pieces, 0x250 to 0x258 | whole pictures, 0x11b to 0x123 |
| Scroll bar | 0x320 to 0x32e | 0x132 to 0x135 and a line |

The English name of a tab chooses its picture, because form numbers differ between boards. Exit is no tab: its rows are the buttons of
the Exit window. A text `:--:` is a dividing line.

## Compared with real screens

Rampage IV Black Edition, against native 1024x768 screenshots (TechPowerUp review, kept in `captures-local`). Share of pixels
that differ by more than 48 of 255: tabs, help, key list and footer 0.00 %. The rest of the difference in the title and
the list comes from other settings, another picture of the changing logo, and the pointer.
The P8Z68-V was only compared by eye with photos of a P8Z68-V PRO monitor (PC Perspective). For Rampage IV Extreme there is
no reference picture of its own.

## Not done, or a guess

- Look of the option, password and message windows (`asus-2011-dialog-look-not-read`): right pieces, guessed sizes.
- An empty setting is shown as "Auto", as on the screenshots; see docs/bindings.md.
- The measured voltages and timings that stand beside some names are missing.
- ROG logo: stays on its first picture. The order of the pictures is known, their speed is not.
- EZ Mode, Quick Note, Last Modified, Shortcut and My Favorites are drawn, see below.

## More boards, 26 Dec 2026

Also opened: P8P67, P8H61-M, H61M-K, P8B75-M, P8Z77-V, P9X79, Maximus V Gene, Maximus VI Hero, Crosshair V Formula-Z, Sabertooth 990FX, M5A97 R2,
F2A85-M, A88X-PRO, AM1M-A, Z87-PRO, B85M-G, H81M-K, Q87M-E.

- The colour table starts two entries later when entry 4 is magenta (P8Z77-V: otherwise a purple line).
- The logo and title are pictures of their own only when picture 0x141 is 167 pixels wide. Maximus V Gene and Crosshair V Formula-Z have both in the
  background.

## EZ Mode and windows, 26 Dec 2026

- `ez.ts` draws EZ Mode from the pictures of the file (`EZ_PICTURES`), `note.ts` the Quick Note window. F7 changes the mode, F8 opens the boot
  menu; F3 and F4 work on boards whose key list names them.
- All 18 boards of this family open it without an error. Compared with TechPowerUp's pictures of the P8Z77-V: only values differ, and
  perhaps one pixel at the boot hint text. Other boards were checked by eye only.

## Lines written by the driver, 26 Dec 2026
"CPU Configuration" (AMD boards) and "ASUS SPD Information" are empty lines in the file. `bindings/src/asus-lines.ts` writes the driver's own sentences into them.
The order of the memory lines is that of the driver's table (Sabertooth 990FX 1604, PE32 offset 12ED8) and of the string numbers. Which line is "Command Rate" and which is "tCWL" is inferred. Only pages whose string numbers have exactly this order are filled;
the pages of boards since 2013 have two numberings of their own, below.

Offsets from the string number of the heading:
- Z97, X99, LGA1151, LGA1200, AM4: 1 frequency, 2-6 tCL tRCD tRP tRAS tRC, 7 Command Rate, 8 voltage, 9-15 tWR tRRD tRFC tWTR tRTP tFAW tCWL,
  16-21 tRRD_S tRRD_L tRFC1 tRFC2 tRFC4 tCCD_L. Texts from the driver, order inferred from the page and the older table.
- LGA1700, LGA1851, AM5: read from the calls in Setup (ROG STRIX B850-I 1804, PRIME B760M-F 1860). DDR5: 2 frequency, 3-7 tCL to tRC, 8 tWR; 17 EXPO
  heading, 18-24 the same for EXPO. DDR4: 2 frequency, 3 voltage, 4-8 tCL to tRC, 16 Command Rate.
- Open: the lines behind 24 (tRRDL, tCCDL and others for EXPO) stay empty, and the second page (VDD, tRFC) that a hidden item selects.
- "DIMM Slot Number" is matched to the virtual slot by name ("DIMM_B1").
