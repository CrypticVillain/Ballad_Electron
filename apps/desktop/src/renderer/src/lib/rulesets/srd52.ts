import { SRD_52_CREDIT } from '@/lib/compendium/credit';
import { SRD_51 } from './srd51';
import { CONDITION_EFFECTS_2024, CONDITION_TEXT_2024, CONDITIONS_2024, ENCOUNTERS_2024, EXHAUSTION_2024, PLAY_2024 } from './srd52/rules';
import { BACKGROUNDS_2024, FEATS_2024, originCreation, originFeature, refreshOriginFeatures, SPECIES_2024 } from './srd52/origins';
import * as classes from './srd52/classes';
import { SRD52_MULTICLASS } from './srd52/multiclass';
import type { FeatureEntry, Ruleset, RulesetHook } from './types';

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
export const FALLBACKS: readonly RulesetHook[] = [];

let features: FeatureEntry[] | null = null;

/** Where a species trait or feat comes from: a 2024 species, or a feat ("Feat", "Origin Feat"…). */
const ORIGIN_SOURCES = new Set([...SPECIES_2024.map((s) => s.name), 'Feat', ...FEATS_2024.map((f) => `${f.category} Feat`)]);

/**
 * A feature for the sheet: a species trait or feat by the origins' mechanics
 * (Stonecunning's uses are the Proficiency Bonus, at the character's level),
 * a class's by the class tables'.
 */
const toFeature: Ruleset['toFeature'] = (trait, source, cls, level, scores) => (ORIGIN_SOURCES.has(source) ? originFeature(trait, source, level, scores) : classes.toFeature(trait, source, cls, level, scores));

/** Counted features brought up to the character's levels: a class's by its tables, then a species' (Breath Weapon, Giant Ancestry…) by the total level. */
const refreshFeatures: Ruleset['refreshFeatures'] = (traits, list, scores) =>
  refreshOriginFeatures(classes.refreshFeatures(traits, list, scores), list.reduce((sum, c) => sum + c.level, 0), scores);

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
  species: SPECIES_2024, //          srd52/origins.ts: no ability bonuses; size, speed, traits with uses, lineages and their spells
  backgrounds: BACKGROUNDS_2024, //   Acolyte, Criminal, Sage, Soldier: three abilities, an Origin feat, two skills, a tool, gear or 50 GP
  feats: FEATS_2024, //              Origin, General, Fighting Style and Epic Boon feats (featAllowed, takeFeat)
  // Every feature, rebuilt from this ruleset's own classes, species, backgrounds and feats, once asked for.
  get features() {
    return (features ??= classes.featureList(SRD_52));
  },
  primaryAbility: classes.PRIMARY_2024,
  // The conditions and the rules of play (srd52/rules.ts): 2024 Exhaustion (-2 per level to d20 tests, -5 ft speed per level; 6 kills).
  conditions: CONDITIONS_2024,
  conditionText: CONDITION_TEXT_2024,
  conditionEffects: CONDITION_EFFECTS_2024,
  exhaustion: EXHAUSTION_2024,

  // ── Rules ──
  classOf: classes.classOf,
  featuresAt: classes.featuresAt,
  toFeature,
  featureOwner: classes.featureOwner,
  refreshFeatures,
  // Unchanged in 2024: +2 at 1, +1 every four levels.
  proficiencyBonus: (level: number) => SRD_51.proficiencyBonus(level),
  isPactCaster: classes.isPactCaster,
  slotsAt: classes.slotsAt,
  pactAt: classes.pactAt,
  spellCounts: classes.spellCounts, // every caster prepares from a fixed table (no ability modifier)
  multiclass: SRD52_MULTICLASS, //     half casters round up and cast from level 1
  // Class, background (ability increases and Origin feat), species, abilities; class data read through the ruleset.
  creation: originCreation(() => SRD_52),
  encounters: ENCOUNTERS_2024, //     the SRD 5.2's XP budgets (lib/encounterMath)
  play: PLAY_2024, //                Heroic Inspiration, rests, Unarmed Strike, Weapon Mastery
};
