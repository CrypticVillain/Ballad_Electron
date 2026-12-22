import '@/lib/test-env';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createPc, createWorld, updateWorld } from '@/lib/actions';
import type { Draft } from '@/lib/compendium/classes';
import srdItems from '@/lib/compendium/srd-items.json';
import libraryItems from '@/lib/library/open5e-items.json';
import { emptyVault, live, type Abilities, type Ability, type ItemInfo, type PlayerCharacter } from '@/lib/model';
import { averageLevelHp, firstLevelHp, improve, modifier, proficiencyBonus } from '@/lib/tabletop';
import { campaignContents, copyCampaign, everything } from '@/tabletop/copy/copy';
import { useVault } from '@/stores/vault';
import { RULESETS } from './index';
import { featsOffered, levelPlan, levelUp, type LevelChoices, type LevelTarget } from './levelUp';
import { findByRuleset } from './lookup';
import { longRestBy, shortRestBy } from './rest';
import { carryingCapacityOf, featureHp, sheetArmorClass, withFeatureIncreases } from './sheet';
import type { OriginPicks } from './srd52/origins';
import type { Ruleset } from './types';

const R = RULESETS['srd-5.2'];
const OLD = RULESETS['srd-5.1'];

// Every item the app lists: the SRD 5.1's (book 'srd-2014') and the Library's (the SRD 5.2's are 'srd-2024').
const ALL_ITEMS = [...(srdItems as unknown as ItemInfo[]).map((i) => ({ ...i, book: 'srd-2014' })), ...(libraryItems as unknown as (ItemInfo & { src: string })[]).map((i) => ({ ...i, book: i.src }))];
const itemsOf = (rules: Ruleset) => (name: string) => findByRuleset(ALL_ITEMS, name, rules);

beforeEach(() => useVault.setState({ vault: emptyVault() }));

const draft2024 = (changes: Partial<Draft> & { origin?: Partial<OriginPicks> }): Draft => {
  const d = R.creation.emptyDraft(null);
  return { ...d, ...changes, origin: { ...d.origin!, ...changes.origin } };
};
const make = (rules: Ruleset, d: Draft): PlayerCharacter => createPc(null, { ...rules.creation.buildCharacter(d, itemsOf(rules)), ruleset: rules.id });

/** One level up, applied as Level Up applies it. */
const up = (rules: Ruleset, pc: PlayerCharacter, choices: LevelChoices = {}, target: LevelTarget = { kind: 'advance', index: 0 }): PlayerCharacter => ({ ...pc, ...levelUp(rules, pc, target, choices, { item: itemsOf(rules) }).changes });

const names = (pc: PlayerCharacter) => (pc.traits ?? []).map((t) => t.name);
const trait = (pc: PlayerCharacter, name: string) => (pc.traits ?? []).find((t) => t.name === name);

// ── The sheet's numbers ─────────────────────────────────────────────────

test('Armor Class: armor, a shield in either SRD’s words, Unarmored Defense, Draconic Resilience, Defense', () => {
  const s = (abilities: Partial<Abilities>, inventory: string[], traits: [string, string][] = [], rules: Ruleset = R) =>
    sheetArmorClass({ abilities: { str: 10, dex: 14, con: 16, int: 10, wis: 14, cha: 16, ...abilities }, inventory: inventory.map((name) => ({ name, qty: 1, equipped: true })), traits: traits.map(([name, text]) => ({ id: name, name, source: '', text, uses: null })) }, itemsOf(rules));
  assert.equal(s({}, []), 12, '10 + Dexterity');
  assert.equal(s({}, ['Chain Shirt', 'Shield']), 13 + 2 + 2, 'chain shirt (Dex max 2) and the SRD 5.2’s Shield, "AC 2"');
  assert.equal(s({}, ['Chain Shirt', 'Shield'], [], OLD), 17, 'the SRD 5.1’s Shield, "AC +2"');
  assert.equal(s({ dex: 18 }, ['Chain Shirt']), 15, 'medium armor: Dexterity up to 2');
  assert.equal(s({}, ['Chain Mail']), 16, 'heavy armor: no Dexterity');
  const barbarian: [string, string] = ['Unarmored Defense', 'While you aren’t wearing any armor, your base Armor Class equals 10 plus your Dexterity and Constitution modifiers. You can use a Shield and still gain this benefit.'];
  const monk: [string, string] = ['Unarmored Defense', 'While you aren’t wearing armor or wielding a Shield, your base Armor Class equals 10 plus your Dexterity and Wisdom modifiers.'];
  assert.equal(s({}, [], [barbarian]), 15);
  assert.equal(s({}, ['Shield'], [barbarian]), 17, 'a barbarian keeps it with a shield');
  assert.equal(s({}, ['Chain Mail'], [barbarian]), 16, 'not in armor');
  assert.equal(s({}, [], [monk]), 14);
  assert.equal(s({}, ['Shield'], [monk]), 14, 'a monk loses it with a shield: 10 + Dex + shield');
  assert.equal(s({}, [], [['Draconic Resilience', 'While you aren’t wearing armor, your base Armor Class equals 10 plus your Dexterity and Charisma modifiers.']]), 15, '2024');
  assert.equal(s({}, [], [['Draconic Resilience', 'When you aren’t wearing armor, your AC equals 13 + your Dexterity modifier.']], OLD), 15, '2014');
  assert.equal(s({}, ['Chain Mail'], [['Defense', '']]), 17, 'Defense: +1 in armor');
  assert.equal(s({}, [], [['Defense', '']]), 12, 'not without armor');
});

