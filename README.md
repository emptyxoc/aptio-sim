# aptio-sim

Opens the BIOS file of a mainboard in the browser and shows that board's own setup utility, with its menus, options and
default settings. You can move through it with keyboard and mouse without touching a real computer.

- Works with files based on AMI Aptio (roughly DDR3 boards and newer) and with some older AMIBIOS 8 files.
- Interfaces of ASUS, Gigabyte, MSI, ASRock, EVGA and ECS boards, and AMI's plain text setup.
- Menus and pictures are read from the file you open. No firmware is included here; get it from the maker of your board.
- Everything happens in your browser. The file is not uploaded, and the app makes no requests except for its own files.

Not every board looks right yet, and only some were compared with a real screen; the app says so where it applies.
Temperatures, voltages and the installed hardware are simulated. It cannot change or flash a BIOS.

## Start it
Needs [Node.js](https://nodejs.org) 24 or newer.

    npm ci
    npm run dev

Then open http://localhost:5178. On Windows, `Start aptio-sim.cmd` does the same after `npm ci`.

## Work on it

    npm run typecheck
    npm test
    npm run build

Many tests need real firmware files and are skipped without them. To use your own, put a file `local-paths.json` in this folder:

    { "images": { "asus-r4e-4901": "D:\\bios\\Rampage-IV-Extreme-ASUS-4901.CAP" } }

The ids are in `packages/test-corpus/src/local-images.ts`. Notes on the file formats and interfaces are in `docs`.
The browser tests need Chromium: `npx playwright install chromium`.

## Licence
The code of this project is under the [MIT licence](LICENSE). Parts by others keep their own licences, among them UEFITool and
IFRExtractor-RS (BSD-2-Clause, changed and compiled to WebAssembly), a console font from EDK II (BSD-2-Clause-Patent) and
CanvasKit (BSD-3-Clause). Their full notices are in [licences.txt](packages/app/public/licences.txt); where each is used is in
[docs/licences.md](docs/licences.md).

Unofficial project, not connected to AMI or any board maker. Names and trademarks belong to their owners, and so do the firmware
files and everything the app reads from them.
