# Interfaces: how boards are told apart

Every manufacturer replaces or repaints AMI's setup, and changes it every few years. The app recognises the interface of a file by the modules in it
and picks the pack that draws it. All tested boards are in [tested-boards.md](tested-boards.md).

## Interfaces and their packs

| Pack | Boards | Tested files | Notes |
|---|---|---|---|
| `asus-ezsetup` | ASUS, 60 to 80 series, X79, AM1, AM3+, FM1, FM2 | 28 | [pack-asus-2011.md](pack-asus-2011.md) |
| `asus-z97` | ASUS, 90 to 700 series, X99, X299, AM4, X399, WRX80 | 33 | [pack-asus.md](pack-asus.md) |
| `asus-z890` | ASUS, Z890 and AM5 | 6 | [pack-asus.md](pack-asus.md) |
| `gigabyte-z77`, `gigabyte-z97` | Gigabyte, 60 to 90 series, X79, AM3+, FM2 | 24 | [pack-gigabyte-old.md](pack-gigabyte-old.md) |
| `gigabyte-edge` | Gigabyte, 100 to 300 series, X99, X399, first AM4 boards | 19 | [pack-gigabyte-old.md](pack-gigabyte-old.md) |
| `gigabyte-flat` | Gigabyte H170N-WIFI, grey design | 1 | [pack-gigabyte-old.md](pack-gigabyte-old.md) |
| `gigabyte-classic`, `gigabyte-uc` | Gigabyte, Z390, 400 to 700 series, B550, some AM5 boards, TRX50 | 21 | [pack-gigabyte-old.md](pack-gigabyte-old.md) |
| `gigabyte-uc2` | Gigabyte X870, Z890 | 5 | [pack-gigabyte.md](pack-gigabyte.md) |
| `msi-gse` | MSI, Click BIOS II and 4, Click BIOS with icon tabs | 24 | [pack-msi-click5.md](pack-msi-click5.md) |
| `msi-click5` | MSI, Click BIOS 5 | 61 | [pack-msi-click5.md](pack-msi-click5.md) |
| `msi-clickx` | MSI, Click BIOS X | 2 | [pack-msi.md](pack-msi.md) |
| `asrock-old` | ASRock before the 90 series, AM3+, FM1, FM2 | 17 | [pack-asrock-old.md](pack-asrock-old.md) |
| `asrock-advanced` | ASRock, 90 series on, X99, AM4, AM5 | 41 | [pack-asrock.md](pack-asrock.md) |
| `evga` | EVGA X299, Z590 | 2 | [pack-evga.md](pack-evga.md) |
| `ecs` | ECS Z77 | 1 | [pack-ecs.md](pack-ecs.md) |
| `ami-text` | AMI's own text setup: servers, industrial and some office boards | 13 | [ami-data-format.md](ami-data-format.md) |
| `amibios8` | AMIBIOS 8, before Aptio | 3 | [amibios8.md](amibios8.md) |

The boards name typical generations; some boards of a generation use the look before or after it.

- MSI's Windows flash tools (.exe) are opened when the plain BIOS file stands behind the program. The program itself is only read.
- Files that hold no AMI setup are rejected, for example Award BIOS files (GA-990XA-UD3) and OVMF.
- Biostar and Supermicro boards have not been tested.

## What the modules show

Module counts and sizes below come from a sample of 35 files. The sets in the last column:

| Set | Recognised by | Pictures |
|---|---|---|
| GB-3 | `ThemeAorusBR2025` 7A2C9F5E, `ThemeGrayscale` 1F55948F, `CoolGUIDxe` 3B87CD35 | PNG inside theme drivers: 160 PNG and 7 JPEG in each theme |
| GB-2 | 4B2E0988, `CoolGUIDxe` (less than half the size of GB-3) | one file with PNG and JPEG |
| GB-1 | 6B389ACF | one JPEG file; GB-1b has several PNG packs more |
| MSI-3 | files `MAG_*.bin` (GUIDs 004D5349-...) | PNG; each page has one file for 1024x768 and one for 1920x1080 |
| MSI-2 | 374CC63D, FCE4728C, `ClickBiosUi` | JPEG and BMP |
| MSI-1 | `ClickBiosUiSimple` 70718A53, no Skia | no picture file of its own; 45 JPEG and 2 BMP in the whole image |
| ASUS-2 | CC5840D2, 5C617E2E, 10131007 | PNG packs |
| ASUS-1 | 4B13CE01, 3D9D911C, `EzSetup` 210DCB72 | mostly BMP |
| ASR-1 | ACB93808 (starts with `_ATT`, holds two fonts), F7625B66, B4C9FA78 | plain JPEG and PNG, one per module |