test('scores past 20: Primal Champion (2014: to 24; 2024: to 25), Body and Mind; an improvement never lowers one', () => {
  const scores = { str: 20, dex: 14, con: 18, int: 8, wis: 18, cha: 10 };
  const champ = R.classes.find((c) => c.id === 'barbarian')!.levels[19]!.features.find((f) => f.name === 'Primal Champion')!;
  assert.deepEqual(withFeatureIncreases(scores, [champ]), { ...scores, str: 24, con: 22 });
  assert.deepEqual(withFeatureIncreases({ ...scores, str: 23 }, [champ]).str, 25);
  const champ14 = OLD.classes.find((c) => c.id === 'barbarian')!.levels[19]!.features.find((f) => f.name === 'Primal Champion')!;
  assert.deepEqual(withFeatureIncreases({ ...scores, str: 22 }, [champ14]).str, 24);
  const body = R.classes.find((c) => c.id === 'monk')!.levels[19]!.features.find((f) => f.name === 'Body and Mind')!;
  assert.deepEqual(withFeatureIncreases(scores, [body]), { ...scores, dex: 18, wis: 22 });
  assert.equal(improve({ ...scores, str: 24 }, ['str', 'str']).str, 24, 'a 24 stays 24');
  assert.equal(improve(scores, ['con', 'con']).con, 20);
});

