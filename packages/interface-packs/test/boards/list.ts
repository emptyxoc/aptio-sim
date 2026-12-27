// Prints the lines for the tables of the tests: node packages/interface-packs/test/boards/list.ts <id> ...
import { loadCanvasKit } from '@aptio/renderer';
import { look } from './look.ts';

const ck = await loadCanvasKit();
for (const id of process.argv.slice(2)) {
  try {
    const b = await look(id, ck);
    console.log(JSON.stringify([id, b.pack, b.tabs, b.version]));
  } catch (e) { console.log(id, String(e).slice(0, 120)); }
}
