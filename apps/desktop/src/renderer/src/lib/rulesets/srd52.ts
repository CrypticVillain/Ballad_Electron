import { SRD_52_CREDIT } from '@/lib/compendium/credit';
import { SRD_51 } from './srd51';
import * as classes from './srd52/classes';
import { SRD52_MULTICLASS } from './srd52/multiclass';
import type { FeatureEntry, Ruleset, RulesetHook } from './types';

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
export const FALLBACKS: readonly RulesetHook[] = ['species', 'backgrounds', 'feats', 'conditions', 'creation', 'encounters'];

let features: FeatureEntry[] | null = null;

export const SRD_52: Ruleset = {
  ...SRD_51,
  id: 'srd-5.2',
  name: '5e 2024 Rules (SRD 5.2)',
  short: '5e 2024',
  sources: ['srd-2024'],
  credit: SRD_52_CREDIT,
  fallbacks: FALLBACKS,

  // ── Content ── TODO(2024): the SRD 5.2's
  classes: classes.CLASSES_2024, //  12 classes, levels 1-20, one subclass each (srd52/classes.ts)
  invocations: classes.INVOCATIONS_2024,
  pactBoons: [], //                  2024: Pact of the Blade, Chain and Tome are invocations
  species: SRD_51.species, //        species with no ability bonuses (Dragonborn, Dwarf, Elf, Gnome, Goliath, Halfling, Human, Orc, Tiefling)
  backgrounds: SRD_51.backgrounds, // Acolyte, Criminal, Sage, Soldier: three abilities, an Origin feat, two skills, a tool, gear or 50 gp
  feats: SRD_51.feats, //            Origin, General, Fighting Style and Epic Boon feats
  // Every feature, rebuilt from this ruleset's own classes, species, backgrounds and feats (whichever fill them), once asked for.
  get features() {
    return (features ??= classes.featureList(SRD_52));
  },
  primaryAbility: classes.PRIMARY_2024,
  conditions: SRD_51.conditions, //  2024 Exhaustion (-2 per level to d20 tests, -5 ft speed per level; 6 kills)
  conditionText: SRD_51.conditionText,

  // ── Rules ── TODO(2024): each of these against the 2024 tables
  classOf: classes.classOf,
  featuresAt: classes.featuresAt,
  toFeature: classes.toFeature,
  featureOwner: classes.featureOwner,
  refreshFeatures: classes.refreshFeatures,
  // Unchanged in 2024: +2 at 1, +1 every four levels.
  proficiencyBonus: (level: number) => SRD_51.proficiencyBonus(level),
  isPactCaster: classes.isPactCaster,
  slotsAt: classes.slotsAt,
  pactAt: classes.pactAt,
  spellCounts: classes.spellCounts, // every caster prepares from a fixed table (no ability modifier)
  multiclass: SRD52_MULTICLASS, //     half casters round up and cast from level 1
  creation: SRD_51.creation, //       2024: class, background (ability bonuses and Origin feat), species, abilities
  encounters: SRD_51.encounters, //   already the SRD 5.2's XP budgets
};
