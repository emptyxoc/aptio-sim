# AMI data next to the forms

What `packages/firmware-core/src/ami` reads, and how each fact is known. All numbers are little-endian. Offsets count from the start of the section body unless stated. "Proven" means checked against a second, independent source or against every record of the named images. Everything else is under "Suspected or unknown".

## 1. Setupdata (`$SPF`)

Where: a freeform section of the AMITSE module `B1DA0ADF-4F77-4070-A88E-BFFE1C60529A` (section 1 or 2, older boards) or the file `FE612B72-203C-47B1-8560-A66D946EB371` (newer boards). It is found by its content, not by GUID.

### Proven

How: read on 20+ images from 2011 to 2025. Every record lands exactly on an opcode of the form package, with the same question number (0 mismatches, 0 items without a record on all boards in the tests).

| Header offset | Content |
|---|---|
| 0x00 | `$SPF` |
| 0x04 | u16 version, 0x200; 0x102 with forms of the EFI Framework (section 7) |
| 0x2C | page table |
| 0x30 | base of the control records |
| 0x34 | variable table |
| 0x38 | size list: pairs (form package length, class) for form sets 1..n. Lengths equal the real packages |
| 0x40 | form set table |
| 0x44 | end of data |

Tables are a u32 count and u32 offsets. Offsets count from the table itself; page offsets count from the section, control offsets from the control base.

- **Form set (0x14 bytes):** GUID, u32 class. Entry 0 is not a form set. **On Aptio IV the table order is the tab order**, see section 2.
- **Variable (0x7C):** +0 GUID, +0x10 name (40 UTF-16 units), +0x60 attributes, +0x64 varstore id (0xFFFF none), +0x78 size.
- **Page:** +0x08 form set index, +0x0A form id, +0x0E title, +0x10 own index, +0x12 parent page (0 for top pages), +0x18 variable index, +0x1C control count, +0x20 control offsets.
- **Control (0x40 to 0x70):**

| Offset | Content |
|---|---|
| 0x08 | variable index |
| 0x0C | question id |
| 0x10 | number of declared defaults (0 on Aptio IV) |
| 0x14 | type: 0 filler, 1 link, 3 text, 4 date, 5 time, 6 option list or checkbox, 8 subtitle, 0xB numeric, 0xD password, 0xF ordered list, 0x13 string, 0x1B action |
| 0x16, 0x18 | own page, target page (0xFFFF none) |
| 0x1C | flags, see section 3 |
| 0x20, 0x3C | help text id, prompt text id |
| 0x28 | position of the opcode in the form package, counted from the 4-byte package header |
| 0x30 | s64 distance back to the outermost condition |
| 0x38, 0x3A | width of the failsafe and the optimal value |
| 0x40 | failsafe value, optimal value, then the declared defaults as {u16 default id, value} |

- A 64-bit question keeps only the lower 32 bits of its value. Shown on ASRock Z170 OC Formula: "SGX Epoch 0" and "Epoch 1" hold exactly the lower half of the value that NVAR and the form agree on. Such values are not used when the form has its own.
- A failsafe value of 0 without a declared manufacturing default is filler and is not used.
- The optimal value of a question whose default is conditional is a real value: equal to NVAR in all 445 such questions (GB Z890 238, ASUS Z890 207).

### Suspected or unknown
- 0x08 (always 0x210), 0x28 (24-byte block at 0x48), 0x3C (records of 0x68 bytes with GUIDs and names), page +0x14, control +0x22 to +0x26: meaning unknown.
- 0x14 holds a GUID: `EC87D643-...` on older boards, `846BF389-3D34-43FA-9700-6A4B4A90A28F` from Z490 on. Probably names the Setup variable layout.
- Control types 9 and 0x16 point 4 bytes before a form set opcode. Purpose unknown.
- Form set `73463ADF-807E-4485-BF7D-F91EDF7A7F4E` has about 8,000 records on Z890 boards, but no unpacked module contains it.

## 2. Top-level tabs

### Proven
- **Aptio V:** AMITSE holds 32-byte records {GUID, u16 form id, 14 zero bytes}. The first run whose records are all real forms is the page list. A later run that contains `9204ECBE-1665-41D3-AEC7-3FC47B11D35D` is the display order and may name pages of other modules. *Proof:* on MB10-DS1 it gives the 7 tabs of the official manual in the same order, two of them (IntelRCSetup, Server Mgmt) from other modules. It also names two pages the manual does not show as tabs: `932D37B0-...` (PCI resource error) and `80E1202E-...` (recovery). These are left out by GUID.
- **Aptio IV:** one form set per tab. The order is that of the `$SPF` form set table. *Proof:* MAXIMUS VII IMPACT 3503 gives My Favorites, Extreme Tweaker, Main, Advanced, Monitor, Boot, Tool, Exit, the order of its manual. The GUID lists in AMITSE and Setup and the order of the form packages all give Main first and My Favorites last, so they are only fallbacks.

