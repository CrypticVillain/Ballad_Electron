import '@/lib/test-env';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createPc } from '@/lib/actions';
import type { Draft } from '@/lib/compendium/classes';
import srdItems from '@/lib/compendium/srd-items.json';
import srdSpells from '@/lib/compendium/srd-spells.json';
import libraryItems from '@/lib/library/open5e-items.json';
import { emptyVault, type Feature, type ItemInfo, type PlayerCharacter, type SpellInfo } from '@/lib/model';
import { skillBonus } from '@/lib/tabletop';
import { spellCard } from '@/play/sheet/cards';
import { useVault } from '@/stores/vault';
import { applyOrder, buildCharacterAt, expertiseAt, expertiseLevels, expertiseOptions, knownLanguages, languageOptions, languagesAt, masteryOptions, orderCantrips, ordersAt, proficientWeapons, swapMastery, THIEVES_TOOLS, withExpertise, withLanguages, type BuildPicks, type LevelPicks } from './building';
import { RULESETS } from './index';
import { levelPlan, levelUp, newSpellCounts, type LevelChoices } from './levelUp';
import { findByRuleset } from './lookup';
import type { OriginPicks } from './srd52/origins';
import type { Ruleset } from './types';
import { arcanumLevel, heldInvocations, invocationsKnown, invocationStatus, mageArmorAc, shadowArmorAc } from './warlock';

const R = RULESETS['srd-5.2'];
const OLD = RULESETS['srd-5.1'];
const ALL_ITEMS = [...(srdItems as unknown as ItemInfo[]).map((i) => ({ ...i, book: 'srd-2014' })), ...(libraryItems as unknown as (ItemInfo & { src: string })[]).map((i) => ({ ...i, book: i.src }))];
const itemsOf = (rules: Ruleset) => (name: string) => findByRuleset(ALL_ITEMS, name, rules);
const SPELLS = srdSpells as unknown as SpellInfo[];
const spellLevel = (name: string) => SPELLS.find((s) => s.name === name)?.level ?? 1;

beforeEach(() => useVault.setState({ vault: emptyVault() }));

const draftOf = (rules: Ruleset, changes: Partial<Draft> & { origin?: Partial<OriginPicks> }): Draft => {
  const d = rules.creation.emptyDraft(null);
  return { ...d, ...changes, ...(d.origin ? { origin: { ...d.origin, ...changes.origin } } : {}) };
};
const make = (rules: Ruleset, d: Draft): PlayerCharacter => createPc(null, { ...buildCharacterAt(rules, d, itemsOf(rules), spellLevel), ruleset: rules.id });
const up = (rules: Ruleset, pc: PlayerCharacter, choices: LevelChoices = {}): PlayerCharacter => ({ ...pc, ...levelUp(rules, pc, { kind: 'advance', index: 0 }, choices, { item: itemsOf(rules), spellLevel }).changes });

// ── Expertise ──────────────────────────────────────────────────────────────

test('Expertise: each class’s levels and counts, in both rulesets, where the class tables have the feature', () => {
  assert.deepEqual(expertiseLevels(R), { bard: [2, 9], rogue: [1, 6], ranger: [2, 9], wizard: [2] });
  assert.deepEqual(expertiseLevels(OLD), { bard: [3, 10], rogue: [1, 6] });
  for (const rules of [R, OLD]) {
    for (const cls of rules.classes) {
      for (let level = 1; level <= 20; level++) {
        const grant = expertiseAt(rules, cls, level);
        const named = (cls.levels[level - 1]?.features ?? []).some((f) => f.name === 'Expertise');
        // Every Expertise feature in the tables is one the creator and Level Up ask about, and the reverse.
        if (named) assert.ok(grant, `${rules.short} ${cls.name} ${level}: Expertise asked for`);
        if (grant) assert.ok((cls.levels[level - 1]?.features ?? []).some((f) => f.name === grant.feature), `${rules.short} ${cls.name} ${level}: ${grant.feature} is in the table`);
      }
    }
  }
  const counts = (rules: Ruleset, id: string) => expertiseLevels(rules)[id]!.map((l) => expertiseAt(rules, { id }, l)!.count);
  assert.deepEqual(counts(R, 'bard'), [2, 2]);
  assert.deepEqual(counts(R, 'rogue'), [2, 2]);
  assert.deepEqual(counts(R, 'ranger'), [1, 2], 'Deft Explorer: one; Expertise at 9: two');
  assert.deepEqual(counts(R, 'wizard'), [1], 'Scholar: one');
  assert.deepEqual(counts(OLD, 'bard'), [2, 2]);
  assert.deepEqual(counts(OLD, 'rogue'), [2, 2]);
  assert.equal(expertiseAt(OLD, { id: 'ranger' }, 2), null, 'no 2014 ranger Expertise');
});

