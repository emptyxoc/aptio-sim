import { createIfrTextExtractor, createUnpackEngine, toFirmwareModules } from '../../src/index.ts';
import type { UnpackStats } from '../../src/index.ts';

export type WorkerAnswer =
  | { ok: true; nodes: number; modules: string[]; sectionBytes: number; formTexts: number; stats: UnpackStats }
  | { ok: false; error: string };

self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  try {
    const engine = await createUnpackEngine();
    const result = engine.unpack(new Uint8Array(event.data));
    const modules = toFirmwareModules(result);
    const setup = modules.find((m) => m.guid === '899407D7-99FE-43D8-9A21-79EC328CAC21');
    const ifr = await createIfrTextExtractor();
    const formTexts = (setup?.sections ?? []).flatMap((s) => ifr.extract(s.data, { languages: ['en-US'] })).length;
    const answer: WorkerAnswer = {
      ok: true,
      nodes: result.nodes.length,
      modules: modules.map((m) => m.id),
      sectionBytes: modules.reduce((sum, m) => sum + m.sections.reduce((n, s) => n + s.data.length, 0), 0),
      formTexts,
      stats: result.stats,
    };
    result.dispose();
    self.postMessage(answer);
  } catch (error) {
    self.postMessage({ ok: false, error: String((error as Error).stack ?? error) } satisfies WorkerAnswer);
  }
};
