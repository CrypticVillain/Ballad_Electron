import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Draft } from '@/lib/compendium/classes';
import srdItems from '@/lib/compendium/srd-items.json';
import type { ItemInfo, PlayerCharacter } from '@/lib/model';
import { RULESETS } from '../index';
import {
  BACKGROUNDS_2024,
  FEATS_2024,
  featAllowed,
  featBlockers,
  featById,
  featChoicesValid,
  featPrerequisite,
  featScores,
  increasesValid,
  keptIncreases,
  originMechanics,
  originLevelUp,
  ORIGIN_FEATURES,
  refreshOriginFeatures,
  SPECIES_2024,
  speciesById,
  speciesSpells,
  speciesTraits,
  takeFeat,
  type OriginPicks,
} from './origins';

const R = RULESETS['srd-5.2'];
const OLD = RULESETS['srd-5.1'];
const ITEMS = srdItems as unknown as ItemInfo[];
const item = (name: string) => ITEMS.find((i) => i.name.toLowerCase() === name.toLowerCase());
const scores = { str: 10, dex: 14, con: 14, int: 10, wis: 12, cha: 16 };
const draft = (changes: Partial<Draft> & { origin?: Partial<OriginPicks> } = {}): Draft => {
  const d = R.creation.emptyDraft(null);
  return { ...d, ...changes, origin: { ...d.origin!, ...changes.origin } };
};
const pc = (changes: Partial<PlayerCharacter> = {}): PlayerCharacter =>
  ({ id: 'p', worldId: null, name: 'T', player: '', species: '', className: 'Fighter', classId: 'fighter', subclass: '', background: '', level: 4, abilities: { ...scores }, saves: [], skills: [], expertise: [], hp: { max: 30, current: 30, temp: 0 }, ac: 16, speed: 30, initiativeBonus: 0, slots: [], deathSaves: { successes: 0, failures: 0 }, inspiration: false, conditions: [], attacks: [], spells: [], inventory: [], features: '', notes: '', traits: [], ...changes }) as PlayerCharacter;

// ── Species ─────────────────────────────────────────────────────────────

test('the SRD 5.2’s nine species: size and speed, no ability bonuses, Common and two languages to pick', () => {
  assert.deepEqual(SPECIES_2024.map((s) => s.name), ['Dragonborn', 'Dwarf', 'Elf', 'Gnome', 'Goliath', 'Halfling', 'Human', 'Orc', 'Tiefling']);
  assert.equal(R.species, SPECIES_2024);
  for (const s of SPECIES_2024) {
    assert.deepEqual(s.bonuses, {}, `${s.name}: no ability bonuses in 2024`);
    assert.equal(s.bonusChoice, null);
    assert.deepEqual(s.languages, ['Common']);
    assert.ok(!s.traits.some((t) => t.name === 'Size' || t.name === 'Speed'), 'size and speed are fields, not traits');
  }
  assert.equal(speciesById('goliath')!.speed, 35);
  assert.deepEqual(speciesById('human')!.sizes, ['Medium', 'Small']);
  assert.deepEqual(speciesById('tiefling')!.sizes, ['Medium', 'Small']);
  assert.deepEqual(speciesById('gnome')!.sizes, ['Small']);
  assert.deepEqual(speciesById('halfling')!.sizes, ['Small']);
  assert.deepEqual(speciesById('elf')!.skillChoice, { choose: 1, from: ['Insight', 'Perception', 'Survival'] }, 'Keen Senses');
  assert.equal(speciesById('human')!.skillChoice!.choose, 1, 'Skillful');
  assert.equal(speciesById('human')!.skillChoice!.from.length, 18);
});

test('lineages: Elf, Tiefling and Gnome cast with a picked ability; Dragonborn and Goliath ancestries', () => {
  const lineages = (id: string) => speciesById(id)!.lineage!.options.map((o) => o.name);
  assert.deepEqual(lineages('elf'), ['Drow', 'High Elf', 'Wood Elf']);
  assert.deepEqual(lineages('tiefling'), ['Abyssal', 'Chthonic', 'Infernal']);
  assert.deepEqual(lineages('gnome'), ['Forest Gnome', 'Rock Gnome']);
  assert.equal(lineages('dragonborn').length, 10);
  assert.deepEqual(lineages('goliath'), ['Cloud Giant', 'Fire Giant', 'Frost Giant', 'Hill Giant', 'Stone Giant', 'Storm Giant']);
  for (const id of ['elf', 'tiefling', 'gnome']) assert.equal(speciesById(id)!.lineage!.spellcasting, true);
  for (const id of ['dragonborn', 'goliath']) assert.equal(speciesById(id)!.lineage!.spellcasting, false);
  for (const id of ['dwarf', 'halfling', 'human', 'orc']) assert.equal(speciesById(id)!.lineage, null);
  // As subraces too, for anything that lists them.
  assert.deepEqual(speciesById('elf')!.subraces.map((s) => s.id), ['drow', 'high-elf', 'wood-elf']);
});

