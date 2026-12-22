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
import { applyOrder, buildCharacterAt, expertiseAt, expertiseLevels, expertiseOptions, masteryOptions, orderCantrips, ordersAt, proficientWeapons, swapMastery, THIEVES_TOOLS, withExpertise, type BuildPicks, type LevelPicks } from './building';
import { RULESETS } from './index';
import { levelPlan, levelUp, type LevelChoices } from './levelUp';
import { findByRuleset } from './lookup';
import type { OriginPicks } from './srd52/origins';
import type { Ruleset } from './types';
import { mageArmorAc, shadowArmorAc } from './warlock';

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