test('carrying capacity: Strength × 15, by size; Powerful Build counts one size larger', () => {
  const abilities = { str: 16, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
  assert.equal(carryingCapacityOf({ abilities }), 240);
  assert.equal(carryingCapacityOf({ abilities, size: 'Small' }), 240);
  assert.equal(carryingCapacityOf({ abilities, size: 'Tiny' }), 120);
  assert.equal(carryingCapacityOf({ abilities, size: 'Large' }), 480);
  assert.equal(carryingCapacityOf({ abilities, size: 'Medium', traits: [{ id: 'p', name: 'Powerful Build', source: 'Goliath', text: '', uses: null }] }), 480);
});

test('hit points features add: Dwarven Toughness a level, Draconic Resilience a sorcerer level', () => {
  const t = (name: string) => ({ id: name, name, source: '', text: '', uses: null });
  assert.equal(featureHp({ className: 'Fighter', level: 7, traits: [t('Dwarven Toughness')] }), 7);
  assert.equal(featureHp({ className: 'Sorcerer', classId: 'sorcerer', level: 7, traits: [t('Draconic Resilience')] }), 7);
  assert.equal(featureHp({ className: 'Sorcerer', level: 7, classes: [{ className: 'Sorcerer', classId: 'sorcerer', subclass: '', level: 4 }, { className: 'Fighter', subclass: '', level: 3 }], traits: [t('Draconic Resilience'), t('Dwarven Toughness')] }), 4 + 7);
});

// ── The 2024 creator, every class ───────────────────────────────────────

const BACKGROUNDS = ['acolyte', 'criminal', 'sage', 'soldier'];
const SPECIES: [string, string | null][] = [['dwarf', null], ['elf', 'drow'], ['human', null], ['dragonborn', 'red'], ['goliath', 'stone-giant'], ['halfling', null], ['orc', null], ['tiefling', 'infernal'], ['gnome', 'rock-gnome']];

test('the 2024 creator, each class at level 1: the 2024 class’s level 1 features, its hit points, no subclass; at 3, its subclass', () => {
  for (const [i, cls] of R.classes.entries()) {
    const [speciesId, lineage] = SPECIES[i % SPECIES.length]!;
    const d = draft2024({ classId: cls.id, speciesId, subraceId: lineage, backgroundId: BACKGROUNDS[i % 4]!, base: { str: 14, dex: 14, con: 14, int: 12, wis: 12, cha: 12 }, origin: { lineageAbility: 'cha' } });
    const pc = make(R, d);
    const con = pc.abilities.con;
    const tough = speciesId === 'dwarf' ? 1 : 0;
    assert.equal(pc.hp.max, cls.hitDie + modifier(con) + tough, `${cls.name}: the die's most + Constitution`);
    assert.equal(pc.subclass, '', `${cls.name}: no subclass at 1`);
    const classTraits = pc.traits!.filter((t) => t.source === cls.name).map((t) => t.name);
    assert.deepEqual(classTraits, cls.levels[0]!.features.map((f) => f.name), `${cls.name}: the 2024 level 1 features`);
    const old = OLD.classes.find((c) => c.id === cls.id)!;
    for (const f of old.levels[0]!.features) if (!cls.levels[0]!.features.some((x) => x.name === f.name)) assert.ok(!names(pc).includes(f.name), `${cls.name}: not the 2014 ${f.name}`);
    assert.equal(proficiencyBonus(pc.level), 2);
    const at3 = make(R, { ...d, level: 3 });
    assert.equal(at3.subclass, cls.subclass!.name, `${cls.name}: its subclass at 3`);
    assert.equal(at3.hp.max, cls.hitDie + modifier(con) + 2 * averageLevelHp(cls.hitDie, con) + 3 * tough + (cls.id === 'sorcerer' ? 3 : 0), `${cls.name} at 3`);
    assert.ok(at3.currency.gp > 0, `${cls.name}: package A's gold and the class's`);
  }
});

test('the 2024 creator: Armor Class and attacks from the SRD 5.2’s gear, Unarmored Defense, a Fighting Style feat, the class’s gold', () => {
  const base = { str: 15, dex: 14, con: 13, int: 10, wis: 12, cha: 8 };
  const barbarian = make(R, draft2024({ classId: 'barbarian', speciesId: 'goliath', subraceId: 'stone-giant', backgroundId: 'soldier', base, origin: { increases: { str: 2, con: 1 } } }));
  assert.equal(barbarian.ac, 10 + 2 + modifier(14), 'Unarmored Defense: 10 + Dex + Con');
  assert.equal(barbarian.currency.gp, 14 + 15, 'the Soldier’s package A and the Barbarian’s option A');
  const cleric = make(R, draft2024({ classId: 'cleric', speciesId: 'dwarf', backgroundId: 'acolyte', base }));
  assert.equal(cleric.ac, 13 + 2 + 2, 'chain shirt and shield');
  const ranger = make(R, draft2024({ classId: 'ranger', speciesId: 'elf', subraceId: 'wood-elf', backgroundId: 'criminal', base: { ...base, str: 8, dex: 15 }, origin: { increases: { dex: 2, con: 1 }, lineageAbility: 'wis' } }));
  const longbow = ranger.attacks.find((a) => a.name === 'Longbow')!;
  assert.equal(longbow.bonus, 2 + modifier(17), 'a longbow attacks with Dexterity (the SRD 5.2’s weapons have Ammunition, not a "Ranged" type)');
  assert.equal(ranger.ac, 12 + modifier(17), 'studded leather');
  assert.equal(ranger.speed, 35, 'Wood Elf');
  const fighter = make(R, draft2024({ classId: 'fighter', speciesId: 'human', backgroundId: 'soldier', base, origin: { style: { id: 'defense' } } }));
  assert.equal(fighter.ac, 16 + 1, 'chain mail, and Defense');
  assert.ok(fighter.traits.some((t) => t.name === 'Defense' && t.source === 'Feat'));
  const archer = make(R, draft2024({ classId: 'fighter', speciesId: 'human', backgroundId: 'soldier', base, equipment: [1], origin: { style: { id: 'archery' } } }));
  assert.equal(archer.attacks.find((a) => a.name === 'Longbow')!.bonus, 2 + modifier(14) + 2, 'Archery: +2 to ranged attacks');
  assert.equal(archer.attacks.find((a) => a.name === 'Scimitar')!.bonus, 2 + modifier(15), 'not to melee ones');
  const monk = make(R, draft2024({ classId: 'monk', speciesId: 'human', backgroundId: 'sage', base: { str: 10, dex: 15, con: 13, int: 8, wis: 14, cha: 12 }, origin: { increases: { wis: 2, con: 1 } } }));
  assert.equal(monk.ac, 10 + 2 + 3, 'Unarmored Defense: 10 + Dex + Wis');
  // A level 20 barbarian made at once: Primal Champion's +4, to 25.
  const top = make(R, draft2024({ classId: 'barbarian', speciesId: 'goliath', subraceId: 'stone-giant', backgroundId: 'soldier', base, level: 20, origin: { increases: { str: 2, con: 1 } } }));
  assert.deepEqual([top.abilities.str, top.abilities.con], [21, 18]);
});

test('the 2014 creator: Unarmored Defense, a hill dwarf’s and a draconic sorcerer’s hit points', () => {
  const d = (changes: Partial<Draft>): Draft => ({ ...OLD.creation.emptyDraft(null), base: { str: 14, dex: 14, con: 14, int: 10, wis: 14, cha: 15 }, ...changes });
  const monk = make(OLD, d({ classId: 'monk', speciesId: 'human' }));
  assert.equal(monk.ac, 10 + modifier(15) + modifier(15), 'human +1 to every score');
  const sorcerer = make(OLD, d({ classId: 'sorcerer', speciesId: 'dwarf', subraceId: 'hill-dwarf', level: 3 }));
  assert.equal(sorcerer.subclass, OLD.classes.find((c) => c.id === 'sorcerer')!.subclass!.name, 'the 2014 sorcerer’s origin at 1');
  const con = sorcerer.abilities.con;
  assert.equal(sorcerer.hp.max, firstLevelHp(6, con) + 2 * averageLevelHp(6, con) + 3 + 3, 'Dwarven Toughness and Draconic Resilience, a level each');
  assert.equal(sorcerer.ac, 13 + modifier(14), 'Draconic Resilience: 13 + Dex');
  const raised = up(OLD, sorcerer);
  assert.equal(raised.hp.max, sorcerer.hp.max + averageLevelHp(6, con) + 2, 'each feature’s point at the next level too');
});

// ── A 2024 character's whole life ───────────────────────────────────────

test('a 2024 life, 1 to 20: a dwarf barbarian, improvements at 4-16, an Epic Boon at 19, Primal Champion at 20', () => {
  let pc = make(R, draft2024({ name: 'Brakka', classId: 'barbarian', speciesId: 'dwarf', backgroundId: 'soldier', base: { str: 15, dex: 14, con: 13, int: 8, wis: 12, cha: 10 }, classSkills: ['Athletics', 'Survival'], origin: { increases: { str: 2, con: 1 } } }));
  assert.equal(pc.ac, 10 + 2 + 2, 'Unarmored Defense: Dex 14, Con 14');
  const improvements: Record<number, Ability[]> = { 4: ['con', 'con'], 8: ['str', 'con'], 12: ['con', 'con'], 16: ['dex', 'dex'] };
  for (let level = 2; level <= 20; level++) {
    const plan = levelPlan(R, pc, { kind: 'advance', index: 0 });
    assert.equal(plan.asi, [4, 8, 12, 16, 19].includes(level), `an improvement or boon at ${level}`);
    assert.equal(plan.epic, level === 19);
    const choices: LevelChoices = improvements[level] ? { asi: { mode: 'two', picks: improvements[level]! } } : level === 19 ? { asi: { mode: 'feat', feat: { id: 'boon-of-fate', name: 'Boon of Fate', text: '', choices: { ability: 'con' } } } } : {};
    if (level === 19) assert.equal(featsOffered(R, pc, 19, true)[0]!.category, 'Epic Boon');
    pc = up(R, pc, choices);
    const con = pc.abilities.con;
    assert.equal(pc.level, level);
    assert.equal(pc.hp.max, firstLevelHp(12, con) + (level - 1) * averageLevelHp(12, con) + level, `hit points at ${level}: the average, Constitution for every level, Dwarven Toughness`);
    assert.equal(pc.ac, 10 + modifier(pc.abilities.dex) + modifier(con), `Unarmored Defense follows the scores at ${level}`);
    assert.equal(trait(pc, 'Rage')!.uses!.max, R.classes[0]!.levels[level - 1]!.extra.rages, `Rage's uses at ${level}`);
    assert.equal(trait(pc, 'Stonecunning')!.uses!.max, proficiencyBonus(level), `Stonecunning grows with the Proficiency Bonus at ${level}`);
    if (level === 3) assert.equal(pc.subclass, 'Path of the Berserker');
  }
  assert.ok(names(pc).includes('Extra Attack') && names(pc).includes('Frenzy') && names(pc).includes('Intimidating Presence') && names(pc).includes('Primal Champion'));
  assert.ok(trait(pc, 'Boon of Fate') && trait(pc, 'Boon of Fate')!.source === 'Feat');
  // CON 13+1 = 14, +2 (4), +1 (8), +2 (12) = 19, +1 Boon of Fate = 20, +4 Primal Champion = 24. STR 17 +1 (8) = 18, +4 = 22.
  assert.deepEqual([pc.abilities.str, pc.abilities.con, pc.abilities.dex], [22, 24, 16]);
  assert.equal(pc.hitDie, 12);
});

test('a 2024 life, 1 to 20: a red dragonborn sage wizard, Alert at 4, Grappler at 8, Spell Recall at 19', () => {
  let pc = make(R, draft2024({ classId: 'wizard', speciesId: 'dragonborn', subraceId: 'red', backgroundId: 'sage', base: { str: 13, dex: 14, con: 13, int: 15, wis: 12, cha: 8 }, origin: { increases: { int: 2, con: 1 }, feat: { id: null, ability: 'int', spells: [{ name: 'Light', level: 0 }, { name: 'Mage Hand', level: 0 }, { name: 'Shield', level: 1 }] } } }));
  assert.ok(names(pc).includes('Magic Initiate (Wizard)'));
  assert.equal(trait(pc, 'Breath Weapon')!.roll, '1d10');
  const feats: Record<number, LevelChoices['asi']> = {
    4: { mode: 'feat', feat: { id: 'alert', name: 'Alert', text: '' } },
    8: { mode: 'feat', feat: { id: 'grappler', name: 'Grappler', text: '', choices: { ability: 'str' } } },
    12: { mode: 'one', picks: ['int'] },
    16: { mode: 'two', picks: ['con', 'dex'] },
    19: { mode: 'feat', feat: { id: 'boon-of-spell-recall', name: 'Boon of Spell Recall', text: '', choices: { ability: 'int' } } },
  };
  for (let level = 2; level <= 20; level++) {
    pc = up(R, pc, feats[level] ? { asi: feats[level] } : {});
    assert.equal(pc.slots.map(([max]) => max).join(), R.classes.find((c) => c.id === 'wizard')!.levels[level - 1]!.slots!.join(), `slots at ${level}`);
    assert.equal(trait(pc, 'Breath Weapon')!.roll, `${level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1}d10`, `Breath Weapon's dice at ${level}, the 2024 rules' (not the 2014 rules' d6s)`);
    assert.equal(trait(pc, 'Breath Weapon')!.uses!.max, proficiencyBonus(level));
    assert.equal(pc.initiativeBonus, level >= 4 ? proficiencyBonus(level) : 0, `Alert's initiative at ${level}`);
    if (level === 5) assert.ok(names(pc).includes('Draconic Flight'), 'Draconic Flight at 5');
    const con = pc.abilities.con;
    assert.equal(pc.hp.max, firstLevelHp(6, con) + (level - 1) * averageLevelHp(6, con), `hit points at ${level}`);
  }
  assert.ok(trait(pc, 'Alert') && trait(pc, 'Grappler') && trait(pc, 'Boon of Spell Recall'));
  // INT 15+2 = 17, +2 (12) = 19, +1 Spell Recall = 20. STR 13+1 Grappler = 14. CON 14+1 = 15. DEX 15.
  assert.deepEqual([pc.abilities.int, pc.abilities.str, pc.abilities.con, pc.abilities.dex], [20, 14, 15, 15]);
  assert.equal(pc.subclass, 'Evoker');
});

test('a 2024 life: a human fighter keeps Action Surge’s two uses and Indomitable’s three; Fighting Style feats from Level Up', () => {
  let pc = make(R, draft2024({ classId: 'fighter', speciesId: 'human', backgroundId: 'soldier', base: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 }, origin: { style: { id: 'defense' }, increases: { str: 2, con: 1 } } }));
  assert.equal(pc.ac, 17);
  for (let level = 2; level <= 20; level++) pc = up(R, pc, level === 7 ? { styles: [{ id: 'great-weapon-fighting', name: 'Great Weapon Fighting', text: '' }] } : {});
  assert.equal(trait(pc, 'Action Surge')!.uses!.max, 2, 'a species’ refresh no longer reads Action Surge from its words');
  assert.equal(trait(pc, 'Indomitable')!.uses!.max, 3);
  assert.equal(trait(pc, 'Second Wind')!.uses!.max, 4);
  assert.ok(trait(pc, 'Great Weapon Fighting'), 'the Champion’s Additional Fighting Style at 7: a feat');
  assert.equal(pc.ac, 17, 'Defense counted once');
});