test('a lineage’s spells at levels 1, 3 and 5; Tiefling’s Thaumaturgy', () => {
  const elf = speciesById('elf');
  assert.deepEqual(speciesSpells(elf, 'drow', 1), [{ name: 'Dancing Lights', level: 0 }]);
  assert.deepEqual(speciesSpells(elf, 'drow', 3), [{ name: 'Dancing Lights', level: 0 }, { name: 'Faerie Fire', level: 1 }]);
  assert.deepEqual(speciesSpells(elf, 'wood-elf', 5).map((s) => s.name), ['Druidcraft', 'Longstrider', 'Pass without Trace']);
  assert.deepEqual(speciesSpells(speciesById('tiefling'), 'infernal', 5), [{ name: 'Fire Bolt', level: 0 }, { name: 'Thaumaturgy', level: 0 }, { name: 'Hellish Rebuke', level: 1 }, { name: 'Darkness', level: 2 }]);
  assert.deepEqual(speciesSpells(speciesById('tiefling'), null, 1), [{ name: 'Thaumaturgy', level: 0 }]);
  assert.deepEqual(speciesSpells(speciesById('gnome'), 'rock-gnome', 1).map((s) => s.name), ['Mending', 'Prestidigitation']);
  assert.deepEqual(speciesSpells(speciesById('gnome'), 'forest-gnome', 1).map((s) => s.name), ['Minor Illusion', 'Speak with Animals'], 'always prepared from level 1');
  assert.deepEqual(speciesSpells(speciesById('dwarf'), null, 20), []);
});

test('species traits at a level: lineage picked, ancestries named, later traits once reached, free spells', () => {
  const names = (id: string, lineageId: string | null, level: number) => speciesTraits(speciesById(id)!, { lineageId, lineageAbility: 'wis' }, level).map((t) => t.name);
  assert.deepEqual(names('dragonborn', 'red', 1), ['Draconic Ancestry', 'Breath Weapon', 'Damage Resistance', 'Darkvision']);
  assert.ok(names('dragonborn', 'red', 5).includes('Draconic Flight'));
  const red = speciesTraits(speciesById('dragonborn')!, { lineageId: 'red' }, 1);
  assert.match(red.find((t) => t.name === 'Breath Weapon')!.text, /Red \(Fire\)/);
  assert.match(red.find((t) => t.name === 'Damage Resistance')!.text, /Red \(Fire\)/);
  assert.ok(!names('goliath', 'stone-giant', 4).includes('Large Form'));
  assert.deepEqual(names('goliath', 'stone-giant', 5), ["Stone's Endurance", 'Large Form', 'Powerful Build']);
  assert.deepEqual(names('elf', 'drow', 5), ['Darkvision', 'Elven Lineage: Drow', 'Fey Ancestry', 'Keen Senses', 'Trance', 'Faerie Fire (Drow)', 'Darkness (Drow)']);
  const drow = speciesTraits(speciesById('elf')!, { lineageId: 'drow', lineageAbility: 'wis' }, 1);
  assert.match(drow.find((t) => t.name === 'Darkvision')!.text, /120 feet/);
  assert.match(drow.find((t) => t.name === 'Elven Lineage: Drow')!.text, /Spellcasting ability: Wisdom\./);
  assert.ok(names('elf', null, 1).includes('Elven Lineage'), 'no lineage yet: the choice as the SRD words it');
  assert.ok(names('gnome', 'forest-gnome', 1).includes('Speak with Animals (Forest Gnome)'));
});

