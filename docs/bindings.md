# Bindings: run-time values from the virtual hardware

Package `@aptio/bindings`. Two calls for the app:

- `createRuntimeProvider(model, hardware, { userRules? })` fills the rows that drivers fill on a real board.
- `applySettingEffects(session, hardware, { when? })` returns a dispose function. It sets the bytes and the setup variant that drivers set, and lets some settings change the hardware.

A row without a rule keeps the firmware's text ("N/A", "-") and is marked unbound. Nothing is made up for it.

## Rules

Rules are data (`src/rules.ts`), in the contract's `BindingRule` form plus optional fields:

| Field | Meaning |
|---|---|
| `match.prompt`, `formTitle`, `formId`, `varStore`, `varOffset`, GUIDs | as in the contract; texts are expressions, case ignored |
| `match.section`, `above`, `below` | nearest subtitle above, a text row above, the next prompt |
| `family` | expression for the interface family. The MB10-DS1 is Gigabyte but uses AMI's own setup, so Gigabyte's formats must not apply |
| `formatFrom` | `firmware` (printf string in a module), `measured` (picture of a real board). Missing: format not proven |

Order: user, board, vendor, generic. The next rule is used when the best one has no value. Shipped rules only fill rows that the firmware leaves open; user rules may change any text row. Broken user rules are left out and listed by `problems()`.
User expressions run in our own matcher with a time limit by design (at most 200 characters, no look-around or back-references), so a rule cannot hang the page.

Formats: `{v}`, `{v:0.000}`, `{v:X8}`, `{v:x2}`, `{v:4d}` (filled with spaces), `{v/1000:0.00}`. `node packages/bindings/tools/format-strings.ts <image>` lists the printf strings of an image.

## Coverage

Run-time rows on all pages that visible links reach, as shipped, with the preset the app chooses. "Kept" rows rightly show "N/A", for example an empty sensor header. Command: `node packages/bindings/tools/coverage.ts <image id>... [--rows] [--unbound] [--preset=<id>]`

| Image | Pages | Run-time rows | Filled | Kept | Unbound | Bound | Generated |
|---|---|---|---|---|---|---|---|
| gb-mb10-ds1-f11 | 61 | 53 | 44 | 0 | 9 | 83 % | 4 |
| the same, preset `mb10-ds1-manual` | 61 | 53 | 53 | 0 | 0 | 100 % | 4 |
| asus-m11-gene-1602 | 59 | 76 | 45 | 13 | 18 | 76 % | 2 |
| asus-m7-impact-3503 | 49 | 52 | 24 | 13 | 15 | 71 % | 1 |
| gb-x870-tachyon-f10 | 89 | 54 | 21 | 0 | 33 | 39 % | 3 |
| all 36 images | | 2272 | 882 | 297 | 1093 | 52 % | |

"Filled" says that a value is shown, not that its format is proven. Only the MB10-DS1 was compared with pictures: 412 of 422 rows of its manual now align (400 before the bindings). Missing: iSCSI, 4 PXE rows that need Network Stack on, 5 Secure Boot key counts.

Most frequent unbound prompts (images): The last loaded profile (15), CPU C3/C6/C7 state (12), ME Version (11), Intel SMX Technology, Target Cache Speed, C8 state, SA PCIe Code Version (10), EC Version (9), PCH Stepping (8), USB Module Version, Load-line status, BIOS ID, Case Open, DMI Version, MSI's MMX/SSE list (7), AGESA Version (6). X870 Tachyon: 27 of its 33 are component versions on "AMD Firmware Version" and "Platform Firmware Update". They are versions of real firmware parts, so a guess would be wrong.

## Texts that must not be printed

- Boot templates ("Boot Option #%d", "Driver Option #%d", links without a name) are replaced by the boot list or removed.
- printf templates inside prompts (all five ASRock images, password text on four ASUS images) get the value, or "-" with origin `inferred: printf-template-without-value`.
- 65535 in a 2-byte number with default and maximum 65535 on Gigabyte's own pages is shown as "Auto", origin `inferred: all-bits-set-is-auto`. Three sources in the image agree on the number; the word "Auto" is not proven.
- Checked on the visible pages of all 36 images: no template and no 65535 is left.

## ASRock profile rows
`profileRows` in `src/machine.ts` sets the bytes that show "Load XMP Setting" or "Load EXPO Setting" when the simulated modules hold a profile. Tested on Z790 PRO RS.

## XMP/EXPO Profile twice on the X870 Tachyon

Not a duplicate in the firmware and not a parser fault. The firmware holds three questions for the same byte (Setup+136): XMP and EXPO, only XMP, only EXPO. Their conditions read variable `MemMitAttrib`, bytes 8, 9 and 10, which a driver sets from the modules. The image has no value for them, so two of the three showed. `src/machine.ts` finds these bytes from the conditions themselves and sets them from the memory kit. Now one row shows.

The same search finds switches on 18 of the 36 images, at a different offset on almost every board:

