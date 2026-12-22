import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crValue, type Candidate } from '@/lib/encounterMath';
import monsters from '@/lib/library/open5e-monsters.json';
import { RULESETS } from '../index';
import { multiplier, partyBudget, rate, THRESHOLDS_2014 } from './encounters';

const library = monsters as { id: string; cr: string; environments: string[] }[];
const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const CR: Record<string, string> = { bugbear: '1', hobgoblin: '1/2', goblin: '1/4', ogre: '2', orc: '1/2' };
const crOf = (id: string) => CR[id];

test('2014 thresholds per character, added up for the party', () => {
  assert.deepEqual(THRESHOLDS_2014[0], [25, 50, 75, 100]);
  assert.deepEqual(THRESHOLDS_2014[2], [75, 150, 225, 400]);
  assert.deepEqual(THRESHOLDS_2014[19], [2800, 5700, 8500, 12700]);
  const b = partyBudget([3, 3, 3, 2]);
  assert.deepEqual([b.easy, b.medium, b.hard, b.deadly], [275, 550, 825, 1400]);
  assert.equal(b.low, 0, 'not the 2024 budgets');
});

test('the multiplier by number of creatures, a step up for a small party and down for a big one', () => {
  assert.deepEqual([1, 2, 3, 6, 7, 10, 11, 14, 15, 30].map((n) => multiplier(n, 4)), [1, 1.5, 2, 2, 2.5, 2.5, 3, 3, 4, 4]);
  assert.deepEqual([1, 2, 3, 15].map((n) => multiplier(n, 2)), [1.5, 2, 2.5, 5]);
  assert.deepEqual([1, 2, 3, 15].map((n) => multiplier(n, 6)), [0.5, 1, 1.5, 3]);
});

test('worked examples: a fight rated under each ruleset', () => {
  const r14 = RULESETS['srd-5.1'].encounters;
  const r24 = RULESETS['srd-5.2'].encounters;
  // Four level 3s against a bugbear and three hobgoblins: 500 XP; four creatures, ×2: 1,000, Hard (900) but under Deadly (1,600).
  const fight = [{ id: 'bugbear', count: 1 }, { id: 'hobgoblin', count: 3 }];
  assert.deepEqual(r14.rateFight(fight, crOf, [3, 3, 3, 3]), { xp: 500, adjusted: 1000, multiplier: 2, rating: 'hard' });
  // The same fight in 2024: 500 XP against Low 600 / Moderate 900 / High 1,600: Low.
  assert.deepEqual(r24.rateFight(fight, crOf, [3, 3, 3, 3]), { xp: 500, adjusted: 500, multiplier: 1, rating: 'low' });
  // Two level 1s against two goblins: 100 XP ×2 (two creatures, a step up for a party of two) = 200: Deadly (100).
  assert.equal(r14.rateFight([{ id: 'goblin', count: 2 }], crOf, [1, 1]).rating, 'deadly');
  // Six level 5s against an ogre: 450 × 0.5 = 225: under Easy (1,500): trivial.
  assert.deepEqual(r14.rateFight([{ id: 'ogre', count: 1 }], crOf, [5, 5, 5, 5, 5, 5]), { xp: 450, adjusted: 225, multiplier: 0.5, rating: 'trivial' });
  assert.equal(rate(550, partyBudget([3, 3, 3, 2])), 'medium', 'at a threshold is that difficulty');
  assert.equal(rate(549, partyBudget([3, 3, 3, 2])), 'easy');
  assert.deepEqual(r14.ratings, ['trivial', 'easy', 'medium', 'hard', 'deadly']);
  assert.deepEqual(r24.ratings, ['trivial', 'low', 'moderate', 'high', 'beyond']);
  assert.deepEqual(r14.difficulties.map((d) => r14.ratingLabel[d]), ['Easy', 'Medium', 'Hard', 'Deadly']);
  assert.deepEqual(r24.difficulties.map((d) => r24.ratingLabel[d]), ['Low', 'Moderate', 'High']);
  // XP by CR: the same table in both.
  for (const cr of ['0', '1/8', '1/4', '1/2', '1', '5', '10', '20', '30']) assert.equal(r14.crXp(cr), r24.crXp(cr));
  assert.deepEqual(['1/4', '1', '5', '30'].map(r14.crXp), [50, 200, 1800, 155000]);
});

test('2014 built encounters land on the difficulty asked for, multiplier and all', () => {
  const r14 = RULESETS['srd-5.1'].encounters;
  const pool: Candidate[] = library.filter((m) => m.environments.includes('Forest')).map((m) => ({ id: m.id, cr: m.cr }));
  const libCr = (id: string) => library.find((m) => m.id === id)?.cr;
  let built = 0;
  for (const levels of [[1, 1, 1, 1], [3, 3, 3], [7, 7, 7, 7, 7], [12, 12, 12, 12], [2, 2]]) {
    for (const difficulty of r14.difficulties) {
      for (let seed = 1; seed <= 8; seed++) {
        const fight = r14.buildEncounter(pool, levels, difficulty, seeded(seed * 31 + levels[0]!));
        assert.ok(fight, `nothing built for ${difficulty} at level ${levels[0]}`);
        built++;
        assert.equal(r14.rateFight(fight.picks, libCr, levels).rating, difficulty, `seed ${seed}, ${difficulty}, level ${levels[0]}`);
        for (const p of fight.picks) assert.ok(crValue(libCr(p.id)!) <= Math.max(...levels));
      }
    }
  }
  assert.ok(built > 0);
  assert.equal(r14.buildEncounter(pool, [3], 'moderate'), null, 'a 2024 difficulty isn’t a 2014 one');
  assert.equal(RULESETS['srd-5.2'].encounters.buildEncounter(pool, [3], 'hard'), null);
});