test('every species trait with uses or dice, as the SRD 5.2 counts them', () => {
  const m = (name: string, level: number, text = '') => originMechanics(name, text, level, scores);
  // Breath Weapon: 1d10, +1d10 at 5, 11 and 17; Proficiency Bonus uses a Long Rest.
  assert.deepEqual(m('Breath Weapon', 1), { uses: { max: 2, used: 0, reset: 'long' }, roll: '1d10', action: 'action' });
  assert.deepEqual([5, 11, 17].map((l) => m('Breath Weapon', l).roll), ['2d10', '3d10', '4d10']);
  assert.equal(m('Breath Weapon', 17).uses!.max, 6);
  assert.deepEqual(m('Stonecunning', 9), { uses: { max: 4, used: 0, reset: 'long' }, action: 'bonus' });
  assert.deepEqual(m('Adrenaline Rush', 1), { uses: { max: 2, used: 0, reset: 'short' }, action: 'bonus' }, 'back on a Short or Long Rest');
  assert.deepEqual(m('Relentless Endurance', 1), { uses: { max: 1, used: 0, reset: 'long' }, action: 'passive' });
  assert.deepEqual(m('Draconic Flight', 5), { uses: { max: 1, used: 0, reset: 'long' }, action: 'bonus' });
  assert.deepEqual(m('Large Form', 5), { uses: { max: 1, used: 0, reset: 'long' }, action: 'bonus' });
  assert.deepEqual(m("Cloud's Jaunt", 1), { uses: { max: 2, used: 0, reset: 'long' }, action: 'bonus' });
  assert.equal(m("Fire's Burn", 1).roll, '1d10');
  assert.equal(m("Frost's Chill", 1).roll, '1d6');
  assert.equal(m("Hill's Tumble", 1).uses!.max, 2);
  assert.deepEqual(m("Stone's Endurance", 5), { uses: { max: 3, used: 0, reset: 'long' }, roll: '1d12+2', action: 'reaction' }, 'plus the Constitution modifier');
  assert.deepEqual(m("Storm's Thunder", 1), { uses: { max: 2, used: 0, reset: 'long' }, roll: '1d8', action: 'reaction' });
  assert.deepEqual(m('Faerie Fire (Drow)', 3), { uses: { max: 1, used: 0, reset: 'long' }, action: 'action' });
  assert.equal(m('Speak with Animals (Forest Gnome)', 9).uses!.max, 4, 'Proficiency Bonus times');
  assert.deepEqual(m('Magic Initiate (Cleric)', 1).uses, { max: 1, used: 0, reset: 'long' });
  assert.deepEqual(m('Boon of Fate', 19), { uses: { max: 1, used: 0, reset: 'short' }, roll: '2d4', action: 'passive' });
  assert.deepEqual(m('Luck', 1, 'When you roll a 1 on the d20 of a D20 Test, you can reroll the die.'), { uses: null, action: 'passive' });
  // The 2014 rules' Breath Weapon (2d6, a Short Rest) isn't the 2024 one.
  const refreshed = refreshOriginFeatures([{ id: 'b', name: 'Breath Weapon', source: 'Dragonborn', text: '', uses: { max: 2, used: 2, reset: 'long' }, roll: '1d10' }], 11, scores);
  assert.deepEqual([refreshed[0]!.roll, refreshed[0]!.uses], ['3d10', { max: 4, used: 2, reset: 'long' }]);
});

// ── Backgrounds ─────────────────────────────────────────────────────────

test('the SRD 5.2’s four backgrounds: three abilities, an Origin feat, two skills, a tool, package A or 50 GP', () => {
  assert.equal(R.backgrounds, BACKGROUNDS_2024);
  assert.deepEqual(BACKGROUNDS_2024.map((b) => [b.name, b.abilities, b.feat, b.featList ?? null, b.skills, b.tool, b.gold, b.otherGold]), [
    ['Acolyte', ['int', 'wis', 'cha'], 'magic-initiate', 'Cleric', ['Insight', 'Religion'], "Calligrapher's Supplies", 8, 50],
    ['Criminal', ['dex', 'con', 'int'], 'alert', null, ['Sleight of Hand', 'Stealth'], "Thieves' Tools", 16, 50],
    ['Sage', ['con', 'int', 'wis'], 'magic-initiate', 'Wizard', ['Arcana', 'History'], "Calligrapher's Supplies", 8, 50],
    ['Soldier', ['str', 'dex', 'con'], 'savage-attacker', null, ['Athletics', 'Intimidation'], 'Gaming Set', 14, 50],
  ]);
  for (const b of BACKGROUNDS_2024) assert.equal(featById(b.feat)!.category, 'Origin', `${b.name}'s feat is an Origin feat`);
  assert.equal(BACKGROUNDS_2024.find((b) => b.id === 'soldier')!.toolChoice, true, 'a kind of gaming set');
  assert.deepEqual(BACKGROUNDS_2024.find((b) => b.id === 'acolyte')!.equipment.map((e) => e.name), ["Calligrapher's Supplies", 'Book (prayers)', 'Holy Symbol', 'Parchment (one sheet)', 'Robes']);
});