- ASUS-2b is the newer variant of ASUS-2 on Z890 Apex and B850I: 531315CB replaces CA92EFA4, and there is an extra application 5803F220 with pictures.
- The five ASRock boards of the sample, from 2014 to 2026, have 118 picture modules with the same GUIDs. 24 of those pictures are byte-identical on all five.
- **The interface does not follow the chipset.** The Z890 Tachyon shares 70 % of its Gigabyte-only modules with the Z790 Elite, which has
  another interface, and only 36 % with the X870 Tachyon, which has the same. So only the interface modules count.
- **The BIOS tag does not identify the board at MSI.** X870 Tomahawk and B650 Tomahawk both carry `1AYGF41`, although their interfaces differ.
- **Two complete setups in one image:** ASUS B550-PLUS and MSI B450 Tomahawk MAX hold `Setup` and `AMITSE` twice, in different volumes.
- `EsaFull` (A2DF5376-...) is in no image of the sample, neither as a module nor as a reference.
- Skia is linked into `AMITSE` at MSI only (8 MB instead of 0.6 to 3 MB), in MSI-2 and MSI-3.
- `AMITSE` has no version section. Its size, the core version and the numbers in its code are the usable marks.
- `AEB1671D` is a general AMI slot for an embedded application (`UserApplicationBin` at ASRock, `nativeskel` at Gigabyte). It is no proof of an interface.

## Sample of 35 files

Tag, core and project version and build date come from AMI's `$FID` structure. "Setups" counts `Setup` modules. Form packages were counted
by a simple search, not by the forms parser.

