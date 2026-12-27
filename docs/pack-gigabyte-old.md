# Older Gigabyte boards

Drawn since 25 Dec 2026. None is `finished`.

| Family | Image | Look comes from | Compared with a real board |
|---|---|---|---|
| gigabyte-uc | Z790 AORUS ELITE AX FP | pictures and sheets in the file | no |
| gigabyte-classic | Z490 AORUS ELITE F25a, Z390 AORUS XTREME F10 | pictures in the file | no |
| gigabyte-edge | Z170X-SOC Force F20k | pictures in the file | no |
| gigabyte-z97 | Z97X-SOC Force X04 (modified) | skin file | Classic Mode, picture of a Z97X-SOC: rows of the frequency page agree |
| gigabyte-z77 | Z77X-UP7 F5 | skin file | F12 pictures of a Z77X-UP7: tabs, texts, colours, windows agree by eye |

Pictures used, looked at only and not stored in `packages/`:
- https://pcper.com/2013/01/gigabyte-z77x-up7-motherboard-review/5/
- https://www.eteknix.com/gigabyte-z97x-soc-lga-1150-sub-zero-overclocking-review/4/
- https://pcper.com/2014/06/gigabyte-z97x-soc-force-motherboard-review/5/

## Skin file (Z77, Z97)

File EFCB2FDB-0662-4A59-A5D7-03033EA97CAE, read by `interface-assets/src/gigabyte/skin.ts`. Records: "GTSE", u32 role, u32 size, u32 0, four u64 sizes, then the picture.

Roles: 0 background, 1 tabs, 2 buttons (12 colour rows), 3 window, 4 sliders, 5 thumb, 6 mask of 2 and 7, 7 row bar, 8 frame, 9 close, 10 mask of 3, 11 scroll bar, 12 "3D BIOS". Black in a mask is not drawn.

- Page table in AMITSE: 20-byte entries (kind, 1, width, height, y, x, foreground, background).
- Palette: 16 BGR0 colours in the module that holds GUID FBC9449A (CORE_DXE).
- Text grid: 128 x 30 cells of 8 x 25 pixels, 9 pixels from the top.
- Inferred: size of message windows, column of the value in use (42).

## Number settings

The same tables as on X870 (docs/assets-gigabyte.md), with two differences: pointers count from the image base 0x180000000 (Z77, Z97), and Z170X keeps the tables in `.text`. Each setting has its own steps and names, for example DRAM Voltage on Z77: 1.100 V in steps of 0.005 V, "PWM Phase Control": Auto, eXm Perf, High Perf and so on. Which of several voltage chips is fitted is decided at run time; the first is used.

## Rows that need the processor or an XMP kit

See "Bytes that drivers set" in docs/bindings.md.

## Missing

3D BIOS on boards without its table (below), Dashboard, Windows Mode, Smart Tweak and Startup Guide (the SOC Force starts in one of these, here in Classic Mode). Smart Fan, Q-Flash and SPD Info are drawn: [pack-gigabyte-windows.md](pack-gigabyte-windows.md). Readings beside CPU PLL, IMC, DVID and graphics clock. Z170X "PCH Core" shows "-", Z790 "Module MFG ID" and "DRAM MFG ID" stay empty in the side panel.

## More boards, 26 Dec 2026

- Colours of the grid, the logo and the light AERO look are read from each file; the theme drivers of the B850 boards are found by their structure
  (`gigabyte-old/themes.ts`). 80, 90 and 100 to 300 series, AM3+, FM2+, AM4, X79, X99 and X399 open.
- X99, X399 and AM4 call the second tab "Main" or "System" as the file does; manuals differ in places.
- Without a value: "CPU VDD11 S3", "PCH Core", "1.05V CHIPSET", "Module MFG ID". Windows on the light AERO look were not checked.

## 3D BIOS, 26 Dec 2026

- On the Z77X-UD5H, Z77X-UP7 and G1.Sniper M3 the Setup driver holds a table: each part of the board picture, its tabs and the settings on each tab.
  `interface-assets/src/gigabyte/board3d.ts` (`readBoard3d`) reads it as layout `gigabyte-3d`; `gigabyte-skin/board3d.ts` draws the page.
- Compared with TechPowerUp's pictures of the Z77X-UD5H: places, letters and icons agree, values differ. The bright edge of a part and
  the place of the hint were judged by eye.
- Other boards of the family (Z87X, X79, H61M, Z68X, Z97, H81M ...) keep the note when no table is found.
- F9 System Information: the labels come from the Setup driver, their order and the window's look are **a guess**, there is no picture of it.
  The MAC address is a stand-in of zeros.
