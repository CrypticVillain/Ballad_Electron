import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClassEntry } from '@/lib/model';
import { RULESETS } from '../index';
import { backOnShortRest, longRest, shortRest } from '@/lib/tabletop';
import { CLASSES_2024, INVOCATIONS_2024 } from './classes';

const r = RULESETS['srd-5.2'];
const cls = (id: string) => r.classes.find((c) => c.id === id)!;
const scores = { str: 14, dex: 16, con: 14, int: 10, wis: 14, cha: 16 };
const names = (id: string, level: number) => r.featuresAt(cls(id), level, true).map((f) => f.trait.name);
const slots = (id: string, level: number) => cls(id).levels[level - 1]!.slots?.filter((n) => n > 0) ?? [];
const extra = (id: string, level: number) => cls(id).levels[level - 1]!.extra as Record<string, number>;
const counts = (id: string, level: number) => r.spellCounts(cls(id), level, scores);

test('the 2024 classes: twelve, 20 levels each, the SRD 5.2 subclass at level 3, the Epic Boon at 19', () => {
  assert.equal(r.classes, CLASSES_2024);
  assert.deepEqual(r.classes.map((c) => c.id), ['barbarian', 'bard', 'cleric', 'druid', 'fighter', 'monk', 'paladin', 'ranger', 'rogue', 'sorcerer', 'warlock', 'wizard']);
  for (const c of r.classes) {
    assert.equal(c.levels.length, 20, c.name);
    assert.equal(c.subclass?.level, 3, `${c.name}: every subclass at 3`);
    assert.ok(c.subclassLevels[0]!.level === 3);
    assert.equal(extra(c.id, 19).epic_boon, 1);
    for (const l of c.levels) for (const f of l.features) assert.ok(f.text.length > 20, `${c.name} ${l.level} ${f.name} has words`);
  }
  assert.deepEqual(r.classes.map((c) => c.subclass!.name), ['Path of the Berserker', 'College of Lore', 'Life Domain', 'Circle of the Land', 'Champion', 'Warrior of the Open Hand', 'Oath of Devotion', 'Hunter', 'Thief', 'Draconic Sorcery', 'Fiend Patron', 'Evoker']);
  assert.deepEqual(r.classes.map((c) => c.hitDie), [12, 8, 8, 8, 10, 8, 10, 10, 8, 6, 8, 6]);
  assert.deepEqual(cls('fighter').levels.filter((l) => l.asi).map((l) => l.level), [4, 6, 8, 12, 14, 16]);
  assert.deepEqual(cls('rogue').levels.filter((l) => l.asi).map((l) => l.level), [4, 8, 10, 12, 16]);
  assert.deepEqual(cls('wizard').levels.filter((l) => l.asi).map((l) => l.level), [4, 8, 12, 16]);
  assert.equal(r.proficiencyBonus(1), 2);
  assert.equal(r.proficiencyBonus(5), 3);
  assert.equal(r.proficiencyBonus(11), 4);
  assert.equal(r.proficiencyBonus(20), 6);
});