### Suspected or unknown
- Whether a tab can be switched off in code. ASRock Z97 OC Formula has a "Chipset" tab in all lists, but the manual's contents do not name it. No record field marks it.
- RAMPAGE IV EXTREME lists Exit before Tool; the manual of its sister board (RAMPAGE IV GENE) has Tool before Exit.
- MSI draws its own menu. A table {GUID, u32 form, u32 text id} exists in the X870 image (AMITSE 0x374AE8) and is not used yet. The tab list is therefore AMI's; the MSI packs place the menus by name.
- `EsaFull` (`A2DF5376-...`) was in none of the images.

## 3. Access level (control +0x1C)

### Proven
- **Bit 0 set = the item may be shown.** In the MB10-DS1 manual, all 341 matched rows with a record have bit 0 set (0x01: 201, 0x09: 126, 0x21: 8, 0x29: 6). Rows that our rules hide have the same values, so on stock images **hiding comes from the form's conditions, not from this field**.
- Bit 3 equals the form's "reset required" flag, bit 5 its "callback" flag. Bit 6 is set when the default is inside a condition. None of them is about access.

### Suspected or unknown
- 0x05 (bit 2) appears only on 34 items of one modified image; a public forum post calls it "User". Bit 4 was seen once each in two MSI images. 0x200, 0x400 and 0x800 are unknown.
- That bit 0 cleared hides an item is likely, but no screen of such an item was available.

## 4. Default values

Entry of an NVAR store: `NVAR`, u16 size, u24 next, u8 attributes (0x02 ASCII name, 0x04 GUID inline, 0x08 data only, 0x10 extended header, 0x80 valid), GUID index or GUID, name, data. The variable `StdDefaults` in `CEF5B9A3-476D-497F-9FDC-E98143E0422C` (copy in `9221315B-30BB-46B5-813E-1B1BF4712BD3`) holds a store of its own. Its GUID table grows down from the end of that inner store: entry i is at end - 16 * (i + 1). *Proof:* thousands of values per image equal those in setupdata and in the forms.

Order used: NVAR StdDefaults, platform files, setupdata, form default (also a conditional one, which form-engine evaluates), option flag, first option or minimum (tagged as inferred). All candidates are kept. "System Language" differs on every board: NVAR holds the letters "en" (28261), the form 0.

No image had `MfgDefaults` or platform default files, so these two are untested.

## 5. Gigabyte page table

Gigabyte does not show AMI's tabs. A table of 8-byte records {u16 code, a, b, c} builds its pages from items of AMI's forms. It is in AMITSE (X870 Tachyon 0x7AC60, X870 Elite 0x7A660, Z890 Tachyon 0x7CB30) or in CoolGUIDxe `3B87CD35-0D65-415E-8B35-0DDADA13F30E` (Z790 0x38490, Z490 0x31A40). Found by its structure, not by these offsets.

| Code | Meaning |
|---|---|
| 0 | page {page id, title, flag} |
| 0xFFF1 | item {form, prompt, c}. c = 0: every item with that prompt; prompt 0xFFFF: the whole form; c = n: n items from index b (0xFFFF = rest); c = 0xFFF5: place it here and leave it out of later ranges; c = 0xFFE0 to 0xFFE3: chosen by a driver at run time |
| 0xFFF2, 0xFFF3 | heading, blank line |
| 0xFFF4 | link {page, prompt, help} |
| 0xFFF6 | information row {0, label, placeholder} |
| 0xFFF7 | entry of the tab list |
| 0xFFF8 | action {id, prompt, help} |
| 0xFFF9, 0xFFFA, 0xFFFB | span {form, from, to}: both ends included, start excluded, end excluded |
| 0xFFFC | theme chooser |
| 0xFFFF | end |

Prompt numbers from 0xFE00 up are matched by text through a pointer list before the table, sometimes with 8 bytes of padding between them (X870 and B550: "AMD CBS", "AMD PBS", "AMD Overclocking"). Pages of other drivers on the named form are found by their title. An image with two setups has one table in each volume.

*How known:* the code that walks the table was read, not run. The result was not compared with a real screen.

**Run-time rows (X870 only).** For 24 rows a driver translates {form, prompt} for the installed processor: protocols `DF85B035-7A8B-4090-A9E7-C90649570462` (0xFFE0, AMD CBS), `C36F81B1-0DFE-4F33-AC9B-E2FBA791CBE7` (0xFFE1, AMD overclocking), `C36F81B1-0DFE-4F33-AC9B-2EFB7A91CBE7` (0xFFE2, AMD PBS), `8BC1A482-198A-4166-AB85-773413169309` (0xFFE3, PCI). AMITSE then sets the third field to 0, so the result means "every item with that prompt". There is one driver per topic and processor family (GbtCrbCbsRPL/PHX/KRK, GbtCrbAodRPL/PHX/KRK) and one each for PBS and PCI.

