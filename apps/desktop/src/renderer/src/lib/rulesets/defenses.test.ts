import assert from 'node:assert/strict';
import { test } from 'node:test';
import monsters from '@/lib/library/open5e-monsters.json';
import srd14 from '@/lib/compendium/srd-classes.json';
import { bestiaryInput } from '@/lib/library';
import { amountFor } from '@/play/table/combat';
import { afterDefense, damageTypeOf, defenseCall, handDefenses, mergeDefenses, noDefenses, parseDefenseLine, rageDefenses, speciesDefenses, statBlockDefenses } from './defenses';
import { SPECIES_2024, speciesTraits } from './srd52/origins';

type LibraryMonster = Parameters<typeof bestiaryInput>[0];
const block = (name: string, src: string) => {
  const m = (monsters as unknown as LibraryMonster[]).find((x) => x.name === name && x.src === src);
  assert.ok(m, `${name} (${src}) in the Library`);
  return statBlockDefenses(bestiaryInput(m).traits);
};
const types = (list: { type: string }[]) => list.map((d) => d.type);

test('a Library stat block’s lines, as the Bestiary keeps them: types, and the words that limit them', () => {
  const skeleton = block('Skeleton', 'srd-2014');
  assert.deepEqual(types(skeleton.vulnerable), ['bludgeoning']);
  assert.deepEqual(types(skeleton.immune), ['poison']);
  assert.deepEqual(skeleton.resist, []);
  // 2014: cold, and the physical three only from nonmagical attacks not made with silvered weapons.
  const devil = block('Bone Devil', 'srd-2014');
  assert.deepEqual(types(devil.resist), ['cold', 'bludgeoning', 'piercing', 'slashing']);
  assert.equal(devil.resist[0]!.note, undefined);
  assert.equal(devil.resist[1]!.note, 'from nonmagical attacks not made with silvered weapons');
  assert.deepEqual(types(devil.immune), ['fire', 'poison']);
  // 2024: plain types.
  const devil24 = block('Bone Devil', 'srd-2024');
  assert.deepEqual(types(devil24.resist), ['cold']);
  assert.deepEqual(types(block('Ancient Red Dragon', 'srd-2024').immune), ['fire']);
  // "Damage from nonmagical, non-silvered weapons" alone: bludgeoning, piercing and slashing, limited.
  const were = block('Werewolf', 'a5e-mm');
  assert.deepEqual(types(were.immune), ['bludgeoning', 'piercing', 'slashing']);
  assert.ok(were.immune.every((d) => d.note === 'from nonmagical, non-silvered weapons'));
  // Words that aren't types (a trait's name, conditions) give nothing.
  assert.deepEqual(parseDefenseLine('Undead Resilience', 'x'), []);
  assert.deepEqual(types(parseDefenseLine('poison,exhaustion,petrified,poisoned', 'x')), ['poison']);
  assert.equal(parseDefenseLine('psychic (with mind blank)', 'x')[0]!.note, '(with mind blank)');
  // Every 2014 and 2024 SRD creature's lines read without a stray type.
  for (const m of (monsters as unknown as (LibraryMonster & { resist?: string; immune?: string })[]).filter((x) => x.src === 'srd-2014' || x.src === 'srd-2024')) {
    const d = statBlockDefenses(bestiaryInput(m).traits);
    for (const x of [...d.resist, ...d.immune]) assert.ok(`${m.resist} ${m.immune}`.toLowerCase().includes(x.type), `${m.name}: ${x.type}`);
  }
});

