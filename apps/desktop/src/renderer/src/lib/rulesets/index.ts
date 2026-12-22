import type { PlayerCharacter, World } from '@/lib/model';
import { asRulesetId, DEFAULT_RULESET, LEGACY_RULESET, RULESET_IDS, type RulesetId } from './ids';
import { SRD_51 } from './srd51';
import { SRD_52 } from './srd52';
import type { Ruleset } from './types';

/**
 * rulesets — the game rules a campaign (and a character) plays by. Every part
 * of the app whose answer depends on the edition reads it through a `Ruleset`
 * (types.ts): its classes (with their level tables), species, backgrounds,
 * feats, conditions, and the rules that differ (spell slots and the multiclass
 * caster level, Pact Magic, spells known and prepared, proficiency, encounter
 * difficulty, the character creator's steps and where ability bonuses come
 * from). Pure; tests in rulesets.test.ts.
 *
 *   'srd-5.2'  5e 2024 Rules (SRD 5.2), the default for anything new
 *              (srd52.ts): every hook its own (srd52/): classes, features,
 *              spellcasting, multiclassing, origins, conditions, encounters, play.
 *   'srd-5.1'  5e 2014 Rules (SRD 5.1), what Ballad has always played (srd51.ts,
 *              wrapping lib/compendium). Everything made before rulesets is under it.
 *
 * Which applies
 *   A campaign's is `world.tabletop.ruleset`, picked in New Campaign and its
 *   settings. A character's is its campaign's while it's in one (and that
 *   campaign is known here), else its own `ruleset`, set when it's made.
 *   `rulesetOf` works it out for either; a value that isn't a ruleset (unset,
 *   or the free text campaigns had before, "5e") is LEGACY_RULESET, so an old
 *   vault never breaks. New things are stamped with DEFAULT_RULESET when made.
 *
 * For the 2024 builders: the hooks to fill in srd52.ts, one per builder if you
 * like (RulesetHook names; take each off srd52's FALLBACKS when it's done):
 *   classes       classes, with all 20 levels; classOf, featuresAt, toFeature
 *                 (uses and dice: Rage, Second Wind, Weapon Mastery…),
 *                 featureOwner, refreshFeatures, primaryAbility
 *   species       species (2024: no ability bonuses; size and speed, traits)
 *   backgrounds   backgrounds (ability choices, Origin feat, skills, tool, gear)
 *   feats         feats, by category
 *   features      every feature and trait, for Add Feature (rebuilt from the above)
 *   conditions    conditions, conditionText, conditionEffects and exhaustion
 *                 (done: srd52/rules.ts; what they do: conditions.ts)
 *   proficiency   proficiencyBonus (unchanged in 2024: keep it)
 *   spellcasting  isPactCaster, slotsAt, pactAt, spellCounts (2024's prepared-spell tables)
 *   multiclass    the multiclass rules (multiclass.*)
 *   creation      the creator (creation.*): steps in 2024's order, abilityBonuses:
 *                 'background', buildCharacter and srdBuild with the 2024 data
 *   encounters    encounter difficulty (done: the SRD 5.2's budgets; the 2014
 *                 rules' thresholds and multipliers are srd51/encounters.ts)
 *   play          rests, crits, death saves, (Heroic) Inspiration, surprise,
 *                 combat actions, Weapon Mastery (done: srd5x/rules.ts;
 *                 a character's mastered weapons: mastery.ts)
 * Filled: species, backgrounds, feats and creation (srd52/origins.ts). The
 * first-run sample (lib/seedSections.ts) plays by 'srd-5.2'; the demo game
 * (play/demo.ts) stays on 'srd-5.1'.
 */

export { asRulesetId, DEFAULT_RULESET, isRulesetId, LEGACY_RULESET, RULESET_IDS, type RulesetId } from './ids';
export type { CasterKind, ConditionEffect, CreationRules, CreationStep, D20Test, EncounterRules, ExhaustionRules, Feat, FeatureEntry, MasteryProperty, MulticlassRules, PlayRules, RollEdge, Ruleset, RulesetHook, WeaponMasteryRules, Invocation, PactBoon } from './types';
export { MASTERY_PROPERTIES } from './types';

export const RULESETS: Readonly<Record<RulesetId, Ruleset>> = { 'srd-5.2': SRD_52, 'srd-5.1': SRD_51 };

/** Every ruleset, newest first. */
export const RULESET_LIST: readonly Ruleset[] = RULESET_IDS.map((id) => RULESETS[id]);

/** A ruleset by id; anything else (unset, "5e") is LEGACY_RULESET's. */
export const getRuleset = (id: unknown): Ruleset => RULESETS[asRulesetId(id)];

/** The options for a ruleset dropdown: each one's full name. */
export const rulesetOptions = () => RULESET_LIST.map((r) => ({ value: r.id, label: r.name }));

type CampaignLike = Pick<World, 'section'> & { id?: string; tabletop?: { ruleset?: unknown } | null };
type CharacterLike = Pick<PlayerCharacter, 'worldId'> & { ruleset?: unknown };
/** Where to find a character's campaign: the vault's worlds, or a lookup (another account's campaign, from the table). */
export type Campaigns = Readonly<Record<string, { tabletop?: { ruleset?: unknown } | null } | undefined>> | ((worldId: string) => { tabletop?: { ruleset?: unknown } | null } | { ruleset?: unknown } | undefined);

const isCharacter = (target: CampaignLike | CharacterLike): target is CharacterLike => 'worldId' in target && !('section' in target);

/** A campaign's ruleset, from its record (or a table listing of it: `{ ruleset }`). */
export function campaignRulesetId(world: { tabletop?: { ruleset?: unknown } | null } | { ruleset?: unknown } | null | undefined): RulesetId {
  if (!world) return LEGACY_RULESET;
  return asRulesetId('tabletop' in world ? world.tabletop?.ruleset : (world as { ruleset?: unknown }).ruleset);
}

/**
 * The ruleset that applies to a campaign or a character: a campaign's own; a
 * character's campaign's, if they're in one that `campaigns` knows, else the
 * character's own. Never throws: what isn't a ruleset is LEGACY_RULESET.
 * Nothing at all (a campaign or character not made yet) is DEFAULT_RULESET.
 */
export function rulesetIdOf(target: CampaignLike | CharacterLike | null | undefined, campaigns?: Campaigns): RulesetId {
  if (!target) return DEFAULT_RULESET;
  if (!isCharacter(target)) return campaignRulesetId(target);
  const campaign = target.worldId && campaigns ? (typeof campaigns === 'function' ? campaigns(target.worldId) : campaigns[target.worldId]) : undefined;
  return campaign ? campaignRulesetId(campaign) : asRulesetId(target.ruleset);
}

/** The Ruleset itself for a campaign or character (rulesetIdOf). */
export const rulesetOf = (target: CampaignLike | CharacterLike | null | undefined, campaigns?: Campaigns): Ruleset => RULESETS[rulesetIdOf(target, campaigns)];
