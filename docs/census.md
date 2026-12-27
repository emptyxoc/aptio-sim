# Interface census

26 Dec 2026, last: AMIBIOS 8 is read too (docs/amibios8.md). Rampage III Extreme 1502 and M5A78L-M LX3 1401 open; notes below that call them rejected are older.

26 Dec 2026: 224 files on this machine, 220 open and draw, the other 4 are not Aptio. EVGA and ECS have packs of their own since then.

Status: 24 December 2026. Phase 0, step 5 of the plan. 36 images on this machine: 35 are AMI Aptio, 1 is AMIBIOS 8 (rejected correctly).
Made with `packages/test-corpus/tools/scan-all.ts` and `census.ts` (real container detection and WebAssembly unpacker). Rerun both after adding an image.

## Answer in short

- **The corpus holds 9 different interfaces, not 5 or 20.** Gigabyte 3, MSI 3, ASUS 2, ASRock 1. A stock AMI text setup would be the 10th, but the corpus has none yet.
- **The target board shares its interface modules with two other boards.** X870 AORUS ELITE WIFI7 has the same three theme modules, byte for byte. Z890 TACHYON ICE has the same set in other builds.
- **No image contains `EsaFull`** (A2DF5376-...), neither as a module nor as a reference to its GUID. The idea in plan 4.3 that one ESA renderer serves several vendors has no support in this corpus.
- **Skia exists only at MSI**, linked into `AMITSE` (8 MB instead of 0.6 to 3 MB). It is in 6 of the 7 MSI images.

## Facts

### Interfaces found

"Needs" lists modules that no other vendor in the corpus has. The rules are in `census.ts` (`INTERFACE_SETS`).

| Set | Recognised by | Images here | Pictures |
|---|---|---|---|
| GB-3 | `ThemeAorusBR2025` 7A2C9F5E, `ThemeGrayscale` 1F55948F, `CoolGUIDxe` 3B87CD35 | X870 Tachyon, X870 Elite, Z890 Tachyon | PNG inside theme drivers: 160 PNG and 7 JPEG in each theme |
| GB-2 | 4B2E0988, `CoolGUIDxe` (less than half the size of GB-3) | Z790 Elite AX, Z490 Elite | one file with PNG and JPEG |
| GB-1 | 6B389ACF | Z77X-UP7; SOC Force (modified) | one JPEG file, identical on both. SOC Force has several PNG packs more (`GB-1b`) |
| MSI-3 | files `MAG_*.bin` (GUIDs 004D5349-...) | X870 Tomahawk, Z890 Tomahawk | PNG; each page has one file for 1024x768 and one for 1920x1080 |
| MSI-2 | 374CC63D, FCE4728C, `ClickBiosUi` | Z790-A, B650 Tomahawk, Z490 Edge, B450 Tomahawk MAX | JPEG and BMP |
| MSI-1 | `ClickBiosUiSimple` 70718A53, no Skia | B450 Tomahawk | no picture file found; 45 JPEG and 2 BMP signatures in the whole image |
| ASUS-2 | CC5840D2, 5C617E2E, 10131007 | 14 images from Z97 to Z890, B550 and B850 | PNG packs |
| ASUS-1 | 4B13CE01, 3D9D911C, `EzSetup` 210DCB72 | P8Z68-V, Rampage IV Extreme | mostly BMP |
| ASR-1 | ACB93808 (starts with `_ATT`, holds two fonts), F7625B66, B4C9FA78 | Z97 OCF, Z790, Z890, X870E, B650M | plain JPEG and PNG, one per module |

- ASUS-2 has a newer variant `ASUS-2b` on Z890 Apex and B850I: 531315CB replaces CA92EFA4, and there is an extra application 5803F220 with pictures.
- Three images known only as older fixtures fit too: ASRock Z170 OCF is ASR-1, SOC Force X08 is GB-1b, ASUS Z170-P D3 is ASUS-2a.
- All five ASRock boards, from 2014 to 2026, have 118 picture modules with the same GUIDs. 24 of those pictures are byte-identical on all five.

### Per image

Tag, core and project version and build date come from AMI's `$FID` structure. "Setups" counts `Setup` modules. Form packages were counted by a simple search, not by the forms parser.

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
| asus-r3e-1502-legacy | rejected: AMIBIOS 8.00 |||||||||||||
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

### Things that matter for other packages

- **Whole-image similarity follows the chipset, not the interface.** The Z890 Tachyon shares 70 % of its Gigabyte-only modules with the Z790 Elite (another interface) and only 36 % with the target board (same interface). Families must be recognised by the interface modules.
- **The BIOS tag does not identify the board at MSI.** X870 Tomahawk and B650 Tomahawk both carry `1AYGF41`, although their interfaces differ.
- **Two complete setups in one image:** ASUS B550-PLUS and MSI B450 Tomahawk MAX hold `Setup` and `AMITSE` twice, in different volumes.
- **AMITSE version: not found.** `AMITSE` has no version section and no version text in any image. Size and core version are the only usable marks.
- `AEB1671D` is a general AMI slot for an embedded application (`UserApplicationBin` at ASRock, `nativeskel` at Gigabyte). It is not proof of an interface.
- Resolutions written as text: 1024x768 and 1920x1080 in MSI-3 file names, 1024x720 on ASUS-2b. Nothing in the others.