test('Expertise picks: proficient skills only; thieves’ tools for a 2014 rogue; a Scholar’s six skills', () => {
  const sheet = { skills: ['Stealth', 'Arcana', 'Athletics'], expertise: [], proficiencies: "Simple Weapons, Thieves' Tools" };
  assert.deepEqual(expertiseOptions(sheet, expertiseAt(OLD, { id: 'rogue' }, 1)!), ['Arcana', 'Athletics', 'Stealth', THIEVES_TOOLS]);
  assert.deepEqual(expertiseOptions(sheet, expertiseAt(R, { id: 'rogue' }, 1)!), ['Arcana', 'Athletics', 'Stealth'], '2024: skills only');
  assert.deepEqual(expertiseOptions(sheet, expertiseAt(R, { id: 'wizard' }, 2)!), ['Arcana'], 'Scholar: of its six');
  assert.deepEqual(withExpertise(sheet, expertiseAt(R, { id: 'rogue' }, 1), ['Stealth', 'Perception', 'Athletics', 'Arcana']), ['Stealth', 'Athletics'], 'not one they lack, at most two');
  assert.deepEqual(withExpertise({ ...sheet, expertise: ['Stealth'] }, expertiseAt(R, { id: 'rogue' }, 6), ['Stealth', 'Arcana']), ['Stealth', 'Arcana'], 'none twice');
});

test('Level Up asks for Expertise at a 2024 bard’s 2 and a 2014 bard’s 3, and adds what’s picked', () => {
  const bard = make(R, draftOf(R, { classId: 'bard', speciesId: 'human', backgroundId: 'entertainer', backgroundSkills: ['Acrobatics', 'Performance'], classSkills: ['Persuasion', 'Insight', 'History'] }));
  const plan = levelPlan(R, bard, { kind: 'advance', index: 0 });
  assert.deepEqual(plan.expertise, { count: 2, feature: 'Expertise' });
  const two = up(R, bard, { expertise: ['Persuasion', 'Performance'] });
  assert.deepEqual(two.expertise, ['Persuasion', 'Performance']);
  assert.equal(skillBonus(two, 'Persuasion') - skillBonus(bard, 'Persuasion'), 2, 'the Proficiency Bonus doubled');
  const skipped = up(R, bard);
  assert.deepEqual(skipped.expertise, [], 'nothing picked: nothing added');

  const old = make(OLD, draftOf(OLD, { classId: 'bard', speciesId: 'human', classSkills: ['Persuasion', 'Insight', 'History'] }));
  assert.equal(levelPlan(OLD, old, { kind: 'advance', index: 0 }).expertise, null, '2014: not at 2');
  assert.ok(levelPlan(OLD, up(OLD, old), { kind: 'advance', index: 0 }).expertise, '2014: at 3');
});

// ── Weapon Mastery ─────────────────────────────────────────────────────────