test('each background’s increases: +2 and +1, or +1 to all three, only among its three', () => {
  for (const b of BACKGROUNDS_2024) {
    const [a, c, e] = b.abilities as [never, never, never];
    assert.ok(increasesValid({ [a]: 2, [c]: 1 }, b.abilities), `${b.name} +2/+1`);
    assert.ok(increasesValid({ [e]: 2, [a]: 1 }, b.abilities));
    assert.ok(increasesValid({ [a]: 1, [c]: 1, [e]: 1 }, b.abilities), `${b.name} +1/+1/+1`);
    assert.ok(!increasesValid({ [a]: 2, [c]: 2 }, b.abilities), 'two +2s');
    assert.ok(!increasesValid({ [a]: 3 }, b.abilities), '+3');
    assert.ok(!increasesValid({ [a]: 2 }, b.abilities), 'only +2');
    assert.ok(!increasesValid({ [a]: 1, [c]: 1 }, b.abilities), 'only two');
    const outside = (['str', 'dex', 'con', 'int', 'wis', 'cha'] as const).find((x) => !b.abilities.includes(x))!;
    assert.ok(!increasesValid({ [a]: 2, [outside]: 1 }, b.abilities), `${b.name}: not ${outside}`);
    assert.deepEqual(keptIncreases({ [a]: 2, [outside]: 1 }, b.abilities)[outside], 0, 'what’s outside is dropped');
  }
  assert.deepEqual(keptIncreases({ str: 2, dex: 2, con: 1 }, ['str', 'dex', 'con']), { str: 2, dex: 0, con: 1, int: 0, wis: 0, cha: 0 }, 'one +2, three in all');
});

test('the creator adds the background’s increases, none above 20', () => {
  const d = draft({ backgroundId: 'soldier', base: { str: 19, dex: 14, con: 13, int: 8, wis: 10, cha: 12 }, origin: { increases: { str: 2, con: 1 } } });
  assert.deepEqual(R.creation.abilityBonusesOf(d), { str: 2, dex: 0, con: 1, int: 0, wis: 0, cha: 0 });
  assert.deepEqual(R.creation.finalScores(d), { str: 20, dex: 14, con: 14, int: 8, wis: 10, cha: 12 });
  // Species give nothing in 2024.
  assert.deepEqual(R.creation.abilityBonusesOf(draft({ speciesId: 'dwarf' })), { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 });
  // Changing background keeps only what the new one allows.
  assert.deepEqual(R.creation.abilityBonusesOf({ ...d, backgroundId: 'sage' }), { str: 0, dex: 0, con: 1, int: 0, wis: 0, cha: 0 });
  // A background of your own: any three.
  assert.equal(R.creation.abilityBonusesOf(draft({ customBackground: 'Lighthouse Keeper', origin: { increases: { cha: 2, wis: 1 } } })).cha, 2);
});

// ── Feats ───────────────────────────────────────────────────────────────

test('every SRD 5.2 feat, by category, with its prerequisites and repeatability', () => {
  assert.equal(R.feats, FEATS_2024);
  const by = (c: string) => FEATS_2024.filter((f) => f.category === c).map((f) => f.name);
  assert.deepEqual(by('Origin'), ['Alert', 'Magic Initiate', 'Savage Attacker', 'Skilled']);
  assert.deepEqual(by('General'), ['Ability Score Improvement', 'Grappler']);
  assert.deepEqual(by('Fighting Style'), ['Archery', 'Defense', 'Great Weapon Fighting', 'Two-Weapon Fighting']);
  assert.equal(by('Epic Boon').length, 7);
  assert.deepEqual(FEATS_2024.filter((f) => f.repeatable).map((f) => f.id), ['magic-initiate', 'skilled', 'ability-score-improvement']);
  assert.deepEqual(featPrerequisite(featById('grappler')!), { level: 4, abilities: ['str', 'dex'], feature: null });
  assert.deepEqual(featPrerequisite(featById('boon-of-spell-recall')!), { level: 19, abilities: [], feature: 'Spellcasting' });
  assert.deepEqual(featPrerequisite(featById('archery')!), { level: 1, abilities: [], feature: 'Fighting Style' });
  assert.deepEqual(featPrerequisite(featById('alert')!), { level: 1, abilities: [], feature: null });
  for (const f of FEATS_2024) assert.ok(f.text.length > 40, `${f.name} has its words`);
});

