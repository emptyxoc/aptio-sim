# Licences

This project is under the MIT licence (`LICENSE`). Everything shipped with the app is under a permissive licence (MIT, ISC, BSD, Apache-2.0,
zlib and similar). All notices are in `packages/app/public/licences.txt`, written by `packages/app/tools/make-notices.ts`.
Layout numbers, colours and offsets in the packs and in `docs` were read from firmware files by own analysis. No firmware, pictures or fonts
of a vendor are in the repository.

## Shipped with the app

| Part | Licence | Where |
|---|---|---|
| [UEFITool](https://github.com/LongSoft/UEFITool) engine, commit 984316690e029bcfbfbcd0daa50b85989f73e0e4 | BSD-2-Clause | `packages/parser-wasm`, changed and compiled to WebAssembly |
| Parts bundled with that engine: LZMA SDK, zlib, Brotli, XZ Embedded, Tiano, Huffman tables and others | see `licences.txt` | the same |
| [IFRExtractor-RS](https://github.com/LongSoft/IFRExtractor-RS), commit b1b9b36c00e3209ff0b1d2a76f10cb17e339473d | BSD-2-Clause | the same |
| Rust crates in it: nom, sha256, sha2, hex and others | MIT or MIT/Apache-2.0 | the same |
| Emscripten 7.0.5 system libraries: musl; libc++ and compiler-rt | MIT; Apache-2.0 with LLVM exception | the same |
| canvaskit-wasm 0.42.0 (Skia) | BSD-3-Clause | `packages/renderer` |
| Libraries inside canvaskit.wasm: FreeType, HarfBuzz, ICU, libpng, libjpeg-turbo, libwebp, Wuffs, zlib | FreeType Licence, Old MIT, Unicode Licence, libpng, IJG and BSD-3-Clause, BSD-3-Clause, Apache-2.0, zlib | the same |
| EDK II, edk2-stable202411, `MdeModulePkg/Universal/Console/GraphicsConsoleDxe/LaffStd.c`: the 8x19 console font, Copyright (c) 2006 - 2008 Intel Corporation | BSD-2-Clause-Patent | copied as data into `packages/renderer/src/data/edk2-narrow-font.ts` |
| react, react-dom 19.3.1, scheduler 0.28.0, zustand 5.1.1 | MIT | `packages/app` |
| idb 8.0.4 | ISC | `packages/app` |
| fflate 0.8.4 | MIT | `packages/app`, `packages/firmware-core` |

- UEFITool's engine is built from `common/sources.cmake` without Qt, so the licences of its window program (Qt, QHexView) do not apply here.
- The libraries inside canvaskit.wasm were found by texts in the wasm file. One without any such text could be missing, and libwebp rests on
  format names only. Their notices come from the projects' current branches, not from the exact versions Skia uses.

## Used for facts only, no code copied

- [BIOSUtilities](https://github.com/platomav/BIOSUtilities) by Plato Mavropoulos (`ami_pfat_extract.py`), BSD-2-Clause Plus Patent: layout of AMI BIOS Guard (PFAT) files.
- UEFITool's format headers (`common/formats`), BSD-2-Clause: `$FID`, the AMI DMI store and capsules.
- UEFI-Editor and AsusBiosDiyStudio have no licence. A comparison of the source with both, and with BIOSUtilities and biosimage, found only the
  usual first lines of an HTML page and common CSS to be equal.

## Build and test tools, not shipped

- Vite, Vitest, TypeScript, Playwright, pngjs, fake-indexeddb: MIT or Apache-2.0. lightningcss: MPL-2.0.
- capstone 5.0.9 (disassembler, Python package), BSD: used for the analysis.