test('features and class columns at levels 1, 3, 5, 11 and 20, as the SRD 5.2 tables have them', () => {
  // Barbarian: Rages, Rage Damage, Weapon Mastery.
  assert.deepEqual(names('barbarian', 1), ['Rage', 'Unarmored Defense', 'Weapon Mastery']);
  assert.deepEqual(names('barbarian', 3), ['Primal Knowledge', 'Frenzy']);
  assert.deepEqual(names('barbarian', 5), ['Extra Attack', 'Fast Movement']);
  assert.deepEqual(names('barbarian', 11), ['Relentless Rage']);
  assert.deepEqual(names('barbarian', 20), ['Primal Champion']);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => [extra('barbarian', l).rages, extra('barbarian', l).rage_damage, extra('barbarian', l).weapon_mastery]), [[2, 2, 2], [3, 2, 2], [3, 2, 3], [4, 3, 4], [6, 4, 4]]);
  // Bard: full caster, Bardic die.
  assert.deepEqual(names('bard', 1), ['Bardic Inspiration', 'Spellcasting']);
  assert.deepEqual(names('bard', 3), ['Bonus Proficiencies', 'Cutting Words']);
  assert.deepEqual(names('bard', 5), ['Font of Inspiration']);
  assert.deepEqual(names('bard', 20), ['Words of Creation']);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => extra('bard', l).bardic_die), [6, 6, 8, 10, 12]);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => [counts('bard', l).cantrips, counts('bard', l).spells, counts('bard', l).maxLevel]), [[2, 4, 1], [2, 6, 2], [3, 9, 3], [4, 16, 6], [4, 22, 9]]);
  // Cleric.
  assert.deepEqual(names('cleric', 1), ['Spellcasting', 'Divine Order']);
  assert.deepEqual(names('cleric', 3), ['Disciple of Life', 'Life Domain Spells', 'Preserve Life']);
  assert.deepEqual(names('cleric', 5), ['Sear Undead']);
  assert.deepEqual(names('cleric', 20), ['Greater Divine Intervention']);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => [counts('cleric', l).cantrips, counts('cleric', l).spells, extra('cleric', l).channel_divinity]), [[3, 4, 0], [3, 6, 2], [4, 9, 2], [5, 16, 3], [5, 22, 4]]);
  // Druid.
  assert.deepEqual(names('druid', 1), ['Spellcasting', 'Druidic', 'Primal Order']);
  assert.deepEqual(names('druid', 5), ['Wild Resurgence']);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => [counts('druid', l).cantrips, counts('druid', l).spells, extra('druid', l).wild_shape]), [[2, 4, 0], [2, 6, 2], [3, 9, 2], [4, 16, 3], [4, 22, 4]]);
  // Fighter.
  assert.deepEqual(names('fighter', 1), ['Fighting Style', 'Second Wind', 'Weapon Mastery']);
  assert.deepEqual(names('fighter', 3), ['Improved Critical', 'Remarkable Athlete']);
  assert.deepEqual(names('fighter', 5), ['Extra Attack', 'Tactical Shift']);
  assert.deepEqual(names('fighter', 11), ['Two Extra Attacks']);
  assert.deepEqual(names('fighter', 20), ['Three Extra Attacks']);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => [extra('fighter', l).second_wind, extra('fighter', l).weapon_mastery, extra('fighter', l).action_surge, extra('fighter', l).indomitable]), [[2, 3, 0, 0], [2, 3, 1, 0], [3, 4, 1, 0], [4, 5, 1, 1], [4, 6, 2, 3]]);
  assert.equal(counts('fighter', 5).spells, 0);
  // Monk: Martial Arts die, Focus Points, Unarmored Movement.
  assert.deepEqual(names('monk', 1), ['Martial Arts', 'Unarmored Defense']);
  assert.deepEqual(names('monk', 3), ['Deflect Attacks', 'Open Hand Technique']);
  assert.deepEqual(names('monk', 5), ['Extra Attack', 'Stunning Strike']);
  assert.deepEqual(names('monk', 11), ['Fleet Step']);
  assert.deepEqual(names('monk', 20), ['Body and Mind']);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => [extra('monk', l).martial_arts, extra('monk', l).focus_points, extra('monk', l).unarmored_movement]), [[6, 0, 0], [6, 3, 10], [8, 5, 10], [10, 11, 20], [12, 20, 30]]);
  // Paladin: casts from level 1, half caster.
  assert.deepEqual(names('paladin', 1), ['Lay On Hands', 'Spellcasting', 'Weapon Mastery']);
  assert.deepEqual(names('paladin', 3), ['Channel Divinity', 'Oath of Devotion Spells', 'Sacred Weapon']);
  assert.deepEqual(names('paladin', 11), ['Radiant Strikes']);
  assert.deepEqual(names('paladin', 20), ['Holy Nimbus']);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => [slots('paladin', l), counts('paladin', l).spells, counts('paladin', l).cantrips]), [[[2], 2, 0], [[3], 4, 0], [[4, 2], 6, 0], [[4, 3, 3], 10, 0], [[4, 3, 3, 3, 2], 15, 0]]);
  // Ranger.
  assert.deepEqual(names('ranger', 1), ['Spellcasting', 'Favored Enemy', 'Weapon Mastery']);
  assert.deepEqual(names('ranger', 3), ["Hunter's Lore", "Hunter's Prey"]);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => [slots('ranger', l), counts('ranger', l).spells, extra('ranger', l).favored_enemy]), [[[2], 2, 2], [[3], 4, 2], [[4, 2], 6, 3], [[4, 3, 3], 10, 4], [[4, 3, 3, 3, 2], 15, 6]]);
  // Rogue: Sneak Attack.
  assert.deepEqual(names('rogue', 1), ['Expertise', 'Sneak Attack', "Thieves' Cant", 'Weapon Mastery']);
  assert.deepEqual(names('rogue', 3), ['Steady Aim', 'Fast Hands', 'Second-Story Work']);
  assert.deepEqual(names('rogue', 5), ['Cunning Strike', 'Uncanny Dodge']);
  assert.deepEqual(names('rogue', 11), ['Improved Cunning Strike']);
  assert.deepEqual(names('rogue', 20), ['Stroke of Luck']);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => extra('rogue', l).sneak_attack), [1, 2, 3, 6, 10]);
  // Sorcerer.
  assert.deepEqual(names('sorcerer', 1), ['Spellcasting', 'Innate Sorcery']);
  assert.deepEqual(names('sorcerer', 3), ['Draconic Resilience', 'Draconic Spells']);
  assert.deepEqual(names('sorcerer', 18), ['Dragon Companion']);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => [counts('sorcerer', l).cantrips, counts('sorcerer', l).spells, extra('sorcerer', l).sorcery_points]), [[4, 2, 0], [4, 6, 3], [5, 9, 5], [6, 16, 11], [6, 22, 20]]);
  // Warlock: Pact Magic, Invocations, Mystic Arcanum.
  assert.deepEqual(names('warlock', 1), ['Eldritch Invocations', 'Pact Magic']);
  assert.deepEqual(names('warlock', 3), ["Dark One's Blessing", 'Fiend Spells']);
  assert.deepEqual(names('warlock', 11), ['Mystic Arcanum (Level 6)']);
  assert.deepEqual(names('warlock', 20), ['Eldritch Master']);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => [counts('warlock', l).cantrips, counts('warlock', l).spells, extra('warlock', l).invocations, r.pactAt(cls('warlock'), l)]), [
    [2, 2, 1, { level: 1, max: 1, used: 0 }],
    [2, 4, 3, { level: 2, max: 2, used: 0 }],
    [3, 6, 5, { level: 3, max: 2, used: 0 }],
    [4, 11, 7, { level: 5, max: 3, used: 0 }],
    [4, 15, 10, { level: 5, max: 4, used: 0 }],
  ]);
  assert.ok(r.slotsAt(cls('warlock'), 11).every(([max]) => max === 0), 'Pact Magic, not spell slots');
  // Wizard.
  assert.deepEqual(names('wizard', 1), ['Spellcasting', 'Ritual Adept', 'Arcane Recovery']);
  assert.deepEqual(names('wizard', 3), ['Evocation Savant', 'Potent Cantrip']);
  assert.deepEqual(names('wizard', 5), ['Memorize Spell']);
  assert.deepEqual(names('wizard', 20), ['Signature Spells']);
  assert.deepEqual([1, 3, 5, 11, 20].map((l) => [slots('wizard', l), counts('wizard', l).cantrips, counts('wizard', l).spells]), [
    [[2], 3, 4],
    [[4, 2], 3, 6],
    [[4, 3, 2], 4, 9],
    [[4, 3, 3, 3, 2, 1], 5, 16],
    [[4, 3, 3, 3, 3, 2, 2, 1, 1], 5, 25],
  ]);
  assert.equal(counts('wizard', 5).prepared, false, 'a count to pick to');
});

