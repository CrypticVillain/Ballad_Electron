import { useCallback } from 'react';
import { useWorld } from '@/lib/hooks';
import type { PlayerCharacter } from '@/lib/model';
import { useVault } from '@/stores/vault';
import { useJoinedCampaigns } from '@/tabletop/members/campaigns';
import { rulesetOf, type Ruleset } from './index';

export { characterRulesetNow } from './now';

/**
 * hooks.ts — the ruleset a screen plays by (lib/rulesets): the open
 * campaign's, or a character's (its campaign's, whether the campaign is in
 * this vault or another account's that you've joined; else its own).
 */

/** The open campaign's rules (Tabletop's GM screens, Play's window). Outside a campaign: the default ruleset's. */
export function useCampaignRuleset(): Ruleset {
  return rulesetOf(useWorld() ?? null);
}

/** A character's rules: their campaign's while they're in one, else their own. */
export function useCharacterRuleset(pc: Pick<PlayerCharacter, 'worldId' | 'ruleset'> | null | undefined): Ruleset {
  const world = useVault((s) => (pc?.worldId ? s.vault.worlds[pc.worldId] : undefined));
  const joined = useJoinedCampaigns();
  const lookup = useCallback((id: string) => (world?.id === id ? world : joined.find((c) => c.worldId === id)), [world, joined]);
  return pc ? rulesetOf({ worldId: pc.worldId, ruleset: pc.ruleset }, lookup) : rulesetOf(null);
}

