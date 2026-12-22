import type { PlayerCharacter } from '@/lib/model';
import { longRest, shortRest } from '@/lib/tabletop';
import { exhaustionAfterLongRest, exhaustionLevel, withExhaustion } from './conditions';
import type { Ruleset } from './types';

/**
 * rest.ts — rests by a character's rules (pure; tests in conditions.test.ts
 * and levelUp.test.ts). A long rest: lib/tabletop's longRest (hit points,
 * slots, uses, death saves), then the edition's hit dice (2014: up to half
 * back; 2024: all back), one level of exhaustion off (both), and a 2024
 * human's Heroic Inspiration (Resourceful); either rest ends Rage. At 0 hit points a long rest
 * can't start (both editions): null. A short rest: lib/tabletop's shortRest
 * (uses that come back on one), and a 2024 ranger's Tireless takes a level
 * of exhaustion off.
 */
/**
 * `auto`: Table Settings → Apply Rules Automatically. Off, a rest is only the rest itself (hit points, hit dice,
 * slots, uses, exhaustion); what features would add to it (Rage ending, Resourceful's Heroic Inspiration, Tireless)
 * is left for the player to do by hand.
 */
export function longRestBy(rules: Ruleset, pc: PlayerCharacter, auto = true): Partial<PlayerCharacter> | null {
  if (pc.hp.current <= 0) return null;
  // Rage lasts minutes at most: a rest ends it.
  const rested: Partial<PlayerCharacter> = { ...longRest(pc), hitDiceUsed: rules.play.hitDiceAfterLongRest(pc), ...(auto && pc.raging ? { raging: false } : {}) };
  const resourceful = auto && rules.feats.length > 0 && (pc.traits ?? []).some((t) => t.name === 'Resourceful') ? { inspiration: true } : {};
  return exhaustionLevel(pc, rules.exhaustion.max) > 0 ? { ...rested, ...resourceful, ...exhaustionAfterLongRest(rules, pc) } : { ...rested, ...resourceful };
}

/** A short rest: uses back; Tireless (2024 ranger, level 10) takes one level of exhaustion off. */
export function shortRestBy(rules: Ruleset, pc: PlayerCharacter, auto = true): Partial<PlayerCharacter> {
  const rested: Partial<PlayerCharacter> = { ...shortRest(pc), ...(auto && pc.raging ? { raging: false } : {}) };
  const level = exhaustionLevel(pc, rules.exhaustion.max);
  const tireless = auto && rules.feats.length > 0 && (pc.traits ?? []).some((t) => t.name === 'Tireless');
  return tireless && level > 0 ? { ...rested, ...withExhaustion(pc, level - 1, rules.exhaustion.max) } : rested;
}

/** Why a long rest didn't happen. */
export const NO_LONG_REST = 'A long rest needs at least 1 hit point to start. Heal first.';
