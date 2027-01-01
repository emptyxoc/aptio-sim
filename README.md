# aptio-sim

**Open a mainboard's BIOS file and use its setup utility in your browser.**

[![Check and publish](https://github.com/emptyxoc/aptio-sim/actions/workflows/pages.yml/badge.svg)](https://github.com/emptyxoc/aptio-sim/actions/workflows/pages.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

### ▶ [Open the app](https://emptyxoc.github.io/aptio-sim/)

Runs entirely in the browser, with no installation. Load a BIOS image as provided by the board's manufacturer: aptio-sim extracts the setup
menus, options, default values and graphics from the firmware and rebuilds the setup utility as an interactive simulation, with full keyboard
and mouse control.

![The start page of the app, where a BIOS file is chosen](docs/images/start.png)

## What it does

- **Reads the interface from the file.** Menus, help texts, defaults and, where the BIOS has them, pictures and colours come from the
  firmware you open.
- **Behaves like a setup utility.** Change options, see fields appear and disappear, search, load defaults, save and exit.
- **Simulates the hardware.** Choose a processor, memory, drives and fans, and the pages that show them follow.
- **Keeps profiles.** Save sets of changed settings in the browser and load them again.
- **Shows where things come from.** A report lists what was found in the file, and values can be traced to their source.
- **Works offline** after the first visit.

## Which boards

Boards with **AMI Aptio IV or V**, roughly from the DDR3 era to today, and some older ones with **AMIBIOS 8**. Tested so far:

| Manufacturer | Files | Intel chipsets | AMD chipsets |
|---|---|---|---|
| ASUS | 71 | X48, X58, P67, Z68, H61, B75, Z77, X79, H81, B85, Q87, Z87, Z97, X99, H110, B150, Z170, B250, Z270, X299, Z370, Z390, H410, Z490, B560, Z590, B660, Z690, B760, Z790, Z890, C612 | 760G, 970, 990X, 990FX, A75, A85X, A88X, AM1, A320, X370, B450, X470, B550, X570, A620, X670E, B850, X870E, X399, WRX80 |
| Gigabyte | 74 | Z68, H61, B75, Z77, X79, H81, B85, H87, Q87, Z87, H97, Z97, X99, H110, B150, H170, Z170, B250, H270, Z270, X299, H310, B360, H370, Z370, Z390, H410, B460, Z490, H510, B560, Z590, H610, B660, B760, Z790, B860, Z890 | 970, 990X, 990FX, A55, A88X, A320, B350, X370, B550, B650, X670E, B850, X870, X399, TRX40, TRX50 |
| MSI | 90 | B75, Z77, H81, B85, Z87, Z97, X99, H110, B150, H170, Z170, B250, Z270, Z370, Z390, B460, Z490, B560, Z590, B660, Z690, B760, Z790, Z890 | 970, 990FX, A88X, AM1, B350, X370, B450, B550, X570, B650, X670E, X870, X399 |
| ASRock | 63 | P67, Z68, B75, Z77, X79, H81, B85, Z87, Z97, X99, H110, Z170, B250, Z270, X299, Z370, B360, H370, Z390, B460, H470, Z490, B560, Z590, H610, B660, Z690, B760, Z790, B860, Z890, W790, C612 | 970, 990FX, A75, A88X, X300, A320, B450, X470, A520, B550, X570, A620, B650, B650E, X670E, B850, X870, X870E, X399, TRX40, EPYC (SP3) |
| EVGA | 2 | X299, Z590 | |
| ECS | 1 | Z77 | |

A few boards with a soldered Atom, Celeron or AMD E-series processor are among them too.
The **[full list with each board and BIOS version](docs/tested-boards.md)** has 301 files.

"Tested" means that the file opens and all pages its main menus reach are drawn. It does not mean that every board looks
exactly right or that full functionality is guaranteed. Some example boards that were tested more in-depth:

- ASUS: Rampage III Extreme, Rampage IV Black Edition, P8Z77-V, Maximus VII Impact, Maximus XI Gene
- Gigabyte: Z77X-UD5H, MB10-DS1
- MSI: Z87-G45 Gaming
- ASRock: X99 Extreme4, Z170 OC Formula, X299 Taichi

Other boards of these generations have a good chance to work, as the interface is read from the file. Where a board has no graphical
setup of a known manufacturer, AMI's classic blue plain text setup is drawn.

**Good to know**

- Open the "Hardware" tab on the top right to edit simulated hardware or to choose from a variety of presets.
- "Show hidden items" at the top also shows menus and options that are in the BIOS file but that the setup normally hides, for example
  because the manufacturer switched them off or because they are for another processor.
- Temperatures, voltages and the installed hardware are simulated, and don't neccesarily respond to changes made in the BIOS (e.g. fan speed).
- It cannot change or flash a BIOS. Your file is only read.
- Award, Phoenix and Insyde BIOS files are not supported.
- It needs a desktop browser window at least 1100 pixels wide. It works in Chrome, Edge and other Chromium browsers, and in Firefox.

## Privacy

The file is read inside your browser and is **not uploaded**. The app loads only its own files and has no tracking. The analysis of
opened files is kept in your browser so you can open them again; you can switch that off or delete everything in the settings.

## Build from source and run locally

If you want to change the code, try a version of your own or host the app yourself, you can build it from source. You need
[Git](https://git-scm.com) and [Node.js](https://nodejs.org) 24 or newer; everything else is installed into the project folder.

```sh
git clone https://github.com/emptyxoc/aptio-sim.git
cd aptio-sim
npm ci
npm run build
npm run preview
```

- `npm ci` installs the packages the app is built with.
- `npm run build` creates the finished app in `packages/app/dist`.
- `npm run preview` serves it at http://localhost:5179, only on your own computer. Stop it with Ctrl+C.

UEFITool and IFRExtractor-RS are included ready-built as WebAssembly, so no C++ or Rust compiler is needed. To host the app, copy the
contents of `packages/app/dist` to any web server; it also works in a subfolder. Use HTTPS, or browsers won't store it for offline use.

After changing the code or pulling a newer version, run `npm ci` and `npm run build` again.

## How it works

1. **Unpack.** UEFITool's engine, compiled to WebAssembly, splits the image into its modules.
2. **Read.** The forms, texts, defaults and the manufacturer's menu and layout data are decoded. The firmware is treated as untrusted input
   and is not run. One exception: small colour and size functions of Gigabyte themes are stepped through by a limited interpreter.
3. **Simulate.** A form engine evaluates conditions and keeps the settings; a virtual computer supplies the hardware values.
4. **Draw.** An interface pack for the board's family draws the screen with CanvasKit.

| Package | Task |
|---|---|
| `app` | The web app around the picture |
| `parser-wasm` | UEFITool and IFRExtractor-RS as WebAssembly |
| `firmware-core` | Containers, identification, forms, AMI data, AMIBIOS 8 |
| `interface-assets` | Pictures, fonts and layouts inside a BIOS |
| `form-engine` | Settings, conditions, defaults |
| `hardware-sim`, `bindings` | The virtual computer, and which row shows which of its values |
| `renderer`, `interface-packs` | Drawing, and the look of each manufacturer |
| `fidelity-lab`, `test-corpus` | Comparing pictures, and the list of test files |
| `contracts` | Types shared by all |

Notes on the file formats and on each interface are in [docs](docs), for example
[AMI's menu data](docs/ami-data-format.md), [AMIBIOS 8](docs/amibios8.md) and the [list of tested boards](docs/tested-boards.md).

## Q: Is this an emulator?

No. An emulator reproduces the underlying hardware environment sufficiently to execute the original BIOS firmware. aptio-sim does not boot or run the BIOS. 
Instead, it parses the firmware image to extract setup-related data, including menus, text, default values, images and layout definitions, 
then reconstructs the setup utility using its own implementation.

**Why not emulate it?** A BIOS only gets as far as its setup utility after it has started the processor, memory, chipset and many other parts
of the board. All of these would have to be imitated accurately, for every single board. Reading the file is much simpler, works for many
boards at once and is quick enough for a browser.

**What does that mean for you?** The menus, labels and configuration options originate from the actual firmware, but behavior that normally 
depends on firmware execution or live hardware state must be reproduced separately. As a result, hardware readings are simulated, 
some screens/features may be unavailable and certain visual or behavioral details may differ from the original. 
The "Origins" tab indicates whether each item was extracted from the firmware image, measured, inferred or simulated.

## Development

```sh
npm run dev
npm run typecheck
npm test
```

`npm run dev` serves the app at http://localhost:5178 and shows changes to the code at once. On Windows, `Start aptio-sim.cmd`
does the same with a double-click and opens the browser, after `npm ci`.

Tests that need real firmware are skipped without it. To use your own files, put a `local-paths.json` in the main folder; the ids are
in [local-images.ts](packages/test-corpus/src/local-images.ts):

```json
{ "images": { "asus-r4e-4901": "D:\\bios\\Rampage-IV-Extreme-ASUS-4901.CAP" } }
```

The browser tests need Chromium: `npx playwright install chromium`.

## Report a problem

Please [open an issue](https://github.com/emptyxoc/aptio-sim/issues) with the board, the BIOS version and what looks wrong. A photo
of the real screen helps most. Please link to the manufacturer's download page instead of attaching a BIOS file.

## Licence

The code of this project is under the [MIT licence](LICENSE). Parts by others keep their own:

| Part | Licence |
|---|---|
| [UEFITool](https://github.com/LongSoft/UEFITool), changed and compiled to WebAssembly | BSD-2-Clause |
| [IFRExtractor-RS](https://github.com/LongSoft/IFRExtractor-RS), changed and compiled to WebAssembly | BSD-2-Clause |
| Console font of [EDK II](https://github.com/tianocore/edk2) | BSD-2-Clause-Patent |
| [CanvasKit](https://skia.org) (Skia) | BSD-3-Clause |
| React, Zustand, idb, fflate | MIT, ISC |

All notices are in [licences.txt](packages/app/public/licences.txt); [docs/licences.md](docs/licences.md) says where each part is used.
Thanks to the authors of these projects, and to Plato Mavropoulos, whose BIOSUtilities document AMI's BIOS Guard files.

This is an unofficial project, not connected to AMI or any board manufacturer. Names and trademarks belong to their owners, and so do
firmware files and everything the app reads from them. No firmware is included here.
