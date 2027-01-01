# Older Gigabyte boards

60 to 700 series, AM3+, FM2, AM4, X79, X99, X399, TRX50 and some AM5 boards; all files are in [tested-boards.md](tested-boards.md). None is `finished`.

| Family | Read from | Look comes from | Compared with a real board |
|---|---|---|---|
| gigabyte-uc | Z790 AORUS ELITE AX FP | pictures and sheets in the file | no |
| gigabyte-classic | Z490 AORUS ELITE F25a, Z390 AORUS XTREME F10 | pictures in the file | no |
| gigabyte-edge | Z170X-SOC Force F20k | pictures in the file | no |
| gigabyte-flat | H170N-WIFI F4 | text grid, 16 colours and pictures in the file | no |
| gigabyte-z97 | Z97X-SOC Force X04 (modified) | skin file | Classic Mode, picture of a Z97X-SOC: rows of the frequency page agree |
| gigabyte-z77 | Z77X-UP7 F5 | skin file | pictures of a Z77X-UP7: tabs, texts, colours, windows agree by eye |

Sources of the pictures:
- https://pcper.com/2013/01/gigabyte-z77x-up7-motherboard-review/5/
- https://www.eteknix.com/gigabyte-z97x-soc-lga-1150-sub-zero-overclocking-review/4/
- https://pcper.com/2014/06/gigabyte-z97x-soc-force-motherboard-review/5/

Colours of the grid, the information panel, the tabs and the scroll bar, the logo and the light AERO and VISION looks are read from each file.
On VISION the colour of the help text is a guess: it takes the colour of the panel's values. The theme drivers of the B850 boards are found by their structure
(`gigabyte-old/themes.ts`).
On `gigabyte-edge` and `gigabyte-flat` the order, names and pictures of the tabs and the corner buttons come from a table in CoolGUIDxe
(`interface-assets/src/gigabyte/tabs.ts`). A tab belongs to the page with the same title. On AM4 and H170N the second tab, "System", has no page
with its title; it gets the one page left over (`gigabyte-tab-is-the-page-left-over`, inferred).

## Skin file (Z77, Z97)

File EFCB2FDB-0662-4A59-A5D7-03033EA97CAE, read by `interface-assets/src/gigabyte/skin.ts`. Records: "GTSE", u32 role, u32 size, u32 0, four u64 sizes, then the picture.

Roles: 0 background, 1 tabs, 2 buttons (12 colour rows), 3 window, 4 sliders, 5 thumb, 6 mask of 2 and 7, 7 row bar, 8 frame, 9 close, 10 mask of 3, 11 scroll bar, 12 "3D BIOS". Black in a mask is not drawn.

- Page table in AMITSE: 20-byte entries (kind, 1, width, height, y, x, foreground, background).
- Palette: 16 BGR0 colours in the module that holds GUID FBC9449A (CORE_DXE).
- Text grid: 128 x 30 cells of 8 x 25 pixels, 9 pixels from the top.
- Inferred: size of message windows, column of the value in use (42).

## Number settings

The same tables as on X870 ([assets-gigabyte.md](assets-gigabyte.md)), with two differences: pointers count from the image base 0x180000000 (Z77, Z97), and Z170X keeps the tables in `.text`. Each setting has its own steps and names, for example DRAM Voltage on Z77: 1.100 V in steps of 0.005 V, "PWM Phase Control": Auto, eXm Perf, High Perf and so on. Which of several voltage chips is fitted is decided at run time; the first is used.

## Rows that need the processor or an XMP kit

See "Bytes that drivers set" in [bindings.md](bindings.md).

## 3D BIOS

- On the Z77X-UD5H, Z77X-UP7 and G1.Sniper M3 the Setup driver holds a table: each part of the board picture, its tabs and the settings on each tab.
  `interface-assets/src/gigabyte/board3d.ts` (`readBoard3d`) reads it as layout `gigabyte-3d`; `gigabyte-skin/board3d.ts` draws the page.
- Compared with TechPowerUp's pictures of the Z77X-UD5H: places, letters and icons agree, values differ. The bright edge of a part and
  the place of the hint were judged by eye.
- On other boards of the family without such a table the app says that it cannot draw it.
- F9 System Information: the labels come from the Setup driver, their order and the window's look are **a guess**.
  The MAC address is a stand-in of zeros.

## Missing

- On the grey design (H170N-WIFI): the column "value in use now". The size of its message windows and its title picture are inferred.
- Dashboard, Windows Mode, Smart Tweak and Startup Guide. The Z97X-SOC Force starts in one of these, here in Classic Mode.
- Readings beside CPU PLL, IMC, DVID and graphics clock.
- No value is known for "CPU VDD11 S3", "PCH Core", "1.05V CHIPSET", "Module MFG ID" and "DRAM MFG ID".
- Windows on the light AERO look were not checked.

Smart Fan, Q-Flash and SPD Info: [pack-gigabyte-windows.md](pack-gigabyte-windows.md).
