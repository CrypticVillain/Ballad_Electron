import { SRD_52_CREDIT } from '@/lib/compendium/credit';
import { SRD_51 } from './srd51';
import { CONDITION_EFFECTS_2024, CONDITION_TEXT_2024, CONDITIONS_2024, ENCOUNTERS_2024, EXHAUSTION_2024, PLAY_2024 } from './srd52/rules';
import type { Ruleset, RulesetHook } from './types';

/**
 * srd52.ts — the 2024 rules (SRD 5.2, CC-BY-4.0). PLACEHOLDER: registered so
 * campaigns and characters can pick it, but every hook still borrows the
 * 2014 rules' behavior (SRD_51) until its builder fills it. Each hook a
 * builder fills comes off FALLBACKS (lib/rulesets/rulesets.test.ts checks
 * the list against what's still borrowed).
 *
 * To fill a hook, replace its line below with the 2024 version (data in a
 * JSON or module of its own under lib/rulesets/srd52/, made by a script in
 * apps/desktop/scripts like srd-classes.mjs; the Library's 'srd-2024' records
 * in lib/library are a source for the words). See index.ts for the list.
 */

/** The hooks still borrowed from the 2014 rules. Take a hook off when it's filled. */
export const FALLBACKS: readonly RulesetHook[] = ['classes', 'species', 'backgrounds', 'feats', 'features', 'proficiency', 'spellcasting', 'multiclass', 'creation'];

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
  species: SRD_51.species, //        species with no ability bonuses (Dragonborn, Dwarf, Elf, Gnome, Goliath, Halfling, Human, Orc, Tiefling)
  backgrounds: SRD_51.backgrounds, // Acolyte, Criminal, Sage, Soldier: three abilities, an Origin feat, two skills, a tool, gear or 50 gp
  feats: SRD_51.feats, //            Origin, General, Fighting Style and Epic Boon feats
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
  creation: SRD_51.creation, //       2024: class, background (ability bonuses and Origin feat), species, abilities
  encounters: ENCOUNTERS_2024, //     the SRD 5.2's XP budgets (lib/encounterMath)
  play: PLAY_2024, //                Heroic Inspiration, rests, Unarmed Strike, Weapon Mastery
};