test('a character’s species: a tiefling’s fire, a dwarf’s poison, a dragonborn’s ancestry, two in a line; 2014 and 2024', () => {
  const traits14 = (id: string, sub?: string) => {
    const s = (srd14 as { species: { id: string; name: string; traits: { name: string; text: string }[]; subraces: { id: string; name: string; traits: { name: string; text: string }[] }[] }[] }).species.find((x) => x.id === id)!;
    return [...s.traits.map((t) => ({ ...t, source: s.name })), ...(s.subraces.find((x) => x.id === sub)?.traits ?? []).map((t) => ({ ...t, source: s.name }))];
  };
  const isSpecies = (names: string[]) => (source: string) => names.includes(source);
  assert.deepEqual(speciesDefenses(traits14('tiefling'), isSpecies(['Tiefling'])), [{ type: 'fire', from: 'Hellish Resistance' }]);
  assert.deepEqual(speciesDefenses(traits14('dwarf', 'hill-dwarf'), isSpecies(['Dwarf'])), [{ type: 'poison', from: 'Dwarven Resilience' }]);
  assert.deepEqual(speciesDefenses(traits14('dragonborn'), isSpecies(['Dragonborn'])), [], '2014: the ancestry isn’t on the sheet');
  assert.deepEqual(speciesDefenses(traits14('dragonborn'), isSpecies(['Dragonborn']), 'silver'), [{ type: 'cold', from: 'Damage Resistance' }], 'unless their lineage says');
  // A class's words don't count (Rage is resistance only while raging).
  assert.deepEqual(speciesDefenses([{ name: 'Rage', source: 'Barbarian', text: 'You have Resistance to Bludgeoning, Piercing, and Slashing damage.' }], isSpecies(['Tiefling'])), []);
  const of24 = (id: string, lineageId?: string) => {
    const s = SPECIES_2024.find((x) => x.id === id)!;
    return speciesTraits(s, { lineageId: lineageId ?? null, lineageAbility: null } as never, 1).map((t) => ({ ...t, source: s.name }));
  };
  assert.deepEqual(types(speciesDefenses(of24('tiefling', 'infernal'), isSpecies(['Tiefling']))), ['fire']);
  assert.deepEqual(types(speciesDefenses(of24('tiefling', 'chthonic'), isSpecies(['Tiefling']))), ['necrotic']);
  assert.deepEqual(types(speciesDefenses(of24('dwarf'), isSpecies(['Dwarf']))), ['poison']);
  assert.deepEqual(types(speciesDefenses(of24('dragonborn', 'blue'), isSpecies(['Dragonborn']))), ['lightning']);
  // Two types in one line (a species of the table's own).
  assert.deepEqual(types(speciesDefenses([{ name: 'Celestial Resistance', source: 'Aasimar', text: 'You have Resistance to Necrotic damage and Radiant damage.' }], isSpecies(['Aasimar']))), ['necrotic', 'radiant']);
});

test('the call: immune none, resistant half, vulnerable double, both half then double; limited ones only said', () => {
  const tiefling = mergeDefenses({ ...noDefenses(), resist: [{ type: 'fire', from: 'Hellish Resistance' }] });
  assert.deepEqual(defenseCall('fire', tiefling), { how: 'half', reason: 'Resistant to fire (Hellish Resistance)', maybe: [] });
  assert.equal(defenseCall('cold', tiefling), null);
  assert.equal(defenseCall(null, tiefling), null);
  const skeleton = block('Skeleton', 'srd-2014');
  assert.equal(defenseCall('bludgeoning', skeleton)!.how, 'double');
  assert.equal(defenseCall('poison', skeleton)!.how, 'none');
  const both = mergeDefenses(handDefenses({ resist: 'fire', vulnerable: 'fire' }));
  assert.equal(defenseCall('fire', both)!.how, 'halfDouble');
  // Immunity wins over all.
  assert.equal(defenseCall('fire', mergeDefenses(both, handDefenses({ immune: 'fire' })))!.how, 'none');
  // From nonmagical attacks: not decided, but said.
  const devil = block('Bone Devil', 'srd-2014');
  const slash = defenseCall('slashing', devil)!;
  assert.equal(slash.how, 'full');
  assert.match(slash.maybe[0]!, /Resistant to slashing \(Stat Block, from nonmagical attacks/);
  // Rage, while raging.
  assert.equal(defenseCall('piercing', { ...noDefenses(), resist: rageDefenses() })!.reason, 'Resistant to piercing (Rage)');
  // The math, rounded down as 5e rounds; resistance before vulnerability.
  assert.equal(afterDefense(7, 'half'), 3);
  assert.equal(afterDefense(7, 'double'), 14);
  assert.equal(afterDefense(7, 'none'), 0);
  assert.equal(afterDefense(7, 'halfDouble'), 6);
  assert.equal(afterDefense(7, 'full'), 7);
  // Apply: as each one's defenses (after halving for a save made), or none at all.
  assert.equal(amountFor(11, 'defenses', undefined, 'half'), 5);
  assert.equal(amountFor(11, 'defenses', { save: { success: true, total: 15, detail: '', natural: 10 } }, 'half'), 2);
  assert.equal(amountFor(11, 'defenses', undefined, null), 11);
  assert.equal(amountFor(11, 'none'), 0);
  assert.equal(damageTypeOf('fire'), 'fire');
  assert.equal(damageTypeOf('Fire Bolt Damage'), 'fire');
  assert.equal(damageTypeOf(''), null);
});
