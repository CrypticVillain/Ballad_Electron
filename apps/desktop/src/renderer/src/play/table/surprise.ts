import type { Ruleset } from '@/lib/rulesets';
import { activeToken, stepTurn } from './logic';
import type { TurnOrder } from './model';

/**
 * Play → surprise, as a fight starts (pure; tests in surprise.test.ts). The GM
 * marks who's surprised at Start Combat (TurnOrder). Under the 2024 rules a
 * surprised combatant rolls Initiative with Disadvantage; under the 2014
 * rules it can't move or act on its first turn, nor react until that turn
 * ends. The mark shows in the turn order (its words on it) until their first
 * turn ends: with Table Settings → Surprise At Start Of Combat, it goes then by
 * itself, and their Initiative is rolled with Disadvantage (2024); else the
 * GM rolls again and clears it by hand.
 */

/** The d20 for a combatant's Initiative: with Disadvantage if they're surprised under rules that give it (and the table applies them). */
export const initiativeDie = (rules: Pick<Ruleset, 'play'>, surprised: boolean, auto: boolean) => (surprised && auto && rules.play.surprise.edge === 'disadvantage' ? '2d20kl1' : 'd20');

/** What being surprised means here, in short (the turn order's mark, the chat). */
export const surpriseShort = (rules: Pick<Ruleset, 'play'>) =>
  rules.play.surprise.edge === 'disadvantage' ? 'Initiative with Disadvantage' : 'no move, action or reaction on their first turn';

/** Whose surprise ends with the turn now (theirs ends as it passes on). */
export function endSurprise(order: TurnOrder, tokenId: string | undefined): TurnOrder {
  if (!tokenId || !order.entries.some((e) => e.tokenId === tokenId && e.surprised)) return order;
  return { ...order, entries: order.entries.map((e) => (e.tokenId === tokenId ? { tokenId: e.tokenId, initiative: e.initiative } : e)) };
}

/** The next turn; the one whose turn ends is no longer surprised (with automation on). */
export const passTurn = (order: TurnOrder, auto: boolean): TurnOrder => stepTurn(auto ? endSurprise(order, activeToken(order)) : order, 1);

/** The table told who's surprised, as the fight starts. */
export const surpriseAnnouncement = (rules: Pick<Ruleset, 'play'>, names: string[], auto: boolean) =>
  names.length
    ? `Surprised: ${names.join(', ')} (${surpriseShort(rules)}${rules.play.surprise.edge === 'disadvantage' ? (auto ? ', rolled' : ': roll again by hand') : ''}).`
    : '';
