import { makeMulticlass, PREREQUISITES } from '@/lib/compendium/multiclass';
import { CLASSES_2024, classOf } from './classes';

/**
 * srd52/multiclass.ts — the 2024 rules' multiclassing (SRD 5.2, "Multiclassing"),
 * made as the 2014 rules' are (lib/compendium/multiclass.ts makeMulticlass).
 *
 *   Joining   a 13 in the primary ability of the new class and of each class
 *             they have (the same sets as 2014: a Fighter's Strength or
 *             Dexterity, a Monk's Dexterity and Wisdom…).
 *   Gaining   each class's "As a Multiclass Character" proficiencies, below.
 *   Slots     full casters' levels, plus half the Paladin's and Ranger's
 *             rounded UP (they cast from level 1 now); an Eldritch Knight's or
 *             Arcane Trickster's third (not in the SRD 5.2; a table's own) is
 *             rounded down, as the 2024 rules have it. Pact Magic is apart.
 *   Overlaps  only Extra Attack isn't gained twice. A Monk's and a Barbarian's
 *             Unarmored Defense are both had (one counts at a time), and each
 *             class's Channel Divinity is its own ("this class's"), uses and all.
 */
const ARMOR = ['Light Armor', 'Medium Armor', 'Shields'];

export const SRD52_MULTICLASS = makeMulticlass({
  classes: CLASSES_2024,
  classOf,
  prerequisites: PREREQUISITES,
  proficiencies: {
    barbarian: ['Martial Weapons', 'Shields'],
    bard: ['Light Armor', 'One Musical Instrument'],
    cleric: ARMOR,
    druid: ['Light Armor', 'Shields'],
    fighter: [...ARMOR, 'Martial Weapons'],
    paladin: [...ARMOR, 'Martial Weapons'],
    ranger: [...ARMOR, 'Martial Weapons'],
    rogue: ['Light Armor', "Thieves' Tools"],
    warlock: ['Light Armor'],
  },
  skills: { bard: 'any', ranger: 'class', rogue: 'class' },
  half: { round: 'up', from: 1 },
  third: { round: 'down', from: 3 },
  overlaps: ['Extra Attack'],
});
