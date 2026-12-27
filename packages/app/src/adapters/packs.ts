import type { FirmwareModel, InterfacePack } from '@aptio/contracts';
import { choosePack as best, PACKS } from '@aptio/interface-packs';

export const allPacks = (): InterfacePack[] => PACKS;

/** The pack for this firmware, or the one the user picked. */
export function choosePack(model: FirmwareModel, chosenId: string | null): InterfacePack {
  return PACKS.find((p) => p.id === chosenId) ?? best(model.interface, model.identity);
}