test('Weapon Mastery: the weapons a class is proficient with; one swapped; Level Up asks when the count rises', () => {
  const rogue = proficientWeapons("Simple Weapons, Martial Weapons (Finesse or Light), Light Armor, Thieves' Tools");
  assert.ok(rogue.includes('Rapier') && rogue.includes('Shortsword') && rogue.includes('Scimitar') && rogue.includes('Hand Crossbow') && rogue.includes('Whip') && rogue.includes('Dagger'));
  assert.ok(!rogue.includes('Longsword') && !rogue.includes('Greatsword'), 'not a martial weapon without Finesse or Light');
  const monk = proficientWeapons('Simple Weapons, Martial Weapons (Light)');
  assert.ok(monk.includes('Scimitar') && !monk.includes('Rapier'));
  assert.ok(proficientWeapons('Simple Weapons, Martial Weapons').includes('Longsword'));
  assert.deepEqual(proficientWeapons('Longswords, Shortbows'), ['Longsword', 'Shortbow'], '2014-style weapons by name');
  assert.deepEqual(masteryOptions(OLD, { proficiencies: 'Martial Weapons' }), [], 'none in 2014');
  assert.deepEqual(swapMastery(['Longsword', 'Dagger'], 'Dagger', 'Rapier'), ['Longsword', 'Rapier']);
  assert.deepEqual(swapMastery(['Longsword', 'Dagger'], 'Dagger', 'Longsword'), ['Longsword', 'Dagger'], 'not onto one they have');

  let fighter = make(R, draftOf(R, { classId: 'fighter', speciesId: 'human', backgroundId: 'soldier', build: { masteries: ['Longsword', 'Greatsword', 'Longbow', 'Dagger'] } }));
  assert.deepEqual(fighter.masteries, ['Longsword', 'Greatsword', 'Longbow'], 'three at level 1');
  for (let l = 2; l < 4; l++) fighter = up(R, fighter);
  const plan = levelPlan(R, fighter, { kind: 'advance', index: 0 });
  assert.deepEqual([plan.masteries.before, plan.masteries.after, plan.newMasteries], [3, 4, 1]);
  fighter = up(R, fighter, { masteries: ['Warhammer', 'Pike'] });
  assert.deepEqual(fighter.masteries, ['Longsword', 'Greatsword', 'Longbow', 'Warhammer'], 'one more, up to the count');
});

// ── Orders ─────────────────────────────────────────────────────────────────

test('Divine Order and Primal Order: proficiencies, a cantrip, Wisdom to two skills; changed and cleared by hand', () => {
  const draft = (order: BuildPicks['order'], classId = 'cleric') => draftOf(R, { classId, speciesId: 'human', backgroundId: 'acolyte', base: { str: 10, dex: 12, con: 14, int: 10, wis: 16, cha: 10 }, build: { order } });
  assert.deepEqual(ordersAt(R, R.classes.find((c) => c.id === 'cleric'), 1).map((o) => o.name), ['Protector', 'Thaumaturge']);
  assert.deepEqual(ordersAt(R, R.classes.find((c) => c.id === 'druid'), 1).map((o) => o.name), ['Magician', 'Warden']);
  assert.deepEqual(ordersAt(OLD, OLD.classes.find((c) => c.id === 'cleric'), 1), [], 'none in 2014');

  const plain = make(R, draft(null));
  const protector = make(R, draft('protector'));
  assert.match(protector.proficiencies!, /Martial Weapons, Heavy Armor \(Protector\)/);
  assert.equal((protector.traits ?? []).find((t) => t.name === 'Divine Order')?.choice, 'Protector');

  const thaum = make(R, draft('thaumaturge'));
  const wis = 3; // 16 + the acolyte's increases stay at most 18 here: +3 or +4
  assert.ok(skillBonus(thaum, 'Arcana') - skillBonus(plain, 'Arcana') >= wis, 'Wisdom added to Arcana');
  assert.equal(skillBonus(thaum, 'Religion') - skillBonus(plain, 'Religion'), skillBonus(thaum, 'Arcana') - skillBonus(plain, 'Arcana'));
  assert.equal(skillBonus(thaum, 'History'), skillBonus(plain, 'History'), 'not to other skills');
  assert.equal(orderCantrips('thaumaturge'), 1);
  assert.equal(orderCantrips('protector'), 0);
  // A low Wisdom still gives +1.
  const low = { ...thaum, abilities: { ...thaum.abilities, wis: 8 } };
  assert.equal(skillBonus(low, 'Arcana') - skillBonus({ ...plain, abilities: low.abilities }, 'Arcana'), 1, 'minimum +1');

  const magician = make(R, draft('magician', 'druid'));
  assert.ok(skillBonus(magician, 'Nature') > skillBonus({ ...magician, traits: [] }, 'Nature'));
  const warden = make(R, draft('warden', 'druid'));
  assert.match(warden.proficiencies!, /Martial Weapons, Medium Armor \(Warden\)/);

  // By hand on the sheet: Protector → Thaumaturge takes the training off; cleared, nothing's left.
  const swapped = { ...protector, ...applyOrder(protector, 'Divine Order', 'thaumaturge') };
  assert.doesNotMatch(swapped.proficiencies!, /Heavy Armor/);
  assert.equal((swapped.traits ?? []).find((t) => t.name === 'Divine Order')?.choice, 'Thaumaturge');
  const cleared = { ...swapped, ...applyOrder(swapped, 'Divine Order', null) };
  assert.equal((cleared.traits ?? []).find((t) => t.name === 'Divine Order')?.skillBonus, undefined);
  assert.equal(skillBonus(cleared, 'Arcana'), skillBonus(plain, 'Arcana'));
  assert.equal(cleared.proficiencies, plain.proficiencies);
  assert.equal(applyOrder({ proficiencies: '', traits: [] }, 'Divine Order', 'protector'), null, 'no feature: nothing changes');
});