| Image | Tag | Core | Project | Built | Volumes / modules | AMITSE KB | Setups | Form packages | PNG / JPEG / BMP | Fonts | Skia | EsaFull | Set |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gb-x870-tachyon-f10 | 8ARPL322 | 5.41 | 10.00 | 2026-12-07 | 11 / 680 | 670 | 1 | 24 | 481 / 24 / 6 | 2 | - | - | GB-3 |
| gb-z890-tachyon-f2 | 8AARL112 | 5.32 | 02.40 | 2026-06-11 | 20 / 623 | 691 | 1 | 14 | 334 / 19 / 5 | 2 | - | - | GB-3 |
| gb-z77x-up7-f5 | 8A21AG01 | 4.06 | F5. | 2012-11-22 | 4 / 224 | 520 | 1 | 9 | 0 / 317 / 4 | 0 | - | - | GB-1a |
| gb-soc-force-x04 (modified) | 8A06AG0G | 4.06 | X04. | 2014-04-28 | 4 / 256 | 857 | 1 | 10 | 714 / 790 / 3 | 0 | - | - | GB-1b |
| asrock-z97-ocf-112d | A1092112 | 4.06 | 01.12 | 2014-10-02 | 6 / 567 | 1688 | 1 | 10 | 168 / 117 / 0 | 2 | - | - | ASR-1 |
| asus-z890-apex-3402 | A5565 | 5.32 | 34.02 | 2026-09-18 | 12 / 754 | 2567 | 1 | 9 | 529 / 3 / 3 | 4 | - | - | ASUS-2b |
| asus-z790-apex-encore-2301 | A5470 | 5.27 | 23.01 | 2026-09-18 | 14 / 705 | 1949 | 1 | 7 | 387 / 3 / 4 | 4 | - | - | ASUS-2a |
| asus-z690-apex-4601 | A5263 | 5.27 | 46.01 | 2026-05-22 | 14 / 715 | 1906 | 1 | 8 | 384 / 2 / 4 | 4 | - | - | ASUS-2a |
| asus-m12-apex-3401 | A5062 | 5.17 | 34.01 | 2026-05-27 | 12 / 663 | 1925 | 1 | 8 | 382 / 1 / 16 | 4 | - | - | ASUS-2a |
| asus-m11-gene-1602 | A4822 | 5.13 | 00.33 | 2020-06-04 | 12 / 599 | 2040 | 1 | 11 | 380 / 1 / 15 | 4 | - | - | ASUS-2a |
| asus-m11-apex-1602 | A4902 | 5.13 | 00.33 | 2020-06-04 | 12 / 601 | 2054 | 1 | 11 | 380 / 1 / 15 | 4 | - | - | ASUS-2a |
| asus-m10-apex-2701 | A4372 | 5.12 | 00.37 | 2021-07-13 | 8 / 610 | 2243 | 1 | 5 | 373 / 1 / 15 | 4 | - | - | ASUS-2a |
| asus-m9-apex-1301 | A4024 | 5.12 | 00.30 | 2018-03-14 | 8 / 603 | 2263 | 1 | 5 | 372 / 1 / 15 | 4 | - | - | ASUS-2a |
| asus-m8-impact-3801 | A3329 | 5.12 | 00.15 | 2018-03-14 | 8 / 559 | 2176 | 1 | 6 | 371 / 2 / 15 | 4 | - | - | ASUS-2a |
| asus-m7-impact-3503 | A2801 | 4.06 | 00.11 | 2018-04-18 | 6 / 388 | 1838 | 1 | 12 | 236 / 2 / 2 | 4 | - | - | ASUS-2a |
| asus-m7-impact-2702 | A2801 | 4.06 | 00.11 | 2015-04-27 | 6 / 388 | 1838 | 1 | 12 | 236 / 2 / 2 | 4 | - | - | ASUS-2a |
| asus-r6e-4401 | A4218 | 5.13 | 00.05 | 2026-05-26 | 9 / 748 | 2663 | 1 | 17 | 378 / 1 / 15 | 4 | - | - | ASUS-2a |
| asus-r4e-4901 | A1933 | 4.06 | 00.16 | 2014-05-14 | 7 / 235 | 483 | 1 | 11 | 74 / 4 / 170 | 0 | - | - | ASUS-1 |
| asus-p8z68v-3603 | A1889 | 4.06 | 00.15 | 2012-11-09 | 6 / 241 | 436 | 1 | 8 | 0 / 6 / 178 | 0 | - | - | ASUS-1 |
| gb-x870-elite-f13g | 8ARPL303 | 5.41 | 13.07 | 2026-10-19 | 11 / 678 | 654 | 1 | 24 | 481 / 24 / 6 | 2 | - | - | GB-3 |
| gb-z790-elite-fp | 8ARPT050 | 5.27 | 94.40 | 2026-09-29 | 13 / 529 | 588 | 1 | 11 | 212 / 51 / 5 | 0 | - | - | GB-2 |
| gb-z490-elite-f25a | 8ACML007 | 5.17 | 25.01 | 2025-06-11 | 12 / 501 | 586 | 1 | 14 | 246 / 59 / 6 | 0 | - | - | GB-2 |
| msi-x870-tomahawk-a94 | 1AYGF41 | 5.41 | 04.01 | 2026-11-27 | 14 / 899 | 8051 | 1 | 27 | 510 / 10 / 2 | 1 | yes | - | MSI-3 |
| msi-z890-tomahawk-ad | 9AACA21 | 5.32 | 02.01 | 2026-06-30 | 10 / 555 | 8349 | 1 | 11 | 510 / 12 / 3 | 1 | yes | - | MSI-3 |
| msi-z790-a-aj | 1AXFE01 | 5.32 | 00.01 | 2026-08-21 | 11 / 567 | 8429 | 1 | 9 | 0 / 527 / 77 | 1 | yes | - | MSI-2 |
| msi-b650-tomahawk-r3 | 1AYGF41 | 5.41 | 04.01 | 2026-09-07 | 14 / 927 | 8432 | 1 | 27 | 0 / 516 / 91 | 1 | yes | - | MSI-2 |
| msi-z490-edge-f1 | 1AWDV01 | 5.17 | 00.01 | 2026-04-14 | 10 / 547 | 8617 | 1 | 8 | 0 / 502 / 67 | 1 | yes | - | MSI-2 |
| msi-b450-tomahawk-max-m5 | 1AVWV01 | 5.17 | 00.01 | 2026-08-17 | 18 / 1176 | 8637 + 8645 | 2 | 35 | 0 / 1020 / 131 | 2 | yes | - | MSI-2 |
| msi-b450-tomahawk-jb | 1ATXH01 | 5.17 | 00.01 | 2026-08-17 | 9 / 685 | 3887 | 1 | 21 | 0 / 45 / 2 | 0 | - | - | MSI-1 |
| asrock-x870e-taichi-470 | A3256414 | 5.41 | 04.14 | 2026-11-12 | 12 / 1106 | 923 | 1 | 20 | 305 / 88 / 0 | 2 | - | - | ASR-1 |
| asrock-z890-taichi-340 | A3271340 | 5.32 | 03.40 | 2026-09-17 | 16 / 1045 | 1189 | 1 | 14 | 468 / 93 / 1 | 2 | - | - | ASR-1 |
| asrock-z790-prors-1903 | A28851903 | 5.27 | 19.03 | 2026-06-17 | 18 / 1008 | 978 | 1 | 12 | 477 / 94 / 1 | 2 | - | - | ASR-1 |
| asrock-b650m-prors-460 | A3005412 | 5.41 | 04.12 | 2026-09-17 | 12 / 1102 | 921 | 1 | 20 | 303 / 88 / 0 | 2 | - | - | ASR-1 |
| asus-b850i-neo-1804 | A5766 | 5.26 | 18.04 | 2026-09-15 | 12 / 1038 | 3170 | 1 | 25 | 867 / 1 / 4 | 5 | - | - | ASUS-2b |
| asus-b550-plus-3645 | A5082 | 5.17 | 36.45 | 2026-09-10 | 20 / 1410 | 2013 + 2017 | 2 | 25 | 714 / 0 / 6 | 8 | - | - | ASUS-2a |

"Opens and is drawn" says nothing about equality with the real screen. What was compared is named in the notes of each pack.
