import { SRD_52_CREDIT } from '@/lib/compendium/credit';
import { SRD_51 } from './srd51';
import { CONDITION_EFFECTS_2024, CONDITION_TEXT_2024, CONDITIONS_2024, ENCOUNTERS_2024, EXHAUSTION_2024, PLAY_2024 } from './srd52/rules';
import { BACKGROUNDS_2024, FEATS_2024, originCreation, SPECIES_2024 } from './srd52/origins';
import type { Ruleset, RulesetHook } from './types';

/**
 * srd52.ts — the 2024 rules (SRD 5.2, CC-BY-4.0). Its character origins
 * (species, backgrounds, feats, the creator) are srd52/origins.ts; every hook
 * still on FALLBACKS borrows the 2014 rules' behavior (SRD_51) until its
 * builder fills it. Each hook a
 * builder fills comes off FALLBACKS (lib/rulesets/rulesets.test.ts checks
 * the list against what's still borrowed).
 *
 * To fill a hook, replace its line below with the 2024 version (data in a
 * JSON or module of its own under lib/rulesets/srd52/, made by a script in
 * apps/desktop/scripts like srd-classes.mjs; the Library's 'srd-2024' records
 * in lib/library are a source for the words). See index.ts for the list.
 */

/** The hooks still borrowed from the 2014 rules. Take a hook off when it's filled. */
export const FALLBACKS: readonly RulesetHook[] = ['classes', 'features', 'proficiency', 'spellcasting', 'multiclass'];

export const SRD_52: Ruleset = {
  ...SRD_51,
  id: 'srd-5.2',
  name: '5e 2024 Rules (SRD 5.2)',
  short: '5e 2024',
  sources: ['srd-2024'],
  credit: SRD_52_CREDIT,
  fallbacks: FALLBACKS,

  // ── Content ── TODO(2024): the SRD 5.2's
  classes: SRD_51.classes, //        12 classes, levels 1-20 (Weapon Mastery, new spell tables), one subclass each
  species: SPECIES_2024, //          srd52/origins.ts: no ability bonuses; size, speed, traits with uses, lineages and their spells
  backgrounds: BACKGROUNDS_2024, //   Acolyte, Criminal, Sage, Soldier: three abilities, an Origin feat, two skills, a tool, gear or 50 GP
  feats: FEATS_2024, //              Origin, General, Fighting Style and Epic Boon feats (featAllowed, takeFeat)
  features: SRD_51.features, //      rebuilt from the above
  primaryAbility: SRD_51.primaryAbility,
  // The conditions and the rules of play (srd52/rules.ts): 2024 Exhaustion (-2 per level to d20 tests, -5 ft speed per level; 6 kills).
  conditions: CONDITIONS_2024,
  conditionText: CONDITION_TEXT_2024,
  conditionEffects: CONDITION_EFFECTS_2024,
  exhaustion: EXHAUSTION_2024,

  // ── Rules ── TODO(2024): each of these against the 2024 tables
  classOf: SRD_51.classOf,
  featuresAt: SRD_51.featuresAt,
  toFeature: SRD_51.toFeature,
  featureOwner: SRD_51.featureOwner,
  refreshFeatures: SRD_51.refreshFeatures,
  proficiencyBonus: SRD_51.proficiencyBonus,
  isPactCaster: SRD_51.isPactCaster,
  slotsAt: SRD_51.slotsAt,
  pactAt: SRD_51.pactAt,
  spellCounts: SRD_51.spellCounts, // 2024: every caster prepares from a fixed table (no ability modifier)
  multiclass: SRD_51.multiclass,
  // Class, background (ability increases and Origin feat), species, abilities; class data read through the ruleset.
  creation: originCreation(() => SRD_52),
  encounters: ENCOUNTERS_2024, //     the SRD 5.2's XP budgets (lib/encounterMath)
  play: PLAY_2024, //                Heroic Inspiration, rests, Unarmed Strike, Weapon Mastery
};
