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
| gb-mb10-ds1-f11 | 60 | 53 | 44 | 0 | 9 | 83 % | 4 |
| the same, preset `mb10-ds1-manual` | 60 | 53 | 53 | 0 | 0 | 100 % | 4 |
| asus-m11-gene-1602 | 58 | 85 | 47 | 13 | 25 | 71 % | 2 |
| asus-m7-impact-3503 | 48 | 60 | 27 | 13 | 20 | 67 % | 1 |
| gb-x870-tachyon-f10 | 72 | 22 | 20 | 0 | 2 | 91 % | 3 |
| 44 Aptio files together | | 2550 | 1109 | 329 | 1112 | 56 % | |

"Filled" says that a value is shown, not that its format is proven. Only the MB10-DS1 was compared with pictures: 412 of 422 rows of its manual align. Missing: iSCSI, 4 PXE rows that need Network Stack on, 5 Secure Boot key counts.

Among the unbound rows are versions of real firmware parts (EC, USB module). A guess for them would be wrong. The versions of the Management
Engine and of AGESA are read from the file.

## Texts that must not be printed

- Boot templates ("Boot Option #%d", "Driver Option #%d", links without a name) are replaced by the boot list or removed.
- printf templates inside prompts (ASRock, password text on some ASUS boards) get the value, or "-" with origin `inferred: printf-template-without-value`.
- 65535 in a 2-byte number with default and maximum 65535 on Gigabyte's own pages is shown as "Auto", origin `inferred: all-bits-set-is-auto`. Three sources in the image agree on the number; the word "Auto" is not proven.

## ASRock profile rows
`profileRows` in `src/machine.ts` sets the bytes that show "Load XMP Setting" or "Load EXPO Setting" when the simulated modules hold a profile. Tested on Z790 PRO RS.