test('a 2024 drow ranger: lineage spells at 3 and 5, a Fighting Style feat at 2, Tireless at 10 on a short rest', () => {
  let pc = make(R, draft2024({ classId: 'ranger', speciesId: 'elf', subraceId: 'drow', backgroundId: 'criminal', base: { str: 10, dex: 15, con: 14, int: 8, wis: 13, cha: 12 }, origin: { increases: { dex: 2, con: 1 }, lineageAbility: 'wis' } }));
  const plan = levelPlan(R, pc, { kind: 'advance', index: 0 });
  assert.equal(plan.styles, 1, 'Fighting Style at 2');
  pc = up(R, pc, { styles: [{ id: 'archery', name: 'Archery', text: '' }] });
  assert.ok(trait(pc, 'Archery'));
  pc = up(R, pc);
  assert.ok(pc.spells.some((s) => s.name === 'Faerie Fire') && names(pc).includes('Faerie Fire (Drow)'));
  pc = up(R, up(R, pc));
  assert.ok(pc.spells.some((s) => s.name === 'Darkness'));
  for (let level = 6; level <= 10; level++) pc = up(R, pc);
  assert.ok(names(pc).includes('Tireless'));
  const tired = { ...pc, conditions: ['Exhaustion'], exhaustion: 2 };
  assert.equal(shortRestBy(R, tired).exhaustion, 1);
  assert.equal(shortRestBy(OLD, tired).exhaustion, undefined, 'not under the 2014 rules');
});