test('the skill bonus from a feature is general: any feature can carry one, and it goes with the feature', () => {
  const pc = { abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 14 }, skills: [], expertise: [], level: 1 };
  const feature: Feature = { id: 'f', name: 'Silver Tongue', source: 'Other', text: '', skillBonus: { skills: ['Deception', 'Persuasion'], ability: 'cha', flat: 1 } };
  assert.equal(skillBonus({ ...pc, traits: [feature] }, 'Deception'), 2 + 2 + 1);
  assert.equal(skillBonus(pc, 'Deception'), 2);
});

// ── Made past level 1 = leveled one at a time ──────────────────────────────

/** A sheet's build, without ids. */
const shape = (pc: Partial<PlayerCharacter>) => ({
  level: pc.level,
  className: pc.className,
  subclass: pc.subclass,
  hp: pc.hp,
  ac: pc.ac,
  abilities: pc.abilities,
  skills: pc.skills,
  expertise: pc.expertise,
  masteries: pc.masteries,
  proficiencies: pc.proficiencies,
  slots: pc.slots,
  pact: pc.pact,
  spells: pc.spells,
  initiativeBonus: pc.initiativeBonus,
  traits: (pc.traits ?? []).map(({ id: _id, ...t }) => t),
});

const levelPicks = (classId: string, rules: Ruleset): Record<number, LevelPicks> => {
  const asi = (n: number): LevelPicks => ({ asi: { mode: 'two', picks: n % 2 ? ['dex', 'con'] : ['dex', 'wis'] } });
  const picks: Record<number, LevelPicks> = {};
  for (const l of [4, 8, 12, 16]) picks[l] = asi(l);
  if (rules === R) picks[19] = { asi: { mode: 'feat', feat: { id: 'boon-of-combat-prowess', name: 'Boon of Combat Prowess', text: '', choices: { ability: 'dex' } } } };
  else picks[19] = asi(19);
  picks[3] = { roll: 6 };
  if (classId === 'rogue') {
    picks[1] = { expertise: ['Stealth', 'Perception'] };
    picks[6] = { ...picks[6], expertise: ['Acrobatics', 'Investigation'] };
    picks[10] = { asi: { mode: 'one', picks: ['int'] } };
  }
  if (classId === 'bard') {
    picks[rules === R ? 2 : 3] = { ...picks[rules === R ? 2 : 3], expertise: ['Persuasion', 'Performance'] };
    picks[rules === R ? 9 : 10] = { expertise: ['Insight'] };
  }
  return picks;
};