`asrock-memory.ts` fills "Memory Information", "DRAM Information" and "DRAM Profile Configuration", whose rows all say `%s`. The setup driver replaces a row by a template of its own string table at a fixed distance, read from the calls in A320M-HDV, Z590 OC Formula, Z890 Taichi and X870E Taichi. A profile the module lacks shows the short form (" #2", "XMP 3"). Three layouts are known: up to the 500 series, from the 600 series on, and AM5. Values the simulated module does not hold (serial number, week, DRAM manufacturer, the setup's estimates for JEDEC #2 and #3) stay "-" and `inferred`.

`asrock-steps.ts` fills the options of "Fan Step Up" and "Step Down" ("0 Sec", "2.1 Sec", ... or "Level 0", ...): the driver copies twenty strings over twenty others in the same order.

`besideLabel` in `placeholders.ts` fills the Main page of X300M-STX, where the value stands beside its label: version, microcode, memory modules, and "Dual-Channel Memory Mode" for an even number of modules.

## Switches of the XMP and EXPO rows

The X870 Tachyon holds three questions for the same byte (Setup+136): XMP and EXPO, only XMP, only EXPO. Their conditions read variable `MemMitAttrib`, bytes 8, 9 and 10, which a driver sets from the modules. The image has no value for them. `src/machine.ts` finds these bytes from the conditions themselves and sets them from the memory kit, so that one row shows.

The same search works on other boards, at a different offset on almost every one:

- Row checked and shown, among others: X870 Tachyon and Elite, Z890 Tachyon, Z790 and Z490 Elite, Maximus XI Gene, and Intel boards of MSI.
- AMD boards of MSI also need the processor kind, see [MSI boards for AMD processors](#msi-boards-for-amd-processors).
- ASUS boards for Intel processors: one byte of `OCMR` variables hides the options "XMP I" and "XMP II", or chooses between a copy of "Ai Overclock Tuner" with XMP and one without. `asus-profiles.ts` finds it; it has one bit for each profile (read from the driver of the Z890 Apex). "XMP Tweaked", "AEMP" and "ROG Certified" have bytes of their own whose writer is not proven; they stay hidden.
- MSI's 7 series, and ASRock up to the 200 series and on AM4, hold the setting twice, for one profile and for two. `profile-copies.ts` reads from the conditions which copy belongs to which count.

The names of the profiles come from the modules: "Profile #1" becomes "DDR5-8000 38-48-48-128-1.45V-1.45V" on ASUS boards, after the template in the driver (`model.driverLines`). ASRock's lists hold templates such as "EXPO-%d %d-%d-%d-%d %d.%dV"; they are filled, and entries without a profile are left out (inferred).

## Bytes that drivers set

| Variable | Value |
|---|---|
| `AmiAmdSbSuppressIfSetupData`+0 | Processor type. AM5: 2 `cpu-rpl`, 3 `cpu-phx`, 4 `cpu-stxkrk`; follows `session.variantId`, else the CPUID. AM4 (inferred, the rows of all images that use it agree): 0 Bristol Ridge, 1 Zen and Zen+, 2 to 4 their models with graphics (the split is a guess), 8 Zen 2 and 3, 9 Renoir and Cezanne |
| `SetupCpuFeatures`, `NBPlatformData`, `SetupVolatileData`, `OcInfoPassToSetup`, `CACHE` (Intel) | what a driver finds out about the processor, see below |
| `DRAM` (ASRock, AM4), the byte behind "SoC/Uncore OC Mode" | processor type, inferred to be the numbers of MSI and Gigabyte |
| memory profile switches | found from the conditions, see above |
| `PNP0501_0_VV`+0, `PNP0501_1_VV`+0, `SerialPortsEnabledVar`+0/+1 | serial ports, only when the board's count is known |
| `UsbControllerNum`+2/+3 | EHCI and XHCI count, only when known |
| `AutoDetectData` (ASUS, AMD) | what a driver finds out about the processor, see below |
| `VARSTORE_OCMR_SETTINGS_NAME`, bytes without a visible setting (ASUS, AM5) | 1 where the memory speed, the ratio or Precision Boost Overdrive may be changed (the two of the processor not on A620); one bit for each DOCP and EXPO profile |

### Boards for Intel processors

Rows such as "Hyper-Threading", "VT-d" or "CPU Graphics Voltage" are hidden while a byte is 0, and a driver sets that byte when the processor has the feature. `intel-features.ts` takes the meaning of a byte from the name of a row that depends on this byte alone, and the value from the simulated processor. It leaves a byte alone when:

- a condition compares it with more than 0 and 1, or a visible setting stores it;
- two rows give it meanings with different values;
- the names leave room for doubt (TXT, TPM, network chips), or the value is not known for the processor.

More bytes found by the same search:

- "Gear Mode" and "CPU IMC : DRAM Clock": Rocket Lake and later.
- "RTL Init Value (CHA)" and "(CHB)": a module in that channel. "Size" under "Channel 0 Slot 1": a module in that slot.
- "CPU Ratio", "CPU Cache Ratio", "Intel 200S Boost", "Long Duration Power Limit(W)": an unlocked processor.
- MSI hides "Per P-Core Ratio Limit" and "CPU PLL SFR Voltage" by two bytes side by side. Both are set for an unlocked processor on a Z or X chipset; on other chipsets it is not known which of them is 0.
- On X299 one byte chooses between two copies of the page, for Skylake-X and for Kaby Lake-X ("Target CPU @ AVX-512 Speed", "Turbo Ratio Cores 0"). Rows that exist in both copies say nothing about the byte.

"Clockgen Features" of MSI depends on a clock chip whose presence is not proven; it stays hidden.

On ASUS boards `CpuSetup` and ASUS' own variable also hold the numbers of performance and efficiency cores; conditions such as "greater than 8" and "Efficient 3-Core Ratio Limit" (hidden at 0, 1, 2) show that they are counts. They are 0 in the image, which hides every setting of the efficiency cores.

The lines "Target ...: N/A" at the top of the overclocking page are written by the driver in its own words (`asus-targets.ts`): "Target iGPU Speed" becomes "Target CPU Graphics Frequency: 1200MHz", and the line for the processor says "Turbo-Mode" while its turbo is on. The Z890 Apex writes two speeds, with one core active and with all (read from its driver).

### ASUS boards for AMD processors

Most rows of the Ai Tweaker and DRAM timing pages are hidden while `AutoDetectData` is empty. The place of a byte differs between versions, so `asus-amd.ts` finds its meaning in the conditions that use it.

| Byte | Value | Found by |
|---|---|---|
| +1, two bytes | processor kind, one bit each: 1 Bristol Ridge, 2 Summit Ridge, 4 Pinnacle Ridge, 10h Raven Ridge, 20h Dali, 40h Picasso, 80h Matisse and Castle Peak, 100h Renoir and Chagall, 200h Vermeer, 400h Cezanne | CPUID comparisons in the driver (B550-F 1004, B550-Plus 3645, Crosshair VII 6102, WRX80E 1901) |
| +1, one byte | the same as numbers 1 to 8 | the driver of B450M-A 4645; used where conditions compare with 3, 5, 6 or 7 |
| +1 on AM5 | 2 Raphael, 4 Phoenix, 10h Granite Ridge, 20h Strix Point, 40h Krackan Point | inferred from the rows, not read from code |
| +0 on X399 | 2 first, 5 second Threadripper generation | inferred from the rows |
| family | 17h or 19h | compared with 23 and 25 |
| graphics, core count, dies, core complexes | from the processor | rows "GPU Boost", "CCD Control", "CCD n", "CCXn Ratio" |
| profiles | bit 0 first, bit 1 second | the three "D.O.C.P." rows |

The driver also changes texts: "Target DRAM Speed : N/A" becomes "Target DRAM Frequency : 3600MHz" (`model.driverLines` holds these templates), "Profile #1" becomes the data of the profile, and "> CPU Core Ratio" loses its arrow from Picasso on (proven on B550-F 1004).

Not done: with D.O.C.P. the board also fills in BCLK and memory frequency.

### MSI boards for AMD processors

The overclocking pages hold most rows once for each processor kind and hide them by the variable `MsiOcInfoFlag`. `msi-amd.ts` sets it. Places and values were read from the driver `MsiOcDxe` (B550 Gaming Edge 1.L2, B450 Tomahawk J.B, X870 Tomahawk A.94); they are the same on all AM4 images seen. AM5 has two layouts. The table shows the one of the X870 Tomahawk; older firmware (B650M-B A.61, B650M-P 1.61, X670E Carbon 1.J3, read from the driver that fills the variable) has the places from +14 to +28 one byte earlier, the slots from +57, and the numbers of dies and cores as five single bytes in a row. The MEG X670E ACE 1.B1 has the older layout too, with the bytes from the first die on three bytes earlier. An image with other widths is left alone.

| AM4 | Value | AM5 | Value |
|---|---|---|---|
| +1 | 1 Summit Ridge, 3 Pinnacle Ridge, 2 Raven Ridge and Picasso, 4 Matisse, 5 Renoir, 6 Vermeer, 7 Cezanne, 0 Bristol Ridge | +1 | 1 A40F, 2 Raphael, 3 and 4 Phoenix, 5 Granite Ridge, 6 B60F |
| +8, two bytes | highest graphics clock, 0 without graphics | +14 | processor line, 40h for stacked cache |
| +10, two bytes | PCI number of the chipset | +15, two bytes | the same |
| +12 | stacked cache | +76 to +83 | two bytes for each memory slot |
| +38 | processor has AMD's overclocking interface | +148, +154, +156 | dies, cores for each die, cores |
| +72 | memory profiles | +85, +96 | memory profiles, one bit each |
| +88 to +95 | cores, threads for each core, dies, core complexes | | |

Inferred: answers of the processor's own firmware (+39 to +41, on AM5 +20 to +28) are "yes", the ratio of a 7000X3D is locked, and a board whose setup has the page "DigitALL Power" carries the voltage chip for it.

The lines below A-XMP and EXPO ("Profile1: DDR4 3600MHz 16-19-19-39", "Profile2: None") use the template of the driver.

### AMD Overclocking

`aod-amd.ts` sets the bytes that show the rows. On AM4 they come from the driver's table (`model.driverFlags`, see [ami-data-format.md](ami-data-format.md)) and the CPUID. "ECO Mode" has two settings, one for processors up to 65 W and one for those above. On AM5 the driver `AodDxe` fills the first bytes of `AodSetup*`; their meaning is in its debug texts:

- +2 processor type: 1 Raphael, 3 Granite Ridge, 2 and 4 their mobile versions. For Phoenix 1, and 9 without graphics (inferred).
- +3 to +11 the functions the processor allows: ratio, PBO basic, PBO advanced, PBO "nitro", graphics, memory and fabric, other, fewer cores, extreme cold. Inferred: desktop processors allow all, but the ratio of the 7000X3D is locked.
- +13 is 1 without graphics.

The AM5 page "ECO Mode" holds only its title in the file. The driver adds one setting: "Auto", then 65 W and 105 W as far as the processor's rating is above them. `createEcoPage` does the same with the texts of the file. That the 9600X and 9700X also get 105 W is inferred. With a 65 W Ryzen 7000 the page stays empty, as the driver adds nothing.

ASRock AM5: `asrock-amd.ts` finds the bytes of `AOD_SETUP` by the rows of "OC Tweaker" they hide: processor type (0 Raphael, 1 and 2 Phoenix, 3 Granite Ridge), one CCD, graphics, locked ratio. All inferred; compared with a review picture of the X870E Taichi.

## Settings that change the hardware

After saving (or at once with `when: 'change'`): CPU ratio, BCLK, memory profile, DRAM frequency (ASUS), tCL/tRCD/tRP/tRAS, fan "Full Speed". Auto gives the normal value back. Impossible choices change nothing. Not bound because the unit of the stored number is not proven: Gigabyte's System Memory Multiplier and all voltages. Other fan modes have no known curve.

## Virtual hardware
195 processors and 179 ready-made systems, with memory kits, drives and coolers (`hardware-sim/src`: `cpus.ts`, `more-cpus.ts`, `presets.ts`,
`more-presets.ts`, `parts.ts`). A board starts with the first system of its platform; the others follow in the list. Besides the desktop platforms: Braswell, Gemini Lake, Jasper Lake, Alder Lake-N,
Denverton, C621 (LGA3647, LGA4189), WRX80, SP5. The figures were written from general knowledge of the published specifications and not looked up one by one;
microcode revisions, steppings and drive names are plausible, not checked.

## Row texts proven by the setup's own code

- **MSI, "CPU Technology Support"**: a table of 16-byte entries {CPUID register, mask, leaf, string}. A set bit gives "YES", otherwise "N/A".
- **MSI, "DMI Information"**: the texts of SMBIOS types 1 to 3 as they stand in the file, placeholders such as "Default string" included.
  Serial numbers and the UUID are written in the factory, so they stay "N/A" (`board-tables.ts`).
- **Management Engine version**: in the manifest, vendor 8086h at +10h, `$MN2` at +1Ch, four 16-bit numbers at +24h.
- **Gigabyte, "Case Open"**: `YES` or `NO`.
- **ASUS, current power limits**: `%d.%d A` (X299 `%d A`), `%d Watt`, `%d Sec`, `LEVEL %d`. The numbers themselves are stand-ins.
- **ASUS Monitor pages** hide each row until a driver has found its sensor (`AsusHwmDeviceStatus`, `SetupHWMFeatures`). The app treats the
  usual sensors as present, but not the raw ROG, SIO and EC inputs. Which sensors a real board reports is not known from the file.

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
- Rows named "GFX ..." are hidden for AM4 processors without graphics.
- On AMD boards `gigabyte-amd.ts` reads more bytes of `ProcMitAttrib` from the rows they hide: the processor type (AM4 as in MSI's driver; AM5: 1 Raphael, 2 and 3 Phoenix, 4 Granite Ridge), which CCDs exist, one core complex for each CCD, and the locked ratio of the first X3D processors. The setup copies them from another driver, whose code was not followed, so all are inferred.
- Bytes with other comparisons stay 0, for example those of Intel generations.
Checked: frequency page of the SOC Force against a review picture of a Z97X-SOC, row by row (test in `old-boards.test.ts`). Tweaker and its pages were also compared with review pictures: B550 AORUS Pro (file of the Pro AX) and X670E AORUS Master. The CPU and memory rows agree, apart from differences between BIOS versions.

## One setting several times: alternatives for other processors

`src/alternatives.ts` looks for settings with the same name and the same place in the variable on one page, and for a nameless byte that leaves exactly
one of them. All inferred.

- MSI B75A-G43: thirty "Adjust CPU Ratio", one for each highest ratio. The byte gets 63 (no limit) for unlocked processors, else the current ratio.
- MSI Z490, B460 and others: "DRAM Frequency"; ASUS Crosshair VII: two load-line settings. The lowest value that leaves one is used.
- MSI 970A SLI Krait: bytes compared with 16 and 21 only are the AMD family (`findFamilyBytes`).
- Settings that keep their value in two places stay double. Such pairs are real on ASUS ("DMI Link ASPM Control" for processor and chipset) and on Gigabyte
  ("CPU I/O Analog Voltage", where the second is locked until the first has the value 1).
- The three rows of the XMP and EXPO switches are set afterwards and win.

`packages/fidelity-lab/tools/duplicates.ts` lists what is left; most are names that repeat for each port ("Hot Plug").

## Numbers: + and -, typed values

Read from the setup browser (AMITSE) of each image (`interface-assets/src/common/number-control.ts`, `number-rules.ts`), so `extracted` unless noted.

- **+ and -** stop at the limits. Only newer Gigabyte boards go round. Option lists go round everywhere.
- **Typed values** between two steps are kept (ASUS until Z87), or put on a step counted from 0 or from the minimum.
- **Typed values outside the limits** are refused with "WARNING / Invalid Input Range", or moved to the nearest limit with "Invalid input, auto adjusted!" (MSI, most ASRock).
- An image whose number control is not found behaves like the others: `number-control-as-on-other-boards`. AMIBIOS 8 was not followed; + and - stop there by assumption.
- **Gigabyte memory timings** (`interface-assets/src/gigabyte/timing-limits.ts`): lowest, highest and step come from the code of the memory module,
  on all boards with such a table (Z68 to Z890, X79 to X870, AM3+, FM2). A value outside becomes "Auto"; the check is the same in the drivers of 2011 and 2024.
  Boards for two processor generations have two sets; the simulated processor decides. Processor ratios and power limits depend on values the processor
  reports at run time, so their limits stay `inferred`.
- **MSI X399** (`interface-assets/src/msi/number-text.ts`, `readX399`): while a number shows "Auto", + and - begin from the value of the machine:
  the base frequency, the processor's own voltage, or a value from a table. The ratio does not go below the lowest P-state.
- **ASRock** (`asrock-numbers.ts`): a marked number shows "Auto" at its default and may have decimals. The marks are in the text, on older boards in a list.

### ASUS text fields

Ratios, clocks, voltages and timings are texts there. The Setup driver has a record for each (`interface-assets/src/asus/number-fields.ts`, `asus-fields.ts`),
found on all ASUS images from P67 to Z890, on AMD from AM3+ to AM5.

- The setup counts positions: "Auto", then the lowest value, then one step each. + and - move one position and stop at both ends.
- A typed "A" means "Auto". Other texts are ignored and the old value stays. Values outside go to the nearest limit, values between two steps up to the next one.
- A typed 0 means "Auto" on boards from P67 to Z77, FM2 and AM3+, and the lowest value on the others.
- From four positions on the value is yellow, pink, purple and red. The colours come from the drawing code.
- Rampage IV boards have a second table for values around 0. Typed digits do nothing there.
- Fields without a record that are empty still show "Auto" by assumption (`asus-empty-entry-is-auto`): mainly "TDC Limit" and "TDP Limit" up to Z77, which another driver handles.