test('features on the sheet: uses, dice and spells from the 2024 tables, brought up as they grow', () => {
  const feature = (id: string, name: string, level: number) => {
    const c = cls(id);
    const t = c.levels.flatMap((l) => l.features).find((f) => f.name === name)!;
    return r.toFeature(t, c.name, c, level, scores);
  };
  // Rage, Second Wind, Channel Divinity, Wild Shape: one use back on a short rest, all on a long one.
  assert.deepEqual(feature('barbarian', 'Rage', 6).uses, { max: 4, used: 0, reset: 'long', recover: 1 });
  assert.deepEqual(feature('fighter', 'Second Wind', 4).uses, { max: 3, used: 0, reset: 'long', recover: 1 });
  assert.deepEqual(feature('cleric', 'Channel Divinity', 6).uses, { max: 3, used: 0, reset: 'long', recover: 1 });
  assert.deepEqual(feature('druid', 'Wild Shape', 6).uses, { max: 3, used: 0, reset: 'long', recover: 1 });
  assert.deepEqual(feature('fighter', 'Action Surge', 17).uses, { max: 2, used: 0, reset: 'short' });
  assert.deepEqual(feature('monk', "Monk's Focus", 2).uses, { max: 2, used: 0, reset: 'short' });
  assert.equal(feature('bard', 'Bardic Inspiration', 4).uses?.reset, 'long', 'before Font of Inspiration');
  assert.deepEqual([feature('barbarian', 'Brutal Strike', 9).roll, feature('barbarian', 'Brutal Strike', 17).roll], ['1d10', '2d10']);
  assert.equal(feature('monk', 'Uncanny Metabolism', 5).roll, '1d8+5');
  assert.deepEqual([feature('paladin', "Paladin's Smite", 2).spell, feature('paladin', "Paladin's Smite", 2).uses?.max], ['Divine Smite', 1]);
  assert.deepEqual([feature('paladin', 'Faithful Steed', 5).spell, feature('paladin', 'Faithful Steed', 5).uses?.reset], ['Find Steed', 'long']);
  assert.deepEqual(feature('ranger', 'Tireless', 10).uses, { max: 2, used: 0, reset: 'long' });
  assert.equal(feature('ranger', 'Tireless', 10).roll, '1d8+2');
  assert.deepEqual(feature('wizard', 'Signature Spells', 20).uses, { max: 2, used: 0, reset: 'short' });
  assert.equal(feature('rogue', 'Stroke of Luck', 20).uses?.reset, 'short');
  assert.equal(feature('fighter', 'Second Wind', 4).roll, '1d10+4');
  assert.equal(feature('fighter', 'Second Wind', 4).uses?.max, 3);
  assert.equal(feature('monk', 'Martial Arts', 11).roll, '1d10+3');
  assert.equal(feature('monk', "Monk's Focus", 7).uses?.max, 7);
  assert.equal(feature('rogue', 'Sneak Attack', 9).roll, '5d6');
  assert.equal(feature('bard', 'Bardic Inspiration', 10).roll, '1d10');
  assert.equal(feature('bard', 'Bardic Inspiration', 5).uses?.reset, 'short');
  assert.equal(feature('cleric', 'Channel Divinity', 6).uses?.max, 3);
  assert.equal(feature('paladin', 'Lay On Hands', 3).uses?.max, 15);
  assert.equal(feature('ranger', 'Favored Enemy', 9).spell, "Hunter's Mark");
  assert.equal(feature('ranger', 'Favored Enemy', 9).uses?.max, 4);
  assert.equal(feature('sorcerer', 'Font of Magic', 6).uses?.max, 6);
  assert.deepEqual(feature('warlock', 'Mystic Arcanum (Level 7)', 13).uses, { max: 1, used: 0, reset: 'long' });
  assert.deepEqual(feature('warlock', 'Magical Cunning', 2).uses, { max: 1, used: 0, reset: 'long' });
  assert.equal(feature('warlock', 'Contact Patron', 9).spell, 'Contact Other Plane');

  // Leveling a barbarian from 5 to 6: one more rage, the spent one stays spent.
  const rage = { ...feature('barbarian', 'Rage', 5), uses: { max: 3, used: 1, reset: 'long' as const } };
  const [grown] = r.refreshFeatures([rage], [{ className: 'Barbarian', classId: 'barbarian', subclass: '', level: 6 }], scores);
  assert.deepEqual(grown!.uses, { max: 4, used: 1, reset: 'long', recover: 1 });
  // A sheet from before (all back on a long rest only) gets its short-rest use too.
  const [old] = r.refreshFeatures([{ ...rage, uses: { max: 3, used: 2, reset: 'long' } }], [{ className: 'Barbarian', classId: 'barbarian', subclass: '', level: 5 }], scores);
  assert.deepEqual(old!.uses, { max: 3, used: 2, reset: 'long', recover: 1 });
});

