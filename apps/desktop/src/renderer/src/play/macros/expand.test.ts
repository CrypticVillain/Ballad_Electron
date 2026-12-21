import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Monster, PlayerCharacter } from '@/lib/model';
import { checkMacro, expandMacro, monsterValues, pcValues, promptsOf } from './expand';

/** Brin: level 5 (+3), STR 8 (−1), DEX 16 (+3), proficient in DEX saves and Stealth (expertise), no spells. */
const brin = {
  name: 'Brin Ashvale',
  level: 5,
  abilities: { str: 8, dex: 16, con: 12, int: 10, wis: 14, cha: 10 },
  saves: ['dex'],
  skills: ['Stealth', 'Perception'],
  expertise: ['Stealth'],
  hp: { max: 33, current: 20, temp: 0 },
  ac: 15,
  speed: 30,
  initiativeBonus: 0,
  spellcasting: null,
} as unknown as PlayerCharacter;

test('a sheet’s values, by name: abilities, saves, skills, proficiency and the rest', () => {
  const v = pcValues(brin).values;
  assert.deepEqual([v.str, v.str_mod, v.dex_mod, v.dex_save, v.str_save, v.prof, v.level], [8, -1, 3, 6, -1, 3, 5]);
  assert.deepEqual([v.stealth, v.perception, v.sleight_of_hand, v.passive_perception], [9, 5, 3, 15]);
  assert.deepEqual([v.ac, v.hp, v.max_hp, v.initiative, v.spell_dc], [15, 20, 33, 3, null]);
  const goblin = monsterValues({ name: 'Goblin', ac: 15, hp: 7, abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 } } as unknown as Monster).values;
  assert.deepEqual([goblin.dex_mod, goblin.dex_save, goblin.ac], [2, 2, 15]);
});

test('values put into the lines, signs kept right; other names for the same value', () => {
  const ok = (text: string, answers?: Record<string, string>) => {
    const r = expandMacro(text, pcValues(brin), answers);
    assert.ok('lines' in r, JSON.stringify(r));
    return r.lines;
  };
  assert.deepEqual(ok('/r 1d20+@{dex_mod}+@{prof} Shortbow\n\n/em looses an arrow'), ['/r 1d20+3+3 Shortbow', '/em looses an arrow']);
  assert.deepEqual(ok('/r 1d20+@{str_mod} Shove'), ['/r 1d20-1 Shove'], 'a minus after a plus');
  assert.deepEqual(ok('/r 1d20 + @{str_mod}'), ['/r 1d20 -1']);
  assert.deepEqual(ok('/r 10-@{str_mod}'), ['/r 10+1'], 'minus a minus');
  assert.deepEqual(ok('/r 1d20+@{PB} @{Strength_Mod} @{init}'), ['/r 1d20+3 -1 3']);
  assert.deepEqual(ok('/em is @{name}'), ['/em is Brin Ashvale']);
});

test('questions: asked once each, in order; an empty answer takes its fallback', () => {
  assert.deepEqual(promptsOf('/r 1d20+?{Bonus|0}\n/r 1d6+?{Bonus|0}+?{Extra|1d4}'), [
    { label: 'Bonus', fallback: '0' },
    { label: 'Extra', fallback: '1d4' },
  ]);
  const r = expandMacro('/r 1d20+?{Bonus|0}-?{Penalty|0}', null, { Bonus: '-2', Penalty: '1+1d4' });
  assert.deepEqual(r, { lines: ['/r 1d20-2-1-1d4'] });
  assert.deepEqual(expandMacro('/r 1d20+?{Bonus|0}', null, { Bonus: '  ' }), { lines: ['/r 1d20+0'] });
});

test('a name no sheet has, no character picked, a value they don’t have, a brace left open: an error, not a roll', () => {
  const bad = (text: string, who = pcValues(brin)) => {
    const r = expandMacro(text, who);
    assert.ok('error' in r, `expected an error for ${text}`);
    return r.error;
  };
  assert.match(bad('/r 1d20+@{strenght_mod}'), /There’s no @\{strenght_mod\} on a sheet\. Try @\{str_mod\}/);
  assert.match(bad('/r 1d20+@{dex_mod}', null as never), /needs a character/);
  assert.match(bad('/r 1d20+@{spell_attack}'), /Brin Ashvale has no @\{spell_attack\}: they don’t cast spells/);
  assert.match(bad('/r 1d20+@{dex_mod'), /missing its \}/);
  assert.match(bad('\n  \n'), /nothing in it/);
  assert.equal(expandMacro('/r 1d20 just words', null).constructor, Object, 'no values: no character needed');
  assert.equal(checkMacro('/r 1d20+@{wis_save}+?{Bonus|0}'), null);
  assert.match(checkMacro('/r @{luck}') ?? '', /no @\{luck\}/);
});