for (const rules of [R, OLD]) {
  for (const classId of ['rogue', 'bard', 'fighter']) {
    test(`${rules.short}: a ${classId} made at 5, 11 and 20 is the one made at 1 and leveled a level at a time`, () => {
      const skills = classId === 'rogue' ? ['Stealth', 'Perception', 'Acrobatics', 'Investigation'] : classId === 'bard' ? ['Persuasion', 'Insight', 'History'] : ['Athletics', 'Perception'];
      const base = { str: 14, dex: 15, con: 13, int: 10, wis: 12, cha: 8 };
      const levels = levelPicks(classId, rules);
      const build: BuildPicks = { levels, masteries: ['Dagger', 'Shortsword', 'Longsword', 'Shortbow'] };
      const d = (level: number) => draftOf(rules, { level, classId, speciesId: 'human', backgroundId: rules === R ? 'soldier' : 'acolyte', classSkills: skills, base, build });
      for (const target of [5, 11, 20]) {
        const direct = make(rules, d(target));
        let stepped = make(rules, d(1));
        for (let l = 2; l <= target; l++) {
          const { roll, ...choices } = levels[l] ?? {};
          stepped = up(rules, stepped, { ...choices, ...(roll ? { hp: roll + Math.floor((stepped.abilities.con - 10) / 2) } : {}) });
        }
        // The masteries are picked at the end for the count at that level; leveled by hand, the sheet's are set the same way.
        const masteries = direct.masteries;
        assert.deepEqual(shape(direct), shape({ ...stepped, masteries }), `${classId} at ${target}`);
        assert.equal(direct.level, target);
      }
      // What was picked took: the 2024 rogue's Expertise, a rolled hit die, improvements.
      const twenty = make(rules, d(20));
      if (classId === 'rogue') assert.deepEqual(twenty.expertise, ['Stealth', 'Perception', 'Acrobatics', 'Investigation']);
      if (classId === 'bard') assert.ok(twenty.expertise.includes('Persuasion') && twenty.expertise.includes('Insight'));
      assert.ok(twenty.abilities.dex > make(rules, d(1)).abilities.dex, 'Dexterity improved');
      if (rules === R) assert.ok((twenty.traits ?? []).some((t) => t.name === 'Boon of Combat Prowess'), 'an Epic Boon at 19');
      const average = make(rules, draftOf(rules, { level: 3, classId, speciesId: 'human', backgroundId: rules === R ? 'soldier' : 'acolyte', classSkills: skills, base }));
      assert.equal(make(rules, d(3)).hp.max - average.hp.max, 6 - (classId === 'fighter' ? 6 : 5), 'level 3’s hit die typed in (6) in place of the average');
    });
  }
}

test('skipping every pick still makes the character: Level Up’s defaults (the average, the SRD subclass, scores unchanged)', () => {
  for (const rules of [R, OLD]) {
    const pc = make(rules, draftOf(rules, { level: 6, classId: 'rogue', speciesId: 'human', backgroundId: rules === R ? 'criminal' : 'acolyte', classSkills: ['Stealth', 'Perception', 'Acrobatics', 'Investigation'] }));
    assert.equal(pc.level, 6);
    assert.deepEqual(pc.expertise, []);
    assert.ok(pc.subclass, 'the SRD’s subclass');
    assert.equal(pc.masteries, undefined);
  }
});

// ── Mage Armor ─────────────────────────────────────────────────────────────

test('Mage Armor cast as a spell: Armor Class 13 + Dex unarmored, as Armor of Shadows; not in armor, not lower than one set by hand', () => {
  const info = SPELLS.find((s) => s.name === 'Mage Armor')!;
  const wizard = { name: 'Ines', level: 1, abilities: { str: 8, dex: 16, con: 12, int: 16, wis: 10, cha: 8 }, ac: 13, saves: [], skills: [], expertise: [], spellcasting: 'int', slots: [[2, 0]], inventory: [{ name: 'Quarterstaff', qty: 1, equipped: true }], traits: [], spells: [] } as unknown as PlayerCharacter;
  assert.equal(mageArmorAc(wizard), 16);
  assert.equal(shadowArmorAc(wizard, { name: 'Armor of Shadows' }), 16, 'the same calculation');
  const sent = spellCard(wizard, 'Mage Armor', info, 1, { mode: 'normal', d20Extra: '', damageExtra: '' });
  assert.equal(sent.changes?.ac, undefined, 'never set by itself: offered on the card');
  assert.deepEqual(sent.card.armor, { pcId: wizard.id, ac: 16 });
  assert.ok(sent.card.facts?.some((f) => f.label === 'Armor Class' && f.value.startsWith('13 → 16')));
  assert.deepEqual(sent.changes?.slots, [[2, 1]], 'a slot spent');
  assert.equal(spellCard({ ...wizard, inventory: [{ name: 'Leather Armor', qty: 1, equipped: true }] }, 'Mage Armor', info, 1, { mode: 'normal', d20Extra: '', damageExtra: '' }).card.armor, undefined, 'in armor: nothing');
  assert.equal(spellCard({ ...wizard, ac: 18 }, 'Mage Armor', info, 1, { mode: 'normal', d20Extra: '', damageExtra: '' }).card.armor, undefined, 'an Armor Class set by hand that’s higher stays');
  assert.equal(spellCard(wizard, 'Shield', SPELLS.find((s) => s.name === 'Shield'), 1, { mode: 'normal', d20Extra: '', damageExtra: '' }).card.armor, undefined, 'only Mage Armor');
  assert.equal(spellCard({ ...wizard, inventory: [{ name: 'Shield', qty: 1, equipped: true }] }, 'Mage Armor', info, 1, { mode: 'normal', d20Extra: '', damageExtra: '' }).card.armor?.ac, 18, 'a shield’s +2 on top');
});

