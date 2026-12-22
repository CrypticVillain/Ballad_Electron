import { SRD_CREDIT } from '@/lib/compendium/credit';
import * as classes from '@/lib/compendium/classes';
import * as multiclass from '@/lib/compendium/multiclass';
import type { ItemInfo, PlayerCharacter } from '@/lib/model';
import { CONDITION_TEXT, CONDITIONS, modifier, proficiencyBonus } from '@/lib/tabletop';
import { ancestryById, applyAncestry } from './ancestry';
import { featureHp, sheetArmorClass, weaponAttacks, withFeatureIncreases } from './sheet';
import { ENCOUNTERS_2014 } from './srd51/encounters';
import { CONDITION_EFFECTS_2014, EXHAUSTION_2014, PLAY_2014 } from './srd51/rules';
import { INVOCATIONS_2014, PACT_BOONS_2014 } from './srd51/warlock';
import type { Ruleset } from './types';

/**
 * The 2014 creator's sheet (lib/compendium's buildCharacter), finished with
 * what the sheet's features add (lib/rulesets/sheet.ts): Unarmored Defense's
 * and Draconic Resilience's Armor Class, a hill dwarf's and a draconic
 * sorcerer's extra hit points, a level 20 barbarian's Primal Champion; a
 * dragonborn's Draconic Ancestry (the draft's `subraceId`: 'red') written
 * into their traits and kept as `lineageId` (ancestry.ts).
 */
export function buildCharacter2014(d: classes.Draft, item: (name: string) => ItemInfo | undefined): Partial<PlayerCharacter> {
  const pc = withAncestry(classes.buildCharacter(d, item), d.speciesId, d.subraceId);
  const level = pc.level ?? 1;
  const traits = pc.traits ?? [];
  const abilities = withFeatureIncreases(pc.abilities!, traits);
  const inventory = pc.inventory ?? [];
  const hp = pc.hp!.max + featureHp({ className: pc.className ?? '', classId: pc.classId, level, traits }) + (modifier(abilities.con) - modifier(pc.abilities!.con)) * level;
  return { ...pc, abilities, hp: { max: hp, current: hp, temp: 0 }, ac: sheetArmorClass({ abilities, inventory, traits }, item), attacks: weaponAttacks(inventory, abilities, level, item) };
}

/** A dragonborn's ancestry (an id from the 2014 table) on a sheet made for them; any other sheet as it is. */
function withAncestry<T extends Partial<PlayerCharacter>>(pc: T, speciesId: string | null | undefined, ancestry: string | null | undefined): T {
  if (speciesId !== 'dragonborn' || !ancestryById('srd-5.1', ancestry)) return pc;
  return { ...pc, ...applyAncestry({ traits: pc.traits ?? [], species: pc.species ?? 'Dragonborn' }, 'srd-5.1', ancestry!) };
}

/**
 * srd51.ts — the 2014 rules (SRD 5.1), as Ballad has always played them: a
 * wrapper over lib/compendium (classes.ts, multiclass.ts, srd-classes.json),
 * lib/tabletop.ts's conditions. The rules of play are srd51/rules.ts (what
 * conditions do, exhaustion's six levels, rests, combat actions) and
 * srd51/encounters.ts (the 2014 XP thresholds, Easy to Deadly, and the
 * multipliers for numbers).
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
  conditionEffects: CONDITION_EFFECTS_2014,
  exhaustion: EXHAUSTION_2014,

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
    buildCharacter: buildCharacter2014,
    srdBuild: (speciesId, subraceId, classId, level, scores, srdSubclass) => withAncestry(classes.srdBuild(speciesId, subraceId, classId, level, scores, srdSubclass), speciesId, subraceId),
  },

  encounters: ENCOUNTERS_2014,
  play: PLAY_2014,
};
