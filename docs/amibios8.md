# AMIBIOS 8

The generation before Aptio. Files checked: ASUS Rampage III Extreme 1502 (X58), ASUS Rampage Extreme 1301 (X48) and ASUS M5A78L-M LX3 1401
(760G). No other manufacturer has been tried.

Reader: `packages/firmware-core/src/amibios8`. Look: `packages/interface-packs/src/amibios8`. Run-time lines: `packages/bindings/src/amibios8.ts`.
Nothing of the firmware is run; handler code is only compared with fixed instruction patterns.

## The file
- `AMIBIOSC` and four digits (version 08.00) start a chain of modules, packed with LHA -lh5- (`container.ts`, `lh5.ts`).
- On the Rampage Extreme the chain starts in the second megabyte and its places count from the start of the file, so `findAmibios8` also gives the base.
- Module 1Bh holds the main BIOS as segments. One of them has the setup tables: `$MPT` questions, menu bar, pages (`setup.ts`).
- Modules 21h are languages (`GNAL`): text offsets, cp437. `$A..`/`$E..` and two characters set colours; E0h marks the next byte as one plain cell.
- Module 19h is the 8x19 font, 1Ah holds small pictures (its palette is for those only; the text screen uses the standard VGA colours), 04h the setup program with colour tables and version line, 30h the ASUS board data.
- The board name stands in two fields of `$ASUSAMI$` ("Rampage", "Extreme"). "Bearlake" means P35, X38 or X48, told apart by the board name.
- The default settings are a CMOS image in segment F0000h without a mark. It is found by testing every place against the option lists (`findDefaults`).

## From the file
- Menus, pages, texts, help, options, limits, defaults, hidden items, conditions, legends, messages, buttons, font, colour attributes, languages en/fr/de.
- Fields that draw themselves have conditions too (`FSB Frequency` only with a manual tuner), also as a chain of values.
- Colours of info lines: widget 16h (grey) unless the handler answers function 8 with `mov cl, attribute; mov ax, 55AAh` (7Eh = yellow targets).
- Version numbers that are constants in a handler ("01.0D", "2.24.5-13.4").
- Memory speeds of the X48: bus clock * a / b from a table for each strap (`busSpeeds`).
- Alarm fields (`push token; push range; call`), and processor names of 39 characters and more, which go on in the next line.
- Positions from the code of module 04h: tabs, help column, scroll bar, options window (22 cells or more, 16 rows), message box (class 19h), text entry.

## Compared with a real screen
A photo of a Rampage III Extreme with version 0238. By eye: colours, tab bar, separator, help and legend place, grey and yellow lines and
scroll bar agree. The first row of the legend (15) comes from the photo. Windows are not in it. The other two boards were not compared, and
nothing was compared pixel by pixel.

## Tagged as inferred
| Rule | Meaning |
|---|---|
| `amibios8-list-in-code` | The option list stands in the handler of the setting. The first list that offers the default is taken. |
| `amibios8-live-reading` | Two options and no list: "Ignored" or the reading of a sensor. |
| `amibios8-order-list` | Boot orders, whose names the setup collects at start-up. |
| `amibios8-unknown-list...` | List made at start-up. Only the default is offered (Rampage III Extreme 2, M5A78L-M LX3 3 settings). |
| `amibios8-password-by-name` | Password entries are ordinary entries; only the name tells. |
| `amibios8-row-without-device` | Rows left out without a drive, second pages for the same port, IDER rows and drive geometry. From board manuals. |
| `amibios8-empty-entry-is-auto` | An empty typed value shows "Auto". |
| `amibios8-frame-and-windows` | Single frame lines of windows, a possible shadow, the scroll bar column in windows. |

The form of run-time lines ("SATA:PM-...") follows this setup in general; only single words were found in the modules.
Voltages, temperatures and most timings are stand-ins. So are, on the Rampage Extreme, the 2nd and 3rd Information, performance levels,
processor count, BIOS Boot Selection and AI NET 2.

## Open
- Languages with letters outside cp437 (Chinese, Japanese) are left out with a note.
- Not filled: some module versions, iROG numbers, Go Button profile, Drive Xpert mode. The boot priority list does not follow a changed order of hard disks.
- The memory speeds of the X48 are those for a bus of 333 MHz; they do not follow the FSB Frequency or strap that is set.
- "CPU Level Up", "OC From CPU Level Up" (Rampage III Extreme); "CPU/NB Frequency", "HT Link Speed", "DRAM REF Cycle Time" (M5A78L-M LX3): only "Auto".
- EZ Flash, O.C. Profile, Drive Xpert and other tools only say that the function is not run.
- No simulated DDR2 memory, so older boards show DDR3.
- Boards of other manufacturers may have other window colours or tables.
