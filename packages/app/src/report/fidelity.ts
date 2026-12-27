import type { FirmwareIdentity, InterfaceInfo, InterfacePack } from '@aptio/contracts';

/** The three labels of plan 4.5, plus one for the right pack while it is still being built. */
export type ShownFidelity = 'verified' | 'family' | 'unfinished' | 'fallback';

export const FIDELITY: Record<ShownFidelity, { label: string; meaning: string }> = {
  verified: { label: 'Verified 1:1', meaning: 'This interface is finished, and captures of this exact board passed the pixel comparison.' },
  family: { label: 'Family match', meaning: 'This interface is finished and uses the pictures from this file. There are no captures of this exact board.' },
  unfinished: { label: 'In work, not checked', meaning: "The app has this board's kind of interface, but it is not finished and was not compared with a real board. The menus come from the file." },
  fallback: { label: "Not this board's interface", meaning: 'The app cannot show this interface yet. The menus are real and come from the file, but they are shown in the stock AMI look.' },
};

type PackFacts = Pick<InterfacePack, 'family' | 'finished' | 'verifiedBoards'>;

/**
 * Depends only on the pack that really draws. What the analysis claims in `interface.fidelity`
 * is ignored, because it cannot know which packs exist or whether they are finished.
 */
export function fidelityOf(pack: PackFacts, info: Pick<InterfaceInfo, 'family'>, identity: Pick<FirmwareIdentity, 'board'>): ShownFidelity {
  if (pack.family !== info.family) return 'fallback';
  if (!pack.finished) return 'unfinished';
  const board = identity.board.value?.trim().toLowerCase() ?? '';
  return board !== '' && pack.verifiedBoards.some((b) => b.trim().toLowerCase() === board) ? 'verified' : 'family';
}
