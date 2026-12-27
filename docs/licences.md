
## packages/parser-wasm (compiled into packages/parser-wasm/wasm)
- UEFITool engine, commit 984316690e029bcfbfbcd0daa50b85989f73e0e4: BSD-2-Clause (`third_party/UEFITool/LICENSE.md`). Its bundled parts (LZMA SDK, zlib, Brotli, XZ Embedded, Tiano, Huffman tables and others) are listed with their notices in `third_party/UEFITool/THIRD-PARTY-LICENSES.txt`.
- IFRExtractor-RS, commit b1b9b36c00e3209ff0b1d2a76f10cb17e339473d: BSD-2-Clause (`third_party/IFRExtractor-RS/LICENSE`). Rust crates in it: see `Cargo.lock`; nom, sha256, sha2 and hex are MIT or MIT/Apache-2.0.
- Emscripten 7.0.5 system libraries: musl (MIT), libc++ and compiler-rt (Apache-2.0 with LLVM exception).
- These notices must be shipped with the built app (BSD-2-Clause, second condition).

## packages/firmware-core, containers and identification
- fflate (ZIP inflate): MIT.
- BIOSUtilities by Plato Mavropoulos (`ami_pfat_extract.py`): BSD-2-Clause Plus Patent. Facts about the AMI BIOS Guard (PFAT) file layout only, no code copied.
- UEFITool format notes and headers (`third_party/UEFITool/common/formats`): BSD-2-Clause. Facts about `$FID`, the AMI DMI store and capsules only, no code copied.

## packages/firmware-core, AMI data (analysis tool only)
- capstone 5.0.9 (disassembler, Python package): BSD. Used offline to read how the Gigabyte page table is walked. Not shipped, no code copied.

## packages/renderer
- canvaskit-wasm 0.42.0 (Skia): BSD-3-Clause, `node_modules/canvaskit-wasm/LICENSE`. Shipped with the app, so the notice must be shipped too. That file names Skia only; whether libraries compiled into the wasm need notices of their own is not checked.
- EDK II, edk2-stable202411, `MdeModulePkg/Universal/Console/GraphicsConsoleDxe/LaffStd.c`: BSD-2-Clause-Patent, Copyright (c) 2006 - 2008 Intel Corporation. The 8x19 console font is copied as data into `packages/renderer/src/data/edk2-narrow-font.ts`; shipped.

## packages/app (25 Dec 2026)
- react, react-dom 19.3.1 and scheduler 0.28.0: MIT. zustand 5.1.1: MIT. idb 8.0.4: ISC. fflate 0.8.4: MIT. Shipped; notices come from their packages.
- Libraries inside canvaskit.wasm 0.42.0: FreeType (FreeType Licence), HarfBuzz (Old MIT), ICU (Unicode Licence), libpng, libjpeg-turbo (IJG and BSD-3-Clause), libwebp (BSD-3-Clause), Wuffs (Apache-2.0), zlib. Found by texts inside the wasm file, so a library without any such text could be missing. libwebp rests on format names only and is less certain. Notices were taken from the projects' own repositories (current branch, not the exact version Skia uses) and are kept in `third_party/canvaskit-parts`.
- All of these are in `packages/app/public/licences.txt`, written by `packages/app/tools/make-notices.ts`.

## Review before publishing (27 Dec 2026)
- This project: MIT (`LICENSE`). Everything shipped is under a permissive licence (MIT, ISC, BSD, Apache-2.0, zlib and similar), which MIT code may be combined with.
- Added to `licences.txt`: the notice of the EDK II console font, which was missing. Removed: Qt (LGPL) and QHexView, which belong to
  UEFITool's window program. The engine here is built from `common/sources.cmake` without Qt.
- Build and test tools, not shipped: Vite, Vitest, TypeScript, Playwright, pngjs, fake-indexeddb (MIT or Apache-2.0), lightningcss (MPL-2.0).
- UEFI-Editor and AsusBiosDiyStudio have no licence. Runs of 14 equal code tokens were searched between this source and theirs, and also
  BIOSUtilities and biosimage: only the usual first lines of an HTML page and common CSS were equal.
- Layout numbers, colours and offsets noted in the packs and in `docs` were read from firmware files by own analysis. No firmware,
  pictures or fonts of a vendor are in the repository.