test('featAllowed: level, scores, features, and taken already', () => {
  const f = (id: string) => featById(id)!;
  assert.ok(featAllowed(pc({ level: 1 }), f('alert')));
  assert.deepEqual(featBlockers(pc({ level: 3 }), f('ability-score-improvement')), ['Level 4+']);
  assert.ok(featAllowed(pc({ level: 4 }), f('ability-score-improvement')));
  assert.ok(featAllowed(pc({ level: 4, traits: [{ id: 'a', name: 'Ability Score Improvement', source: 'Feat', text: '' }] }), f('ability-score-improvement')), 'repeatable');
  assert.deepEqual(featBlockers(pc({ abilities: { ...scores, str: 12, dex: 12 } }), f('grappler')), ['Strength or Dexterity 13+']);
  assert.ok(featAllowed(pc({ abilities: { ...scores, str: 8, dex: 13 } }), f('grappler')));
  assert.deepEqual(featBlockers(pc({ level: 4, traits: [{ id: 'g', name: 'Grappler', source: 'Feat', text: '' }] }), f('grappler')), ['Already taken']);
  assert.deepEqual(featBlockers(pc({ level: 19, classId: 'fighter' }), f('boon-of-spell-recall')), ['Spellcasting Feature']);
  assert.ok(featAllowed(pc({ level: 19, classId: 'wizard', className: 'Wizard' }), f('boon-of-spell-recall')));
  assert.ok(featAllowed(pc({ level: 19, classId: 'custom', traits: [{ id: 's', name: 'Pact Magic', source: 'Warlock', text: '' }] }), f('boon-of-spell-recall')));
  assert.deepEqual(featBlockers(pc({ level: 18 }), f('boon-of-truesight')), ['Level 19+']);
  assert.ok(featAllowed(pc({ classId: 'fighter', level: 1 }), f('defense')), 'a fighter has Fighting Style at 1');
  assert.deepEqual(featBlockers(pc({ classId: 'paladin', className: 'Paladin', level: 1 }), f('defense')), ['Fighting Style Feature'], 'a paladin at 2');
  assert.ok(featAllowed(pc({ classId: 'rogue', className: 'Rogue', traits: [{ id: 'x', name: 'Fighting Style', source: 'Rogue', text: '' }] }), f('archery')));
  // Magic Initiate again, but not with a list taken.
  const mi = (lists: string[]) => pc({ traits: lists.map((l) => ({ id: l, name: `Magic Initiate (${l})`, source: 'Feat', text: '' })) });
  assert.ok(featAllowed(mi(['Cleric', 'Wizard']), f('magic-initiate')));
  assert.deepEqual(featBlockers(mi(['Cleric', 'Druid', 'Wizard']), f('magic-initiate')), ['Taken with every spell list']);
  // A multiclass character: any of their classes.
  assert.ok(featAllowed(pc({ level: 19, classId: 'fighter', classes: [{ className: 'Fighter', classId: 'fighter', subclass: '', level: 18 }, { className: 'Wizard', classId: 'wizard', subclass: '', level: 1 }] }), f('boon-of-spell-recall')));
});

test('each feat’s choices and ability increases', () => {
  const f = (id: string) => featById(id)!;
  assert.ok(featChoicesValid(f('ability-score-improvement'), { increases: { str: 2 } }));
  assert.ok(featChoicesValid(f('ability-score-improvement'), { increases: { str: 1, con: 1 } }));
  assert.ok(!featChoicesValid(f('ability-score-improvement'), { increases: { str: 2, con: 1 } }));
  assert.deepEqual(featScores({ ...scores, str: 19 }, f('ability-score-improvement'), { increases: { str: 2 } }).str, 20, 'no higher than 20');
  assert.equal(featScores(scores, f('grappler'), { ability: 'dex' }).dex, 15);
  assert.equal(featScores(scores, f('grappler'), { ability: 'cha' }).cha, 16, 'only Strength or Dexterity');
  assert.ok(!featChoicesValid(f('grappler'), { ability: 'cha' }));
  assert.equal(featScores({ ...scores, cha: 20 }, f('boon-of-fate'), { ability: 'cha' }).cha, 21, 'an Epic Boon goes to 30');
  assert.equal(featScores({ ...scores, cha: 30 }, f('boon-of-fate'), { ability: 'cha' }).cha, 30);
  assert.ok(featChoicesValid(f('skilled'), { proficiencies: ['Arcana', 'Stealth', "Thieves' Tools"] }));
  assert.ok(!featChoicesValid(f('skilled'), { proficiencies: ['Arcana', 'Arcana', 'Stealth'] }));
  const spells = [{ name: 'Guidance', level: 0 }, { name: 'Light', level: 0 }, { name: 'Bless', level: 1 }];
  assert.ok(featChoicesValid(f('magic-initiate'), { list: 'Cleric', ability: 'wis', spells }));
  assert.ok(!featChoicesValid(f('magic-initiate'), { list: 'Cleric', ability: 'str', spells }), 'Intelligence, Wisdom or Charisma');
  assert.ok(!featChoicesValid(f('magic-initiate'), { list: 'Cleric', ability: 'wis', spells: spells.slice(0, 2) }));
  for (const id of ['alert', 'savage-attacker', 'archery', 'defense']) assert.ok(featChoicesValid(f(id), {}));
});