test('2024 rests: Rage, Second Wind, Channel Divinity and Wild Shape give one use back on a short rest, all on a long one', () => {
  const pc = (used: number, uses: { max: number; reset: 'short' | 'long'; recover?: number }) => ({ id: 'f', name: 'X', source: 'Class', text: '', uses: { ...uses, used } });
  const traits = [pc(3, { max: 4, reset: 'long', recover: 1 }), pc(2, { max: 2, reset: 'short' }), pc(1, { max: 1, reset: 'long' }), pc(0, { max: 2, reset: 'long', recover: 1 })];
  const short = shortRest({ traits }).traits!;
  assert.deepEqual(short.map((f) => f.uses!.used), [2, 0, 1, 0]);
  assert.deepEqual(shortRest({ traits: short }).traits!.map((f) => f.uses!.used), [1, 0, 1, 0], 'another short rest, another use');
  assert.deepEqual(longRest({ hp: { current: 1, max: 10, temp: 0 }, slots: [], traits }).traits!.map((f) => f.uses!.used), [0, 0, 0, 0]);
  assert.deepEqual(traits.map(backOnShortRest), [true, true, false, false]);
});

test('every feature for Add Feature: rebuilt from the 2024 classes (and the ruleset’s species, backgrounds, feats)', () => {
  const all = r.features;
  assert.notEqual(all, RULESETS['srd-5.1'].features);
  assert.ok(all.some((f) => f.name === 'Weapon Mastery' && f.source === 'Fighter' && f.level === 1));
  assert.ok(all.some((f) => f.name === 'Frenzy' && f.group === 'Subclass'));
  assert.equal(r.features, all, 'built once');
});

