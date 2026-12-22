import '@/lib/test-env';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlayerCharacter } from '@/lib/model';
import { ANCESTRIES_2014, ancestriesFor, applyAncestry } from './ancestry';
import { speciesDefenses } from './defenses';
import { RULESETS } from './index';
import type { Ruleset } from './types';

const OLD = RULESETS['srd-5.1'];
const R = RULESETS['srd-5.2'];
const fromDragonborn = (source: string) => source === 'Dragonborn';
const resist = (pc: Partial<PlayerCharacter>) => speciesDefenses(pc.traits, fromDragonborn, pc.lineageId).map((d) => d.type);
const trait = (pc: Partial<PlayerCharacter>, name: string) => pc.traits!.find((t) => t.name === name)!.text;
const dragonborn = (rules: Ruleset, ancestry: string | null) => rules.creation.buildCharacter({ ...rules.creation.emptyDraft(null), speciesId: 'dragonborn', subraceId: ancestry, classId: 'fighter' }, () => undefined);

test('2014: the ten ancestries of the SRD 5.1 table, each with its damage type, breath area and save', () => {
  assert.deepEqual(
    ANCESTRIES_2014.map((a) => `${a.name} ${a.damageType} ${a.area} ${a.save}`),
    [
      'Black Acid 5 by 30 ft. line dex',
      'Blue Lightning 5 by 30 ft. line dex',
      'Brass Fire 5 by 30 ft. line dex',
      'Bronze Lightning 5 by 30 ft. line dex',
      'Copper Acid 5 by 30 ft. line dex',
      'Gold Fire 15 ft. cone dex',
      'Green Poison 15 ft. cone con',
      'Red Fire 15 ft. cone dex',
      'Silver Cold 15 ft. cone con',
      'White Cold 15 ft. cone con',
    ],
  );
  assert.deepEqual(ancestriesFor('srd-5.2').map((a) => a.id), ANCESTRIES_2014.map((a) => a.id), '2024: the same ten dragons');
});

test('2014: each ancestry picked in the creator gives its resistance and the breath’s damage type, area and save', () => {
  for (const a of ANCESTRIES_2014) {
    const pc = dragonborn(OLD, a.id);
    assert.equal(pc.lineageId, a.id, `${a.name}: kept on the sheet`);
    assert.deepEqual(resist(pc), [a.damageType.toLowerCase()], `${a.name}: resistance`);
    const save = a.save === 'con' ? 'Constitution' : 'Dexterity';
    assert.match(trait(pc, 'Breath Weapon'), new RegExp(`${a.name} dragon: ${a.damageType} damage, ${a.area}, ${save} saving throw\\.$`), `${a.name}: the breath`);
    assert.match(trait(pc, 'Draconic Ancestry'), new RegExp(`Draconic Ancestry: ${a.name} \\(${a.damageType}\\)`));
  }
  // Left unpicked: the plain words, no resistance to guess at.
  const plain = dragonborn(OLD, null);
  assert.equal(plain.lineageId, undefined);
  assert.deepEqual(resist(plain), []);
  assert.doesNotMatch(trait(plain, 'Breath Weapon'), /dragon:/);
});

test('changed on the sheet: the old dragon’s words come off, the new one’s go on; cleared, back to the plain words', () => {
  for (const rules of [OLD, R]) {
    const red = dragonborn(rules, 'red') as PlayerCharacter;
    assert.equal(red.lineageId, 'red', `${rules.short}: recorded`);
    assert.deepEqual(resist(red), ['fire']);
    const silver = { ...red, ...applyAncestry(red, rules.id, 'silver') };
    assert.equal(silver.lineageId, 'silver');
    assert.deepEqual(resist(silver), ['cold'], `${rules.short}: resistance follows`);
    assert.doesNotMatch(silver.traits!.map((t) => t.text).join('\n'), /Red dragon|Red \(Fire\)/, 'nothing of the red left');
    // Picked by hand, the same words the creator writes.
    assert.deepEqual(silver.traits!.map((t) => t.text), (dragonborn(rules, 'silver') as PlayerCharacter).traits!.map((t) => t.text));
    const none = { ...silver, ...applyAncestry(silver, rules.id, null) };
    assert.equal(none.lineageId, undefined);
    assert.deepEqual(resist(none), []);
    assert.deepEqual(none.traits!.map((t) => t.text), (dragonborn(rules, null) as PlayerCharacter).traits!.map((t) => t.text), `${rules.short}: the plain words`);
  }
});

test('2024: the ancestry is recorded and the defenses read it (the breath picks cone or line when used)', () => {
  for (const a of ancestriesFor('srd-5.2')) {
    const pc = dragonborn(R, a.id);
    assert.equal(pc.lineageId, a.id);
    assert.deepEqual(resist(pc), [a.damageType.toLowerCase()]);
    assert.deepEqual(speciesDefenses(pc.traits, fromDragonborn).map((d) => d.type), [a.damageType.toLowerCase()], 'from the words alone too');
    assert.match(trait(pc, 'Breath Weapon'), new RegExp(`Draconic Ancestry: ${a.name} \\(${a.damageType}\\)\\.$`));
  }
});
