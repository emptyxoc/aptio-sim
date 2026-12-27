# AMIBIOS 8

Added 26 Dec 2026 at the owner's request. The plan lists AMIBIOS 8 as out of scope ("Out of scope" and the reject list); the owner widened
the scope. Files checked: ASUS Rampage III Extreme 1502 (X58) and ASUS M5A78L-M LX3 1401 (760G). No other maker has been tried.

Reader: `packages/firmware-core/src/amibios8`. Look: `packages/interface-packs/src/amibios8`. Run-time lines: `packages/bindings/src/amibios8.ts`.
Nothing of the firmware is run; handler code is only compared with fixed instruction patterns.

## The file
- `AMIBIOSC` and four digits (version 08.00) start a chain of modules, packed with LHA -lh5- (`container.ts`, `lh5.ts`).
- Module 1Bh holds the main BIOS as segments. One of them has the setup tables: `$MPT` questions, menu bar, pages (`setup.ts`).
- Modules 21h are languages (`GNAL`): text offsets, cp437. `$A..`/`$E..` and two characters set colours; E0h marks the next byte as one plain cell.
- Module 19h is the 8x19 font, 1Ah holds small pictures (its palette is for those only; the text screen uses the standard VGA colours), 04h the setup program with colour tables and version line, 30h the ASUS board data.
- The default settings are a CMOS image in segment F0000h without a mark. It is found by testing every place against the option lists (`findDefaults`).

## From the file
Menus, pages, texts, help, options, limits, defaults, hidden items, conditions, legends, messages, buttons, font, colour attributes, languages en/fr/de.
Colours of info lines: widget 16h (grey) unless the handler answers function 8 with `mov cl, attribute; mov ax, 55AAh` (7Eh = yellow targets).
Version numbers that are constants in a handler ("01.0D", "2.24.5-13.4").
Positions from the code of module 04h: tabs, help column, scroll bar, options window (22 cells or more, 16 rows), message box (class 19h), text entry.

## Rampage Extreme (X48), version 1301
- The chain starts in the second megabyte and its places count from the start of the file, so `findAmibios8` also gives the base.
- The name stands in two fields of `$ASUSAMI$` ("Rampage", "Extreme"); "Bearlake" means P35, X38 or X48, told apart by the board name.
- Memory speeds: bus clock * a / b from a table for each strap (`busSpeeds`). The list for a bus of 333 MHz is shown; it does not yet follow
  the FSB Frequency or strap the user sets.
- Fields that draw themselves have conditions too (`FSB Frequency` only with a manual tuner), also as a chain of values.
- Alarm fields (`push token; push range; call`), and processor names of 39 characters and more, which go on in the next line.
- Stand-in values: 2nd and 3rd Information, performance levels, processor count, BIOS Boot Selection, AI NET 2 without a test.
- Not compared with a picture of this board.

## Compared with a photo
Photo of a Rampage III Extreme with version 0238, from the owner, 26 Dec 2026. By eye: colours, tab bar, separator, help and legend place, grey and
yellow lines and scroll bar agree. The first row of the legend (15) comes from the photo. Windows are not in it.

## Tagged as inferred
| Rule | Meaning |
|---|---|
| `amibios8-list-in-code` | The option list stands in the handler of the setting. The first list that offers the default is taken. |
| `amibios8-live-reading` | Two options and no list: "Ignored" or the reading of a sensor. |
| `amibios8-order-list` | Boot orders, whose names the setup collects at start-up. |
| `amibios8-unknown-list...` | List made at start-up. Only the default is offered (R3E 2, M5A 3 settings). |
| `amibios8-password-by-name` | Password entries are ordinary entries; only the name tells. |
| `amibios8-row-without-device` | Rows left out without a drive, second pages for the same port, IDER rows and drive geometry. From board manuals. |
| `amibios8-empty-entry-is-auto` | An empty typed value shows "Auto". |
| `amibios8-frame-and-windows` | Single frame lines of windows, a possible shadow, the scroll bar column in windows. |

The form of run-time lines ("SATA:PM-...") follows this setup in general; only single words were found in the modules.
Voltages, temperatures and most timings are stand-ins.

## Open
- Never compared pixel by pixel with a real screen.
- Languages with letters outside cp437 (Chinese, Japanese) are left out with a note.
- Not filled: some module versions, iROG numbers, Go Button profile, Drive Xpert mode. The boot priority list does not follow a changed order of hard disks.
- "CPU Level Up", "OC From CPU Level Up" (R3E); "CPU/NB Frequency", "HT Link Speed", "DRAM REF Cycle Time" (M5A): only "Auto".
- EZ Flash, O.C. Profile, Drive Xpert and other tools only say that the function is not run.
- No simulated DDR2 memory, so older boards show DDR3.
- Boards of other makers (Gigabyte used Award; MSI, ASRock, Biostar, ECS, Foxconn used AMIBIOS 8) may have other window colours or tables. Files are needed.
