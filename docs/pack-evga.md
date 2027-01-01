# EVGA

Pack `evga` in `packages/interface-packs/src/evga`, 1024x768. Boards opened: Z590 Dark (207T00) and X299 Dark, "151-SX-E299" (XOC_X004).

## What comes from the file
- Family: a single background picture `EFCB2FDB` plus the digit picture `00000000-0000-0000-0002-000000000000`.
- Pictures by GUID; tabs from a table of 200-byte records in AMITSE, found by shape (`interface-assets/src/common/gtse-tabs.ts`).
- Two panels: grey metal (XOC_X004, X299 up to 2018) and dark smoke (Z590, X299 from 2019; has file `0007-0009`).
- Numbers: the upper limit of a numeric item is a format code. FF00 plain with minimum = "Auto", FF01 /100, FF02 fan % with OFF/MAX/SMART,
  FF03 /1000 with minimum = "Auto", FF04 /1000, FF05 signed (bit 15), FF06 signed with 0 = "Auto". Read in AMITSE (Z590 64568h, XOC 5B8DCh).
  The code is also the upper limit: the ranges in the help texts are not checked by the board, so 5 V can be typed. Code: `bindings/src/evga-numbers.ts`.
- Lines written by the driver ("XMP#1 DDR4-%d %d-%d-%d-%d-%d.%dV", "%s Speed ... %5d RPM", temperatures, voltages): exact texts from Setup;
  fan order from the table at 32910h. Code: `bindings/src/evga-lines.ts`.

## Measured or guessed
- Positions of the status panel, list rows (pitch 22) and start screen: photos of an X299 Dark, BIOS 1.19, on servethehome.com (800x600).
- Which part of the pair of timing columns belongs to which channel is by order. Fan names PUMP1 and PUMP2 for the last two rows: PUMP1 follows the table, PUMP2 is guessed.
- The Z590 file really stores BIOS version "0.00".

## Not drawn
Gamer Mode, Default Mode, OC Robot, Stress Test, BIOS Update (each says so). Two unnamed voltage lines of the monitor page stay "N/A".
A changed number is probably shown in yellow; not done, not proven.