test('takeFeat: what each feat does to a sheet', () => {
  const f = (id: string) => featById(id)!;
  const alert = takeFeat(pc({ level: 5 }), f('alert'));
  assert.equal(alert.initiativeBonus, 3, 'the Proficiency Bonus');
  assert.deepEqual(alert.traits!.map((t) => [t.name, t.source]), [['Alert', 'Feat']]);
  // Ability Score Improvement on Constitution: hit points for every level.
  const asi = takeFeat(pc({ level: 4, abilities: { ...scores, con: 15 } }), f('ability-score-improvement'), { increases: { con: 1, str: 1 } });
  assert.deepEqual([asi.abilities!.con, asi.abilities!.str, asi.hp!.max], [16, 11, 34]);
  const skilled = takeFeat(pc({ skills: ['Arcana'], proficiencies: 'Light Armor' }), f('skilled'), { proficiencies: ['Arcana', 'Stealth', "Thieves' Tools"] });
  assert.deepEqual(skilled.skills, ['Arcana', 'Stealth']);
  assert.equal(skilled.proficiencies, "Light Armor\nThieves' Tools");
  const mi = takeFeat(pc(), f('magic-initiate'), { list: 'Wizard', ability: 'int', spells: [{ name: 'Fire Bolt', level: 0 }, { name: 'Light', level: 0 }, { name: 'Sleep', level: 1 }] });
  assert.deepEqual(mi.spells!.map((s) => s.name), ['Fire Bolt', 'Light', 'Sleep']);
  assert.equal(mi.spellcasting, 'int', 'a sheet with none casts with the feat’s');
  assert.equal(mi.traits![0]!.name, 'Magic Initiate (Wizard)');
  assert.deepEqual(mi.traits![0]!.uses, { max: 1, used: 0, reset: 'long' });
  assert.equal(takeFeat(pc({ spellcasting: 'wis' }), f('magic-initiate'), { list: 'Wizard', ability: 'int', spells: [] }).spellcasting, undefined);
  const armored = pc({ ac: 16, inventory: [{ name: 'Chain Mail', qty: 1, equipped: true }] });
  assert.equal(takeFeat(armored, f('defense'), {}, item).ac, 17);
  assert.equal(takeFeat(pc({ ac: 12, inventory: [{ name: 'Shield', qty: 1, equipped: true }] }), f('defense'), {}, item).ac, undefined, 'a shield isn’t armor');
  const archer = takeFeat(pc({ attacks: [{ name: 'Longbow', bonus: 5, damage: '1d8+3' }, { name: 'Longsword', bonus: 5, damage: '1d8+3' }] }), f('archery'), {}, item);
  assert.deepEqual(archer.attacks!.map((a) => a.bonus), [7, 5]);
  assert.equal(takeFeat(pc({ level: 19 }), f('boon-of-truesight'), { ability: 'wis' }).abilities!.wis, 13);
});

test('originLevelUp: a species’ later traits and spells, Dwarven Toughness, Alert growing', () => {
  const drow = R.creation.buildCharacter(draft({ level: 2, speciesId: 'elf', subraceId: 'drow', classId: 'fighter', origin: { lineageAbility: 'cha' } }), item) as PlayerCharacter;
  const at3 = originLevelUp(drow, 3);
  assert.deepEqual(at3.spells!.map((s) => s.name), ['Dancing Lights', 'Faerie Fire']);
  assert.ok(at3.traits!.some((t) => t.name === 'Faerie Fire (Drow)' && t.uses?.max === 1));
  const dragon = R.creation.buildCharacter(draft({ level: 4, speciesId: 'dragonborn', subraceId: 'gold', classId: 'fighter' }), item) as PlayerCharacter;
  const at5 = originLevelUp(dragon, 5);
  assert.ok(at5.traits!.some((t) => t.name === 'Draconic Flight'));
  assert.equal(at5.traits!.find((t) => t.name === 'Breath Weapon')!.roll, '2d10');
  assert.equal(at5.traits!.find((t) => t.name === 'Breath Weapon')!.uses!.max, 3);
  const dwarf = R.creation.buildCharacter(draft({ level: 4, speciesId: 'dwarf', classId: 'fighter', backgroundId: 'criminal' }), item) as PlayerCharacter;
  const d5 = originLevelUp(dwarf, 5);
  assert.equal(d5.hp!.max, dwarf.hp.max + 1);
  assert.equal(d5.initiativeBonus, dwarf.initiativeBonus + 1, 'Alert: the Proficiency Bonus went up');
  assert.deepEqual(originLevelUp(pc({ speciesId: undefined }), 5), {}, 'nothing for a character not built from the SRD 5.2’s species');
});

