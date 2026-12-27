# MSI Click BIOS, Click BIOS 4 and 5

Packs `msi-click5` and `msi-gse` in `packages/interface-packs/src/msi-click5`, readers `click5.ts` and `gse.ts` in
`packages/interface-assets/src/msi`. 1024x768 only. Click BIOS X (X870, Z890) is another pack: [pack-msi.md](pack-msi.md).

| Design | Boards | View |
|---|---|---|
| Click BIOS 5 | Z790-A, B650 Tomahawk, Z490 Edge, B450 Tomahawk MAX and others | `view.ts`, generation 5 |
| Click BIOS 4 | Z87-G45 Gaming 1.9 and others | `view.ts`, generation 4 |
| Click BIOS II | boards of the 70 series and AM3+ | reader `readClick2` |
| Click BIOS with icon tabs | B450 Tomahawk 1.JB and others | `gse.ts` |

Together with Click BIOS X these are all MSI generations from Z77 and AM3+ to X870. EZ Mode, Hardware Monitor and Board Explorer: `ez.ts`,
`monitor.ts`, `fans.ts`.

A board of these families without the known tables is shown as text.

## Read from each image

- AMITSE's data section, records of 0x68 bytes: x, y, width, height (64 bits each), kind, four picture GUIDs. Click BIOS 4
  and 5 also have a table {number, GUID} and header lines {x, y, width, height, string number}.
- All pictures, fonts, texts. Click BIOS 5: named colours, from a few forms of `mov` in the code. Boot icons: file `2F042591`,
  on the Z87 cursors inside driver `70718A53`.
- Icon tabs: picture GUIDs directly in the records, the text windows in cells of 8x19 (list 82x27 at column 8, row 11),
  the 16 text colours and the page background.

## Taken from code or measured, kept in the pack

- Click BIOS 5 and 4: list, help and scroll bar positions, clock and speed digits (`profile.ts`), measured in review
  screenshots, which are JPEG files.
- Icon tabs: name 61 lines below the top of the tab, title at (60, 185) in A6A5AA, scroll bar at (703, 213), and the form
  behind each tab: 11367, 11368, 10004, 10005, 11370, 11369, 11371 (compare chain at 3BE25h). The program holds twelve
  pages; the other five have no tab here. The file also has pictures of a Language button and a leaf (ECO), but no record or
  code in AMITSE names the button's pictures, so neither is drawn.

## Compared with real screens

- Z87-G45 Gaming, against screenshots of version 1.0 in a
  [TechPowerUp review](https://www.techpowerup.com/review/msi-z87-g45-gaming/7.html): title, name, tiles and help text
  0.00 % clearly different pixels. What is left comes from other hardware data and other settings in 1.9.
- Click BIOS 5: by eye and by measuring against pictures of a
  [MAG Z790 Tomahawk WiFi DDR4](https://www.techpowerup.com/review/msi-mag-z790-tomahawk-wifi-ddr4/5.html).
- **B450 Tomahawk 1.JB: never compared.** No picture of this design was found.

## Guesses

- `click5-dialog-by-picture`: windows, after one picture of Click BIOS 5. No Z87 screenshot shows one.
- `gse-window-look`: windows and scroll bar of the icon tab design. Colour 3 of the table as window background is a guess.
  The bar of the chosen row uses the attribute "F on 1" from the image, but how far it reaches is not proven.
- Value column of the icon tab design: one cell past the middle, as on AMI's own text screen.
- `click5-zero-is-auto`: 0 under Overclocking is shown as "Auto".
- `fixed-boot-order-from-hidden-rows` (bindings, `boot.ts`): the Z87 file hides "Boot Option #1" to "#13" for every boot mode,
  under a visible heading. Real screens show the rows, so they are shown with the names and order of the file. The rows for
  "UEFI" mode alone are not chosen when the mode changes.
- Settings that stand on a page many times ("Adjust CPU Ratio" on the B75A-G43, "DRAM Frequency" on Z490) are alternatives for other
  processors; one is shown, see [bindings.md](bindings.md).
- The sign ℃ on the Z87 is drawn from the screenshot; the setup's fonts do not hold it.

## Not drawn

The "Info" tab, and OC Genie, ECO and Standard on boards where no setting for them was found. They say "the app cannot draw it yet".
The version line of the icon tab design gets its numbers from AMITSE's code, or else the core version of the image.
