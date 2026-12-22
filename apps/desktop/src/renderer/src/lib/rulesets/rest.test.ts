import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Feature, PlayerCharacter } from '@/lib/model';
import { RULESETS } from './index';
import { longRestBy, shortRestBy } from './rest';

const R24 = RULESETS['srd-5.2'];
const trait = (name: string): Feature => ({ id: name, name, source: 'Class', text: '' });

/** A raging 2024 ranger-barbarian with Resourceful and Tireless, two levels of exhaustion, one hit point down. */
const pc = {
  id: 'p',
  name: 'Ash',
  level: 10,
  className: 'Ranger',
  hp: { max: 60, current: 59, temp: 0 },
  slots: Array.from({ length: 9 }, () => [0, 0]),
  traits: [trait('Resourceful'), trait('Tireless')],
  conditions: ['Exhaustion'],
  exhaustion: 2,
  raging: true,
  inspiration: false,
  hitDie: 10,
} as unknown as PlayerCharacter;

test('a rest with Apply Rules Automatically on: Rage ends, Tireless and Resourceful act', () => {
  const short = shortRestBy(R24, pc);
  assert.equal(short.raging, false);
  assert.equal(short.exhaustion, 1, 'Tireless: one level off');
  const long = longRestBy(R24, pc)!;
  assert.equal(long.raging, false);
  assert.equal(long.inspiration, true, 'Resourceful');
});

test('a rest with it off is only the rest: Rage, Tireless and Resourceful are left to the player', () => {
  const short = shortRestBy(R24, pc, false);
  assert.equal('raging' in short, false);
  assert.equal(short.exhaustion, undefined);
  const long = longRestBy(R24, pc, false)!;
  assert.equal('raging' in long, false);
  assert.equal(long.inspiration, undefined);
  // The rest itself still happens: hit points back, and (a long rest) a level of exhaustion off, as the rules say.
  assert.equal(long.hp?.current, 60);
  assert.equal(long.exhaustion, 1);
});