// ── Creation ────────────────────────────────────────────────────────────

test('the 2024 creator: steps in the 2024 order, increases from the background', () => {
  assert.deepEqual(R.creation.steps, ['basics', 'class', 'background', 'species', 'abilities', 'equipment', 'spells', 'review']);
  assert.equal(R.creation.abilityBonuses, 'background');
  assert.notEqual(R.creation, OLD.creation);
  assert.deepEqual(OLD.creation.steps, ['basics', 'species', 'class', 'background', 'abilities', 'equipment', 'spells', 'review'], 'the 2014 creator as it was');
  assert.equal(OLD.creation.abilityBonuses, 'species');
  assert.equal(R.creation.emptyDraft(null).origin!.gear, 'A');
});

test('a 2024 character end to end: a human soldier fighter with Skilled', () => {
  const d = draft({
    name: ' Kestrel ',
    level: 1,
    classId: 'fighter',
    classSkills: ['Perception', 'Survival'],
    backgroundId: 'soldier',
    backgroundSkills: ['Athletics', 'Intimidation'],
    speciesId: 'human',
    speciesSkills: ['Insight'],
    base: { str: 15, dex: 12, con: 14, int: 10, wis: 12, cha: 9 },
    origin: { increases: { str: 2, con: 1 }, tool: 'Dice Set', size: 'Small', languages: ['Dwarvish', 'Giant'], alignment: 'Chaotic Good', versatile: { id: 'skilled', proficiencies: ['Acrobatics', 'History', "Navigator's Tools"] } },
  });
  const sheet = R.creation.buildCharacter(d, item);
  assert.equal(sheet.name, 'Kestrel');
  assert.deepEqual([sheet.species, sheet.className, sheet.background, sheet.size, sheet.alignment], ['Human', 'Fighter', 'Soldier', 'Small', 'Chaotic Good']);
  assert.deepEqual(sheet.abilities, { str: 17, dex: 12, con: 15, int: 10, wis: 12, cha: 9 });
  assert.deepEqual(sheet.skills, ['Insight', 'Perception', 'Survival', 'Athletics', 'Intimidation', 'Acrobatics', 'History']);
  assert.equal(sheet.hp!.max, 12, 'd10 + Constitution');
  assert.equal(sheet.inspiration, true, 'Resourceful');
  assert.equal(sheet.initiativeBonus, 0);
  assert.match(sheet.proficiencies!, /Dice Set, Navigator's Tools\nLanguages: Common, Dwarvish, Giant$/);
  const feats = sheet.traits!.filter((t) => t.source === 'Feat').map((t) => t.name);
  assert.deepEqual(feats, ['Savage Attacker', 'Skilled']);
  assert.ok(sheet.traits!.some((t) => t.name === 'Resourceful' && t.source === 'Human'));
  assert.ok(sheet.inventory!.some((it) => it.name === 'Dice Set'), 'the gaming set picked, in package A');
  assert.ok(sheet.inventory!.some((it) => it.name === 'Spear'));
  assert.equal(sheet.currency!.gp, 14 + 4, 'the Soldier’s package A, and the Fighter’s option A’s 4 GP');
  assert.equal(sheet.ruleset, undefined, 'the caller stamps it');
  // Package B: 50 GP and none of the background's gear.
  const b = R.creation.buildCharacter({ ...d, origin: { ...d.origin!, gear: 'B' } }, item);
  assert.equal(b.currency!.gp, 50 + 4);
  assert.ok(!b.inventory!.some((it) => it.name === 'Spear'));
});

test('a 2024 caster end to end: a Drow sage wizard, Magic Initiate and lineage spells, Alert from a criminal dwarf', () => {
  const d = draft({
    level: 3,
    classId: 'wizard',
    backgroundId: 'sage',
    speciesId: 'elf',
    subraceId: 'drow',
    speciesSkills: ['Perception'],
    base: { str: 8, dex: 14, con: 12, int: 15, wis: 10, cha: 13 },
    spells: [{ name: 'Fire Bolt', level: 0 }, { name: 'Magic Missile', level: 1 }],
    origin: { increases: { int: 1, con: 1, wis: 1 }, lineageAbility: 'int', feat: { id: null, ability: 'int', spells: [{ name: 'Mage Hand', level: 0 }, { name: 'Fire Bolt', level: 0 }, { name: 'Find Familiar', level: 1 }] } },
  });
  const sheet = R.creation.buildCharacter(d, item);
  assert.deepEqual(sheet.abilities, { str: 8, dex: 14, con: 13, int: 16, wis: 11, cha: 13 });
  assert.deepEqual(sheet.spells!.map((s) => [s.name, s.className ?? null]), [['Fire Bolt', 'Wizard'], ['Magic Missile', 'Wizard'], ['Dancing Lights', null], ['Faerie Fire', null], ['Mage Hand', null], ['Find Familiar', null]], 'no repeats; the class’s noted');
  assert.equal(sheet.spellcasting, 'int');
  assert.ok(sheet.traits!.some((t) => t.name === 'Magic Initiate (Wizard)' && t.source === 'Feat'));
  assert.ok(sheet.traits!.some((t) => t.name === 'Faerie Fire (Drow)'));
  assert.equal(sheet.lineageId, 'drow');
  assert.equal(sheet.speed, 30);
  assert.equal(R.creation.buildCharacter({ ...d, subraceId: 'wood-elf' }, item).speed, 35, 'Wood Elf');

  const dwarf = R.creation.buildCharacter(draft({ level: 3, classId: 'rogue', backgroundId: 'criminal', speciesId: 'dwarf', base: { str: 10, dex: 15, con: 14, int: 12, wis: 10, cha: 8 }, origin: { increases: { dex: 2, con: 1 } } }), item);
  assert.equal(dwarf.initiativeBonus, 2, 'Alert');
  assert.equal(dwarf.hp!.max, 8 + 2 + 2 * (5 + 2) + 3, 'Dwarven Toughness: +1 a level');
  assert.ok(dwarf.traits!.some((t) => t.name === 'Stonecunning' && t.uses?.max === 2));

  // A fighter with Magic Initiate (a human's Versatile feat) casts with the feat's ability.
  const fighter = R.creation.buildCharacter(draft({ classId: 'fighter', speciesId: 'human', origin: { versatile: { id: 'magic-initiate', list: 'Druid', ability: 'wis', spells: [{ name: 'Druidcraft', level: 0 }, { name: 'Guidance', level: 0 }, { name: 'Goodberry', level: 1 }] } } }), item);
  assert.equal(fighter.spellcasting, 'wis');
  assert.ok(fighter.traits!.some((t) => t.name === 'Magic Initiate (Druid)'));
});

test('skip at once (nothing picked): a blank 2024 sheet, never a throw', () => {
  const sheet = R.creation.buildCharacter(draft({ name: 'Blank' }), item);
  assert.equal(sheet.name, 'Blank');
  assert.deepEqual(sheet.traits, []);
  assert.equal(sheet.spellcasting, null);
  assert.equal(sheet.currency!.gp, 0);
  // A draft from before origins (no origin at all) builds too.
  const { origin: _origin, ...old } = draft({ speciesId: 'orc', classId: 'barbarian', backgroundId: 'soldier' });
  assert.ok(R.creation.buildCharacter(old as Draft, item).traits!.some((t) => t.name === 'Adrenaline Rush'));
});

test('a 2014 character end to end, as the 2014 creator always made them', () => {
  const d = { ...OLD.creation.emptyDraft(null), speciesId: 'dwarf', subraceId: 'hill-dwarf', classId: 'cleric', backgroundId: 'acolyte', backgroundSkills: ['Insight', 'Religion'] };
  const sheet = OLD.creation.buildCharacter(d, item);
  assert.equal(sheet.species, 'Hill Dwarf');
  assert.equal(sheet.abilities!.con, 13 + 2, 'species bonuses in 2014');
  assert.equal(sheet.abilities!.wis, 10 + 1);
  assert.ok(!('origin' in sheet));
  assert.deepEqual(OLD.species.map((s) => s.id).includes('half-elf'), true);
});

test('srdBuild for a sample character: species and lineage traits with the class’s features', () => {
  const built = R.creation.srdBuild('tiefling', 'chthonic', 'warlock', 3, scores, true);
  assert.equal(built.speciesId, 'tiefling');
  assert.equal((built as { lineageId?: string }).lineageId, 'chthonic');
  assert.ok(built.traits!.some((t) => t.name === 'Fiendish Legacy: Chthonic' && /Spellcasting ability: Charisma/.test(t.text)));
  assert.ok(built.traits!.some((t) => t.name === 'False Life (Chthonic)'));
  assert.equal(built.hitDie, 8);
});

test('Add Feature’s origin entries: every species trait, lineage and feat', () => {
  assert.ok(ORIGIN_FEATURES.some((f) => f.name === 'Breath Weapon' && f.source === 'Dragonborn' && f.group === 'Species'));
  assert.ok(ORIGIN_FEATURES.some((f) => f.name === "Stone's Endurance"));
  assert.ok(ORIGIN_FEATURES.some((f) => f.name === 'Elven Lineage: High Elf'));
  assert.equal(ORIGIN_FEATURES.filter((f) => f.group === 'Feat').length, FEATS_2024.length);
});