- Row checked and shown: X870 Tachyon, Z890 Tachyon, Z790 Elite, Maximus XI Gene, and the three Intel boards of MSI.
- Switch set, page not looked at: X870 Elite and the other six ASUS (Maximus VII to XI).
- **Still hidden: the four AMD boards of MSI.** A second byte, `MsiOcInfoFlag`+1 with values 1 to 7, chooses between several A-XMP and EXPO rows. Its meaning is not proven, so it is not set.
- **Still hidden: Z490 Elite.** It compares `MemMitAttrib`+0 with 2 and 3, also not proven.
- Maximus XII Apex and Z890 Apex need no switch, their row is never hidden. The other images were not checked one by one.
## Bytes that drivers set

| Variable | Value |
|---|---|
| `AmiAmdSbSuppressIfSetupData`+0 | AM5 menu: 2 `cpu-rpl`, 3 `cpu-phx`, 4 `cpu-stxkrk`; follows `session.variantId` |
| memory profile switches | found from the conditions, see above |
| `PNP0501_0_VV`+0, `PNP0501_1_VV`+0, `SerialPortsEnabledVar`+0/+1 | serial ports, only when the board's count is known |
| `UsbControllerNum`+2/+3 | EHCI and XHCI count, only when known |

## Settings that change the hardware

After saving (or at once with `when: 'change'`): CPU ratio, BCLK, memory profile, DRAM frequency (ASUS), tCL/tRCD/tRP/tRAS, fan "Full Speed". Auto gives the normal value back. Impossible choices change nothing. Not bound because the unit of the stored number is not proven: Gigabyte's System Memory Multiplier and all voltages. Other fan modes have no known curve.

## Virtual hardware, 26 Dec 2026
178 processors, 35 memory kits, 28 drives, 6 coolers, 162 ready-made systems (`hardware-sim/src/more-cpus.ts`, `more-presets.ts`, `parts.ts`). A board
starts with the first system of its platform; the others follow in the list. New platforms: Braswell, Gemini Lake, Jasper Lake, Alder Lake-N,
Denverton, C621 (LGA3647, LGA4189), WRX80, SP5. The figures were written from general knowledge of the published specifications and not looked up one by one;
microcode revisions, steppings and drive names are plausible, not checked.

## Hardware facts that are not proven

- Turbo ratio shown while in setup, idle temperatures and voltages, rpm.
- JEDEC timings and some part numbers of the DDR3/DDR4 kits, Samsung RDIMM part number, drive identification strings.
- AMD stepping names; CPUID of 9950X, 9800X3D and 8700G; stepping name of the D-1521.
- Temperature formats of all vendors, among them the °C/°F pair on ASUS.
- Names of boot entries per vendor. The Maximus VII holds both "%s (%s: %s)" and "%s (P%d: %s)"; which one it uses is open.
- ASRock's "UEFI Version" may have a letter before the number; ours prints the number from the file.
- MB10-DS1 preset: values from the manual's pictures, but MAC addresses and the board serial number are invented (locally administered addresses). The end of "ME Firmware Features" is cut off in the picture.

## Gigabyte: what the processor and the memory can do
Drivers fill `ProcMitAttrib` or `HswMitAttrib` and `MemMitAttrib` before setup opens. Left at 0, real rows such as CPU Base Clock, CPU Upgrade, Turbo Ratio and X.M.P. are missing. `machine.ts` reads the meaning of each byte from the conditions that use it (all inferred):
- A byte that hides or locks rows only while it is 0 is an ability: 1 for AMD and for unlocked Intel models (K, KF, KS, X, XE). Hyper-Threading and E-core rows follow the processor.
- A byte compared with the number in "Turbo Ratio (4-Core Active)" is the number of cores; E-core ratios get 8 groups, C-states 10 (plausible).
- X.M.P. on DDR3 and DDR4 boards: 0 without a profile, 2 for one, 4 for two.
- Bytes with other comparisons stay 0, for example those of CPU generations.
Checked: frequency page of the SOC Force against a review picture of a Z97X-SOC, row by row (test in `old-boards.test.ts`).

## One setting several times: alternatives for other processors (26 Dec 2026)

`src/alternatives.ts` looks for settings with the same name and the same place in the variable on one page, and for a nameless byte that leaves exactly
one of them. All inferred.

- MSI B75A-G43: thirty "Adjust CPU Ratio", one for each highest ratio. The byte gets 63 (no limit) for unlocked processors, else the current ratio.
- MSI Z490, B460 and others: "DRAM Frequency"; ASUS Crosshair VII: two load-line settings. The lowest value that leaves one is used.
- MSI 970A SLI Krait: bytes compared with 16 and 21 only are the AMD family (`findFamilyBytes`).
- Settings that keep their value in two places stay double. Such pairs are real on ASUS ("DMI Link ASPM Control" for processor and chipset) and on Gigabyte
  ("CPU I/O Analog Voltage", where the second is locked until the first has the value 1).
- The three rows of the XMP and EXPO switches are set afterwards and win.

`packages/fidelity-lab/tools/duplicates.ts` lists what is left; most are names that repeat for each port ("Hot Plug").

## Empty ASUS entries

ASUS keeps ratios, voltages and timings as text of 0 to 10 or 0 to 20 characters. The file has no default for them. An empty one shows "Auto"
(`asus-empty-entry-is-auto`), after screenshots of the P8 boards and "[Auto]" in the manuals. Names, paths and counters stay empty.