test('2024 multiclassing: prerequisites by primary ability, half casters rounded up from level 1, Pact Magic apart', () => {
  const mc = r.multiclass;
  const e = (classId: string, level: number, subclass = ''): ClassEntry => ({ className: classId[0]!.toUpperCase() + classId.slice(1), classId, subclass, level });
  assert.equal(mc.prerequisiteText(cls('monk')), 'Dexterity 13 and Wisdom 13');
  assert.equal(mc.prerequisiteText(cls('fighter')), 'Strength 13 or Dexterity 13');
  assert.equal(mc.meetsPrerequisites(cls('paladin'), { ...scores, str: 12 }), false);
  assert.deepEqual(mc.multiclassProficiencies(cls('warlock')).proficiencies, ['Light Armor']);
  assert.deepEqual(mc.multiclassProficiencies(cls('druid')).proficiencies, ['Light Armor', 'Shields']);
  assert.equal(mc.multiclassProficiencies(cls('ranger')).skills.length, 8);
  assert.equal(mc.castsYet(e('paladin', 1)), true, '2024: a paladin casts from level 1');
  // Paladin 3 (half, up: 2) + Wizard 2 = 4: the shared table's 4th row.
  assert.equal(mc.casterLevel([e('wizard', 2), e('paladin', 3)]), 4);
  assert.deepEqual(mc.multiclassSlots([e('wizard', 2), e('paladin', 3)]).slots!.slice(0, 3), [4, 3, 0]);
  // Ranger 1 + Paladin 1: 1 + 1.
  assert.equal(mc.casterLevel([e('ranger', 1), e('paladin', 1)]), 2);
  // Ranger 4 / Sorcerer 3 (the SRD's example): 2 + 3 = 5, slots 4/3/2.
  assert.equal(mc.casterLevel([e('ranger', 4), e('sorcerer', 3)]), 5);
  assert.deepEqual(mc.multiclassSlots([e('ranger', 4), e('sorcerer', 3)]).slots!.slice(0, 4), [4, 3, 2, 0]);
  // A third caster (a table's own Eldritch Knight) rounds down; from level 3.
  assert.equal(mc.casterLevel([e('wizard', 1), e('fighter', 5, 'Eldritch Knight')]), 2);
  assert.equal(mc.casterLevel([e('wizard', 1), e('fighter', 2, 'Eldritch Knight')]), 1);
  // One half caster alone uses its own table.
  assert.deepEqual(mc.multiclassSlots([e('paladin', 5), e('fighter', 2)]).slots!.slice(0, 3), [4, 2, 0]);
  // A warlock's Pact Magic is apart from a sorcerer's slots.
  const both = mc.multiclassSlots([e('sorcerer', 3), e('warlock', 3)]);
  assert.deepEqual(both.slots!.slice(0, 3), [4, 2, 0]);
  assert.deepEqual(both.pact, { level: 2, max: 2 });
  // Each class's Channel Divinity is its own in 2024 (a cleric's doesn't stand in for a paladin's); a second Extra Attack still isn't gained.
  const cd = (source: string) => ({ id: source, name: 'Channel Divinity', source, text: '', uses: null });
  const settled = mc.settleFeatures([cd('Cleric')], r.featuresAt(cls('paladin'), 3, false), [e('cleric', 6)]);
  assert.deepEqual([settled.gained.map((g) => g.trait.name), settled.had.length], [['Channel Divinity'], 0]);
  const attack = { id: 'x', name: 'Extra Attack', source: 'Fighter', text: '', uses: null };
  assert.equal(mc.settleFeatures([attack], r.featuresAt(cls('paladin'), 5, false), [e('fighter', 5)]).had.map((h) => h.trait.name).join(), 'Extra Attack');
  // The 2014 rules still round down and start half casters at 2.
  assert.equal(RULESETS['srd-5.1'].multiclass.casterLevel([e('wizard', 2), e('paladin', 3)]), 3);
  assert.equal(RULESETS['srd-5.1'].multiclass.castsYet(e('paladin', 1)), false);
});

test('the 2024 invocations: from the SRD 5.2 text, with prerequisites, spells and the Pact Boons among them', () => {
  assert.equal(r.invocations, INVOCATIONS_2024);
  assert.deepEqual(r.pactBoons, []);
  const by = (n: string) => INVOCATIONS_2024.find((i) => i.name === n)!;
  assert.ok(INVOCATIONS_2024.length >= 28);
  assert.deepEqual([by('Pact of the Blade').level, by('Pact of the Chain').spell, by('Pact of the Tome').level], [1, 'Find Familiar', 1]);
  assert.deepEqual([by('Agonizing Blast').level, by('Agonizing Blast').cantrip, by('Agonizing Blast').repeatable], [2, 'damage', true]);
  assert.deepEqual([by('Thirsting Blade').level, by('Thirsting Blade').requires], [5, 'Pact of the Blade']);
  assert.deepEqual([by('Devouring Blade').level, by('Devouring Blade').requires], [12, 'Thirsting Blade']);
  assert.equal(by('Armor of Shadows').spell, 'Mage Armor');
  assert.equal(by('Gift of the Depths').uses, 1);
  assert.equal(by('Repelling Blast').cantrip, 'attack');
  assert.equal(by('Witch Sight').level, 15);
});