// ── Manual edits survive ───────────────────────────────────────────────────

test('what’s set by hand survives Level Up: an Armor Class typed in keeps its difference, Expertise and masteries added by hand stay', () => {
  let rogue = make(R, draftOf(R, { classId: 'rogue', speciesId: 'human', backgroundId: 'criminal', classSkills: ['Stealth', 'Perception', 'Acrobatics', 'Investigation'] }));
  const computed = rogue.ac;
  rogue = { ...rogue, ac: computed + 2, expertise: ['Athletics'], masteries: ['Whip'] }; // a ring of protection, and picks of their own
  rogue = up(R, rogue, { asi: { mode: 'two', picks: [] } });
  rogue = up(R, rogue);
  rogue = up(R, rogue, { asi: { mode: 'one', picks: ['dex'] } }); // 4: Dexterity +2 moves Armor Class by 1
  assert.equal(rogue.ac, computed + 2 + 1, 'the hand-set +2 kept, the Dexterity added');
  assert.deepEqual(rogue.expertise, ['Athletics']);
  assert.deepEqual(rogue.masteries, ['Whip']);
  rogue = up(R, rogue);
  rogue = up(R, rogue, { expertise: ['Stealth'] }); // 6
  assert.deepEqual(rogue.expertise, ['Athletics', 'Stealth']);
  // An order picked on the sheet doesn't touch Armor Class or anything else typed in.
  const cleric = make(R, draftOf(R, { classId: 'cleric', speciesId: 'human', backgroundId: 'acolyte' }));
  const typed = { ...cleric, ac: 19, proficiencies: `${cleric.proficiencies}\nCartographer's Tools` };
  const after = { ...typed, ...applyOrder(typed, 'Divine Order', 'protector') };
  assert.equal(after.ac, 19);
  assert.match(after.proficiencies!, /Cartographer's Tools/);
  const back = { ...after, ...applyOrder(after, 'Divine Order', null) };
  assert.equal(back.proficiencies, typed.proficiencies, 'the line typed in stays when the order comes off');
});

// ── Languages ──────────────────────────────────────────────────────────────

test('languages a class level teaches: 2024 Deft Explorer (two, at ranger 2), 2014 Favored Enemy (one at 1, 6 and 14), each in the class table', () => {
  assert.deepEqual(languagesAt(R, { id: 'ranger' }, 2), { count: 2, feature: 'Deft Explorer' });
  assert.equal(languagesAt(R, { id: 'ranger' }, 1), null);
  assert.deepEqual([1, 6, 14].map((l) => languagesAt(OLD, { id: 'ranger' }, l)?.count), [1, 1, 1]);
  for (const rules of [R, OLD]) {
    const ranger = rules.classes.find((c) => c.id === 'ranger')!;
    for (let level = 1; level <= 20; level++) {
      const grant = languagesAt(rules, ranger, level);
      if (grant) assert.ok(ranger.levels[level - 1]!.features.some((f) => f.name.startsWith(grant.feature)), `${rules.short} ranger ${level}: ${grant.feature}`);
    }
  }
  // Onto the "Languages:" line (none twice, no more than the count), or a line of their own.
  const grant = { count: 2, feature: 'Deft Explorer' };
  assert.equal(withLanguages('Simple Weapons\nLanguages: Common, Elvish', grant, ['elvish', 'Sylvan', 'Giant', 'Orc']), 'Simple Weapons\nLanguages: Common, Elvish, Sylvan, Giant');
  assert.equal(withLanguages('Simple Weapons', grant, ['Sylvan']), 'Simple Weapons\nLanguages: Sylvan');
  assert.equal(withLanguages('Simple Weapons', grant, []), 'Simple Weapons', 'skipped: unchanged');
  assert.deepEqual(knownLanguages('Light Armor\nLanguages: Common, Draconic'), ['Common', 'Draconic']);
  assert.ok(!languageOptions(R, { proficiencies: 'Languages: Common, Draconic' }).includes('Draconic'));
  assert.ok(languageOptions(R, { proficiencies: '' }).includes('Undercommon'), 'the rare languages too');
});

test('Deft Explorer’s languages: picked at Level Up, or in the creator for a ranger made at 2 or more; skipped, set by hand', () => {
  const d = (level: number, build?: BuildPicks) => draftOf(R, { level, classId: 'ranger', speciesId: 'human', backgroundId: 'soldier', classSkills: ['Survival', 'Perception', 'Stealth'], origin: { languages: ['Elvish', 'Dwarvish'] }, build });
  const one = make(R, d(1));
  assert.equal(levelPlan(R, one, { kind: 'advance', index: 0 }).languages?.feature, 'Deft Explorer');
  const leveled = up(R, one, { languages: ['Sylvan', 'Giant'], expertise: ['Survival'] });
  assert.deepEqual(knownLanguages(leveled.proficiencies), ['Common', 'Elvish', 'Dwarvish', 'Sylvan', 'Giant']);
  assert.deepEqual(leveled.expertise, ['Survival'], 'Deft Explorer’s Expertise beside it');
  const made = make(R, d(3, { levels: { 2: { languages: ['Sylvan', 'Giant'], expertise: ['Survival'] } } }));
  assert.equal(made.proficiencies, up(R, leveled).proficiencies, 'made at 3 = leveled');
  const skipped = make(R, d(3));
  assert.deepEqual(knownLanguages(skipped.proficiencies), ['Common', 'Elvish', 'Dwarvish'], 'skipped: none added');
  // 2014: Favored Enemy's language at the ranger's first level, in the creator.
  const old = make(OLD, draftOf(OLD, { classId: 'ranger', speciesId: 'human', backgroundId: 'acolyte', build: { levels: { 1: { languages: ['Giant'] } } } }));
  assert.ok(knownLanguages(old.proficiencies).includes('Giant'));
});

// ── A caster made past level 1: invocations, arcanum, spells ────────────────

/**
 * A class made at `target` by leveling one level at a time, with picks made
 * the way a player would at each level (what Level Up asks for): new spells
 * of the class's list up to the level its table gives, a warlock's
 * invocations they qualify for, a 2014 Pact Boon, a Mystic Arcanum. Returns
 * the picks and the sheet leveled.
 */
function walk(rules: Ruleset, classId: string, target: number) {
  const listOf = (cls: string) => SPELLS.filter((s) => s.classes.includes(cls));
  const pickSpells = (cls: string, known: { name: string }[], cantrips: number, spells: number, maxLevel: number) => {
    const free = listOf(cls).filter((s) => !known.some((k) => k.name === s.name));
    return [...free.filter((s) => s.level === 0).slice(0, cantrips), ...free.filter((s) => s.level > 0 && s.level <= maxLevel).slice(0, spells)].map((s) => ({ name: s.name, level: s.level }));
  };
  const cls = rules.classes.find((c) => c.id === classId)!;
  const base = { str: 8, dex: 14, con: 13, int: 15, wis: 10, cha: 15 };
  const first = rules.spellCounts(cls, 1, base);
  const spells = pickSpells(cls.name, [], first.cantrips, first.spells, first.maxLevel);
  const levels: Record<number, LevelPicks> = {};
  const invocations = (pc: PlayerCharacter, classLevel: number, need: number, boon?: string) => {
    const out: { name: string }[] = [];
    for (const inv of rules.invocations) {
      if (out.length >= need) break;
      if (inv.learns) continue;
      const have = [...(pc.traits ?? []).map((f) => f.name), ...out.map((o) => o.name), ...(boon ? [boon] : [])];
      if (invocationStatus(inv, { level: classLevel, have, held: [...heldInvocations(pc.traits), ...out], cantrips: [] }).ok) out.push({ name: inv.name });
    }
    return out;
  };
  const d = (level: number) => draftOf(rules, { level, classId, speciesId: 'human', backgroundId: rules === R ? 'sage' : 'acolyte', base, spells, build: { levels } });
  if (classId === 'warlock' && invocationsKnown(rules, 1)) levels[1] = { invocations: invocations(make(rules, d(1)), 1, invocationsKnown(rules, 1)) };
  let pc = make(rules, d(1));
  for (let level = 2; level <= target; level++) {
    const plan = levelPlan(rules, pc, { kind: 'advance', index: 0 });
    const counts = newSpellCounts(rules, plan.cls, level - 1, level, pc.abilities, pc.abilities);
    const pick: LevelPicks = { spells: pickSpells(cls.name, pc.spells, counts.cantrips, counts.spells, counts.maxLevel) };
    if (plan.getsBoon) pick.boon = 'Pact of the Blade';
    if (plan.warlock) pick.invocations = invocations(pc, plan.classLevel, Math.max(0, plan.invocationsKnown - heldInvocations(pc.traits).length), pick.boon ?? undefined);
    if (plan.arcanum) pick.arcanumSpell = listOf(cls.name).find((s) => s.level === plan.arcanum)!.name;
    levels[level] = pick;
    pc = up(rules, pc, pick);
  }
  return { levels, stepped: pc, direct: make(rules, d(target)) };
}

/** The class's spells on a sheet (not a species' or an invocation's), cantrips and leveled. */
const classSpells = (pc: PlayerCharacter) => ({ cantrips: pc.spells.filter((s) => s.className === pc.className && s.level === 0).length, spells: pc.spells.filter((s) => s.className === pc.className && s.level > 0).length });

for (const rules of [R, OLD]) {
  for (const target of [5, 11, 17]) {
    test(`${rules.short}: a level ${target} warlock made in the creator is the one leveled a level at a time (invocations, arcanum, spells)`, () => {
      const { stepped, direct } = walk(rules, 'warlock', target);
      assert.deepEqual(shape(direct), shape(stepped));
      const warlock = rules.classes.find((c) => c.id === 'warlock')!;
      assert.equal(heldInvocations(direct.traits).length, invocationsKnown(rules, target), 'every invocation the table gives');
      const counts = rules.spellCounts(warlock, target, direct.abilities);
      assert.deepEqual(classSpells(direct), { cantrips: counts.cantrips, spells: counts.spells }, 'cantrips and spells known/prepared by the table');
      assert.ok(direct.spells.every((s) => s.level <= Math.max(counts.maxLevel, 0) || s.level === 0), 'no spell above the table’s level');
      const arcana = (direct.traits ?? []).filter((f) => arcanumLevel(f.name) !== null);
      assert.equal(arcana.length, [11, 13, 15, 17].filter((l) => l <= target).length);
      for (const f of arcana) assert.equal(SPELLS.find((s) => s.name === f.spell)?.level, arcanumLevel(f.name), `${f.name}: a spell of its level`);
      if (rules === OLD && target >= 3) assert.ok((direct.traits ?? []).some((f) => f.name === 'Pact of the Blade' && f.source === 'Pact Boon'), 'the 2014 Pact Boon');
      if (rules === R) assert.ok(heldInvocations(make(rules, draftOf(rules, { classId: 'warlock', build: { levels: { 1: { invocations: [{ name: 'Armor of Shadows' }] } } } })).traits).length === 1, '2024: an invocation at level 1');
    });
  }
  test(`${rules.short}: a level 9 wizard made in the creator is the one leveled a level at a time (spellbook or prepared spells)`, () => {
    const { stepped, direct } = walk(rules, 'wizard', 9);
    assert.deepEqual(shape(direct), shape(stepped));
    const wizard = rules.classes.find((c) => c.id === 'wizard')!;
    const counts = rules.spellCounts(wizard, 9, direct.abilities);
    assert.deepEqual(classSpells(direct), { cantrips: counts.cantrips, spells: counts.spells });
    assert.equal(counts.maxLevel, 5);
    assert.ok(direct.spells.some((s) => s.level === 5), 'a 5th-level spell picked at 9');
    if (rules === OLD) assert.equal(counts.spells, 6 + 2 * 8, '2014: six in the spellbook, two more a level');
  });
}

test('every pick skipped: a level 11 warlock is still made, with the features to read and the rest left for the sheet', () => {
  for (const rules of [R, OLD]) {
    const pc = make(rules, draftOf(rules, { level: 11, classId: 'warlock', speciesId: 'human', backgroundId: rules === R ? 'sage' : 'acolyte' }));
    assert.equal(pc.level, 11);
    assert.deepEqual(heldInvocations(pc.traits), []);
    const arcanum = (pc.traits ?? []).find((f) => arcanumLevel(f.name) === 6);
    assert.ok(arcanum, 'the Mystic Arcanum feature, to read');
    assert.equal(arcanum.spell, undefined, 'its spell set on the sheet');
    assert.equal(pc.spells.length, 0);
  }
});
