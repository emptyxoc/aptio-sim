import type { PackView } from '@aptio/contracts';
import { choosePack } from '../../src/index.ts';
import { loadModel } from '../asus/drive.ts';
import { drive } from '../shared/drive.ts';

export async function look(id: string, ck: unknown): Promise<{ pack: string; tabs: string; version: string | undefined; rows: string[] }> {
  const model = await loadModel(id);
  const pack = choosePack(model.interface, model.identity);
  const d = drive<PackView>(model, pack, ck);
  try {
    const regions = d.view.regions();
    const label = (role: string): string[] => regions.filter((r) => r.role === role).map((r) => r.label ?? '');
    return { pack: pack.id, tabs: label('tab').join('|'), version: regions.find((r) => r.id === 'version')?.label, rows: [...label('row'), ...label('value')] };
  } finally { d.dispose(); }
}
