import type { PlayerCharacter } from '@/lib/model';
import { useVault } from '@/stores/vault';
import { rulesetOf, type Ruleset } from './index';

/**
 * now.ts — a character's rules outside React (a chat card, an action): their
 * campaign's if it's in this vault (Play's window has the campaign's), else
 * their own. In a component, use hooks.ts's useCharacterRuleset.
 */
export const characterRulesetNow = (pc: Pick<PlayerCharacter, 'worldId' | 'ruleset'>): Ruleset => rulesetOf({ worldId: pc.worldId, ruleset: pc.ruleset }, useVault.getState().vault.worlds);
