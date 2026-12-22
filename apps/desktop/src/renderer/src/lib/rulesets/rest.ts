import type { PlayerCharacter } from '@/lib/model';
import { longRest } from '@/lib/tabletop';
import { exhaustionAfterLongRest, exhaustionLevel } from './conditions';
import type { Ruleset } from './types';

/**
 * rest.ts — a long rest by a character's rules (pure; tests in
 * conditions.test.ts): lib/tabletop's longRest (hit points, slots, uses,
 * death saves), then the edition's hit dice (2014: up to half back; 2024:
 * all back) and one level of exhaustion off (both). At 0 hit points a long
 * rest can't start (both editions): null.
 */
export function longRestBy(rules: Ruleset, pc: PlayerCharacter): Partial<PlayerCharacter> | null {
  if (pc.hp.current <= 0) return null;
  const rested: Partial<PlayerCharacter> = { ...longRest(pc), hitDiceUsed: rules.play.hitDiceAfterLongRest(pc) };
  return exhaustionLevel(pc, rules.exhaustion.max) > 0 ? { ...rested, ...exhaustionAfterLongRest(rules, pc) } : rested;
}

/** Why a long rest didn't happen. */
export const NO_LONG_REST = 'A long rest needs at least 1 hit point to start. Heal first.';
