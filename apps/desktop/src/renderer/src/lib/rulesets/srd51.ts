import { SRD_CREDIT } from '@/lib/compendium/credit';
import * as classes from '@/lib/compendium/classes';
import * as multiclass from '@/lib/compendium/multiclass';
import * as encounters from '@/lib/encounterMath';
import { CONDITION_TEXT, CONDITIONS, proficiencyBonus } from '@/lib/tabletop';
import { INVOCATIONS_2014, PACT_BOONS_2014 } from './srd51/warlock';
import type { Ruleset } from './types';

/**
 * srd51.ts — the 2014 rules (SRD 5.1), as Ballad has always played them: a
 * wrapper over lib/compendium (classes.ts, multiclass.ts, srd-classes.json),
 * lib/tabletop.ts's conditions and lib/encounterMath.ts. Nothing here changes
 * how they behave.
 *
 * Encounter difficulty is the SRD 5.2's XP budgets (Low, Moderate, High), as
 * the app has used for every campaign; the 2014 thresholds and multipliers
 * aren't in yet.
 */
export const SRD_51: Ruleset = {
  id: 'srd-5.1',
  name: '5e 2014 Rules (SRD 5.1)',
  short: '5e 2014',
  sources: ['srd-2014'],
  credit: SRD_CREDIT,
  fallbacks: [],

  classes: classes.CLASSES,
  species: classes.SPECIES,
  backgrounds: classes.BACKGROUNDS,
  // The SRD 5.1's one feat (Grappler) is in the Library (srd-2014); the creator offers none.
  feats: [],
  features: classes.ALL_FEATURES,
  invocations: INVOCATIONS_2014,
  pactBoons: PACT_BOONS_2014,
  primaryAbility: classes.PRIMARY,
  conditions: CONDITIONS,
  conditionText: CONDITION_TEXT,

  classOf: classes.classOf,
  featuresAt: classes.featuresAt,
  toFeature: classes.toFeature,
  featureOwner: classes.featureOwner,
  refreshFeatures: classes.refreshFeatures,
  proficiencyBonus,

  isPactCaster: classes.isPactCaster,
  slotsAt: classes.slotsAt,
  pactAt: classes.pactAt,
  spellCounts: classes.spellCounts,

  multiclass: {
    prerequisiteText: multiclass.prerequisiteText,
    meetsPrerequisites: multiclass.meetsPrerequisites,
    blockedBy: multiclass.blockedBy,
    multiclassProficiencies: multiclass.multiclassProficiencies,
    addProficiencies: multiclass.addProficiencies,
    settleFeatures: multiclass.settleFeatures,
    casterKind: multiclass.casterKind,
    castsYet: multiclass.castsYet,
    castingAbility: multiclass.castingAbility,
    casterLevel: multiclass.casterLevel,
    multiclassSlots: multiclass.multiclassSlots,
    slotsFor: multiclass.slotsFor,
    changeClasses: multiclass.changeClasses,
    spellListOf: multiclass.spellListOf,
    spellClass: multiclass.spellClass,
    spellAbility: multiclass.spellAbility,
    learnedFrom: multiclass.learnedFrom,
    castersOf: multiclass.castersOf,
  },

  creation: {
    steps: ['basics', 'species', 'class', 'background', 'abilities', 'equipment', 'spells', 'review'],
    abilityBonuses: 'species',
    emptyDraft: classes.emptyDraft,
    draftSpecies: classes.draftSpecies,
    draftClass: classes.draftClass,
    draftBackground: classes.draftBackground,
    abilityBonusesOf: classes.speciesBonuses,
    finalScores: classes.finalScores,
    draftSkills: classes.draftSkills,
    draftEquipment: classes.draftEquipment,
    buildCharacter: classes.buildCharacter,
    srdBuild: classes.srdBuild,
  },

  encounters: {
    difficulties: encounters.DIFFICULTIES,
    ratingLabel: encounters.RATING_LABEL,
    crXp: encounters.crXp,
    xpOf: encounters.xpOf,
    partyBudget: encounters.partyBudget,
    rate: encounters.rate,
    buildEncounter: encounters.buildEncounter,
  },
};