### Cross-check

The owner's older Python unpacker works independently. For 32 images both lists of file GUIDs were compared:
24 are identical. On the other 8, all AMD, the WebAssembly unpacker finds 153 to 179 GUIDs more and misses none.
On the two of these that were checked, the extra files are one PEI volume in a zlib section that the Python tool cannot open.
**`loadFixture()` therefore lacks these PEI modules on AM5 and B550 boards.** Forms and graphics are not affected.

## Guesses

- X870 and Z890 (GB-3) look the same apart from artwork and board-specific pages. Likely, because the modules match. Only captures can prove it.
- MSI-2 and MSI-3 share a drawing engine (both have Skia inside a similar `AMITSE`) but not the layout or the picture format. One renderer core with two packs is plausible.
- ASUS-2 may need only one renderer for boards from 2014 on. The agent `assets-asus` reports one data-driven layout scheme for all of them; the census only shows that the packs have the same GUIDs.
- ASRock may have changed its layout between Z97 and Z790 while keeping the module GUIDs: `AMITSE` shrank from 1.7 MB to about 1 MB. So ASR-1 can turn out to be two interfaces.
- GB-1 may be two interfaces, because the SOC Force has several extra picture packs. That image is modified, though.

## What this means for the effort

1. **Release 1 (GB-3)** covers three boards here at once. The X870 Elite is the cheapest second board to verify.
2. **ASUS-2 gives the most coverage per interface:** 14 of 35 images. If its layout really is data, it is a better second family than MSI. The plan has MSI Click BIOS X second; I suggest changing that order.
3. MSI needs two packs, MSI-3 first. How MSI-1 draws its screen is not known yet.
4. ASRock is one or two packs with the easiest picture format.
5. The number of interfaces outside this corpus is unknown. Missing here: Gigabyte 500/600 series, ASUS X99 and AM5 X670, ASRock 400/500 series, and all stock AMI boards.

## Open

- Stock AMI text setup, an Insyde image and a PFAT file are missing.
- Same modules do not prove the same picture on screen. Nothing here was compared with a real screen.

## Added on 25 December 2026

Only the family was determined; `scan-all.ts` and `census.ts` were not rerun, so the counts above do not include these.

| Image | Board | Family |
|---|---|---|
| asus-r4be-0801 | Rampage IV Black Edition | asus-ezsetup, own look (pack-asus-2011.md) |
| asus-m12-apex-0088 (modified) | ROG Maximus XII Apex | asus-z97 |
| gb-z170x-soc-force-f20k | Z170X-SOC Force | gigabyte-edge |
| asrock-z270-extreme4-270 | Z270 Extreme4 | asrock-classic |
| asrock-z68-pro-gen3-223a | Fatal1ty Z68 Professional Gen3 | asrock-classic, by maker only |
| msi-z87-g45-gaming-19 | Z87-G45 Gaming | msi-gse |

Added later on 25 December 2026, `gb-z390-xtreme-f10` (Z390 AORUS XTREME F10, gigabyte-classic) and `gb-z890-master-f21b` (Z890 AORUS MASTER AI TOP F21b, gigabyte-uc2).

## Added on 26 December 2026: all makers, DDR3 to DDR5

Goal of the owner: close to 100 % of the boards with AMI Aptio from the DDR3 era on. `packages/fidelity-lab/tools/health.ts` opens
every image on this machine like the app does and draws the first tabs; `duplicates.ts` lists settings a page shows twice.

- 194 images: 192 open and draw without a fault. Two are rejected, rightly:
  Rampage III Extreme 1502 (AMIBIOS 8) and a Debian OVMF image (not AMI).
- Makers' own look: ASUS, ASRock, Gigabyte and MSI from the first graphical Aptio setups to AM5 and LGA1851.
- 12 boards show AMI's text setup because their file holds no other: servers, BRIX, industrial boards, two MSI office boards.
- This says that a board opens and looks right by eye. It is no comparison with the real screen; those are named in the notes of each pack.
- Not obtained: Biostar, EVGA and Supermicro (their sites refuse or do not answer), three MSI downloads that hold only a program.

## AM3+, FM1, FM2, AM1: added on 26 December 2026
24 more files, 216 checked in all: 212 open and draw, 4 are rejected rightly (Award: GA-990XA-UD3; AMIBIOS 8: M5A78L-M LX3 and Rampage III Extreme; one image without AMI's setup).
- ASUS boards of 2011 and 2012 hold forms of the EFI Framework (docs/ami-data-format.md, 7).
- MSI's Windows flash tools (.exe) are opened when the plain BIOS file stands behind the program (E7640VK5, E7793VI4, E7693V28). The program is only read.
- ECS Z77H2-A2X has a graphical setup of its own, shown as text so far.
- ASRock 970 Extreme3, 990FX Professional and A75 Pro4: the maker's server refused the download.