The translation is one function per driver: a chain of comparisons without loops or calls that ends in two stores. `gigabyte-map.ts` follows every branch once and notes the conditions, which gives the table the function was compiled from; no code is run, and any other instruction makes it give up. Example, CBS for Raphael and Granite Ridge: 2696: 9, A, B → 7004: 275, 277, 279; 2695: 8 → 7006: 31E; 2694: 6, 7 → 7001: 6E, 1C; 2693: 5 → 7007: 3E2; 2692: 3, 4, E → 701B: 250, 24E, 252; 2691: 2 → 7017: 1F1; 2690: 1 → 7021: 1D5. All tables of X870 Tachyon F10 agree with a reading of the disassembly by hand.

*Inferred:* the map names a form and a prompt but no form set. The one of the driver's processor family counts (from its CPUID constants). Only for the three PCI rows do several form sets fit; there the one that has all three as settings is taken (PciDynamicSetup). A row may be missing for a family, for example ECO Mode on Strix Point and Krackan Point.

Open: page 0x261A is titled "CPU Core Voltage Control" in the table, while the link to it says "Advanced CPU Settings".

## 6. Processor variants

AMD boards carry one AMD CBS and one overclocking form set per processor family. The family comes from the variable name (`AmdSetupRPL`, `PHX`, `STXKRK`; `AodSetupRpl` and so on), else from the module name (ZP, RN, RV, SSP on AM4), else from CPUID constants in compare and move instructions of the module.

*Proven:* on X870 Tachyon the names and the CPUIDs in the same modules agree (A60F and B40F, A70F, B20F and B60F). *Suspected:* which of two identical CBS copies (`CbsSetupDxe*`, `GbtCrbCbs*`) is the active one. AM4 group "RV" names no known CPUID, so it has no processor name.

AM4 images of 2020 can name every family in every module, through a common library. Then the module GUID decides, the same on all AM4 images: A5E369C8 Zen and Zen+, 3E7788CA Raven Ridge, Picasso and Dali, F27F4D0C Renoir and Cezanne, 8E38A88A Matisse and Vermeer.

AM4 images of 32 MB hold two complete setups, one volume for the first two groups and one for the last two. A processor uses the setup in the volume of its own CBS module (*suspected*).
The variable "Setup" of the two can differ in size, and each volume has its own `StdDefaults`: the one of the same volume and size counts.

The AM4 pages "AMD Overclocking" belong to the processors whose driver protocol their module waits for: 07D279A1 Raven Ridge, Picasso and Dali, A2702A3C Matisse and Vermeer, 55538D1E Renoir and Cezanne. The first Zen processors have none.

### Pages of other drivers

*Proven (code of eight images of all manufacturers):* the Setup form set holds a nameless link that is hidden while the variable `DynamicPageCount` is FFFFh. There AMITSE lists the form sets with class GUID `93039971-8545-4B04-B45E-32EB8326040E` that no page links to, under their own titles. It leaves out form sets that it names itself.

*Inferred:* `driver-pages.ts` does the same for AMD CBS, AMD PBS and AMD Overclocking only (rule `driver-page-at-the-place-for-driver-pages`). Pages of network, RAID and card drivers depend on devices and are not listed.

### Table of the AM4 overclocking driver

Records of 0x58 bytes: name "PcdVfr..." (64 bytes), +0x40 used, +0x48 offset in `AOD_SETUP` (8 bytes), +0x50 processor mask (4 bytes). The driver writes 1 at the offset when the record is used and the bit of the processor is set, else 0.
Bits: 2 Summit Ridge, 40h Pinnacle Ridge, 400h Raven Ridge, 4000h Picasso, 80000h Matisse, 100000h Renoir, 200000h Cezanne, 400000h Vermeer.

## 7. Forms of the EFI Framework (Aptio IV before UEFI 2.1 forms)
Seen in: ASUS Sabertooth 990FX 1604, M5A97, M5A99X EVO, F1A75-V PRO. Reader: `firmware-core/src/forms/ifr-framework.ts`.

### Proven (every row compared with the setupdata of the same image)
- Packages are `{u32 length, u16 type}`, type 2 texts and 3 forms. String table header: offsets of language and name, count, attributes, then the offsets.
- Form set opcode: class at +30, size of the variable at +34. All setup menus share one GUID and differ by class. Variable 0 is "Setup".
- Questions have no number: variable (chosen by opcodes 25h and 26h, which stay in force) and offset name them. One end-if closes a suppress and a gray-out that stand directly behind each other. Conditions are postfix.
- A comparison of a place with itself is always true: how ASUS hides rows for good.
- `$SPF` version 0102h has the same tables as 0200h.