test('Add Feature under the 2024 rules: a species trait by the origins’ mechanics; Level Up of a 2014 dwarf adds no 2024 traits', () => {
  const entry = R.features.find((f) => f.name === 'Stonecunning')!;
  const f = R.toFeature(entry, entry.source, undefined, 9, { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 });
  assert.equal(f.uses!.max, 4, 'Proficiency Bonus at 9');
  const old = make(OLD, { ...OLD.creation.emptyDraft(null), classId: 'fighter', speciesId: 'dwarf', subraceId: 'hill-dwarf' });
  const next = up(OLD, old);
  assert.ok(!names(next).includes('Dwarven Toughness') || old.traits.some((t) => t.name === 'Dwarven Toughness'));
  assert.equal(next.traits.filter((t) => t.source === 'Dwarf').length, old.traits.filter((t) => t.source === 'Dwarf').length, 'no 2024 dwarf traits');
});

test('rests: a 2024 human’s Resourceful gives Heroic Inspiration on a long rest; Copy Campaign’s rested party by its rules', () => {
  const human = make(R, draft2024({ classId: 'fighter', speciesId: 'human', backgroundId: 'soldier' }));
  assert.equal(longRestBy(R, { ...human, inspiration: false })!.inspiration, true);
  assert.equal(longRestBy(OLD, { ...human, inspiration: false })!.inspiration, undefined);
  for (const [ruleset, left] of [['srd-5.1', { 10: 3 }], ['srd-5.2', {}]] as const) {
    useVault.setState({ vault: emptyVault() });
    const { world } = createWorld({ name: 'Lantern', section: 'tabletop' });
    updateWorld(world.id, { tabletop: { ...useVault.getState().vault.worlds[world.id]!.tabletop!, ruleset } });
    createPc(world.id, { name: 'Ines', className: 'Fighter', classId: 'fighter', level: 10, hitDie: 10, hitDiceUsed: { 10: 8 }, conditions: ['Exhaustion', 'Poisoned'], exhaustion: 2 });
    const vault = useVault.getState().vault;
    const { vault: next, world: copy } = copyCampaign(vault, world.id, { ...everything(campaignContents(vault, world.id), 'Lantern II'), restParty: true });
    const rested = live(next.pcs).find((p) => p.worldId === copy.id)!;
    assert.deepEqual(rested.hitDiceUsed, left, `${ruleset}: hit dice back`);
    assert.deepEqual(rested.conditions, []);
  }
});
