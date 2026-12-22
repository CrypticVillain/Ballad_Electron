import '@/lib/test-env';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createPc } from '@/lib/actions';
import type { Draft } from '@/lib/compendium/classes';
import srdItems from '@/lib/compendium/srd-items.json';
import { emptyVault, type ItemInfo, type PlayerCharacter } from '@/lib/model';
import { skillBonus } from '@/lib/tabletop';
import { useVault } from '@/stores/vault';
import { buildCharacterAt, type BuildPicks } from './building';
import { RULESETS } from './index';
import { levelPlan, levelUp, type LevelChoices } from './levelUp';
import { findByRuleset } from './lookup';
import { favoredAt, favoredCount, favoredEnemyApplies, favoredFeature, favoredKindOf, favoredPicks, favoredRoll, humanoidPick, naturalExplorerBonus, setFavored } from './ranger';

const OLD = RULESETS['srd-5.1'];
const NEW = RULESETS['srd-5.2'];
const ITEMS = (srdItems as unknown as ItemInfo[]).map((i) => ({ ...i, book: 'srd-2014' }));
const item = (name: string) => findByRuleset(ITEMS, name, OLD);

beforeEach(() => useVault.setState({ vault: emptyVault() }));

const draft = (level: number, build?: BuildPicks): Draft => ({ ...OLD.creation.emptyDraft(null), level, classId: 'ranger', speciesId: 'human', backgroundId: 'acolyte', classSkills: ['Survival', 'Nature', 'Stealth'], build });
const make = (level: number, build?: BuildPicks): PlayerCharacter => createPc(null, { ...buildCharacterAt(OLD, draft(level, build), item), ruleset: OLD.id });
const up = (pc: PlayerCharacter, choices: LevelChoices = {}): PlayerCharacter => ({ ...pc, ...levelUp(OLD, pc, { kind: 'advance', index: 0 }, choices, { item }).changes });
const upTo = (pc: PlayerCharacter, level: number, at: Record<number, LevelChoices> = {}) => {
  let out = pc;
  while (out.level < level) out = up(out, at[out.level + 1]);
  return out;
};
const ranger = OLD.classes.find((c) => c.id === 'ranger')!;

test('the levels the picks come at: favored enemies at 1, 6 and 14, terrains at 1, 6 and 10 (2014 only)', () => {
  const levels = Array.from({ length: 20 }, (_, i) => i + 1);
  assert.deepEqual(levels.filter((l) => favoredAt(OLD, ranger, l)?.enemy), [1, 6, 14]);
  assert.deepEqual(levels.filter((l) => favoredAt(OLD, ranger, l)?.terrain), [1, 6, 10]);
  assert.deepEqual(favoredAt(OLD, ranger, 6), { enemy: 2, terrain: 2 });
  assert.deepEqual(favoredAt(OLD, ranger, 10), { enemy: 0, terrain: 3 });
  assert.equal(favoredAt(OLD, ranger, 2), null);
  assert.equal(favoredAt(NEW, NEW.classes.find((c) => c.id === 'ranger'), 1), null, 'the 2024 Favored Enemy is Hunter’s Mark');
  assert.equal(favoredAt(OLD, OLD.classes.find((c) => c.id === 'fighter'), 1), null);
  assert.equal(favoredKindOf({ name: 'Favored Enemy' }), null, 'the 2024 feature (no count) has no picks or options');
  assert.equal(favoredKindOf({ name: 'Natural Explorer (2 terrain types)' }), 'terrain');
  // Each level's feature holds as many as its name says.
  for (const l of [1, 6, 10, 14]) {
    for (const f of ranger.levels[l - 1]!.features.filter((t) => /^(Favored Enemy|Natural Explorer)/.test(t.name))) {
      const kind = f.name.startsWith('Favored') ? 'enemy' : 'terrain';
      assert.equal(favoredCount(f), favoredAt(OLD, ranger, l)![kind], f.name);
    }
  }
});

test('picked in the creator at level 1, stored on the features; skipped, the features stand without picks', () => {
  const pc = make(1, { levels: { 1: { favored: { enemy: ['Undead'], terrain: ['Forest'] } } } });
  assert.deepEqual(favoredPicks(pc.traits, 'enemy'), ['Undead']);
  assert.deepEqual(favoredPicks(pc.traits, 'terrain'), ['Forest']);
  assert.equal(favoredFeature(pc.traits, 'enemy')?.name, 'Favored Enemy (1 type)');
  // No more than the feature holds.
  const many = make(1, { levels: { 1: { favored: { enemy: ['Undead', 'Fey'] } } } });
  assert.deepEqual(favoredPicks(many.traits, 'enemy'), ['Undead']);
  const skipped = make(1);
  assert.ok(favoredFeature(skipped.traits, 'enemy'));
  assert.equal(favoredFeature(skipped.traits, 'enemy')!.picks, undefined);
});

test('a ranger made at 6 walks its levels: two favored enemies and two terrains, kept as the features grow', () => {
  const pc = make(6, { levels: { 1: { favored: { enemy: ['Undead'], terrain: ['Forest'] } }, 6: { favored: { enemy: [humanoidPick('Gnolls', 'Orcs')!], terrain: ['Swamp'] } } } });
  assert.deepEqual(favoredPicks(pc.traits, 'enemy'), ['Undead', 'Humanoids: Gnolls and Orcs']);
  assert.deepEqual(favoredPicks(pc.traits, 'terrain'), ['Forest', 'Swamp']);
  assert.equal(favoredFeature(pc.traits, 'enemy')?.name, 'Favored Enemy (2 types)');
  assert.equal(pc.traits!.filter((f) => f.name.startsWith('Favored Enemy')).length, 1, 'one feature, grown');
  // The same as leveling a level 1 ranger up to 6.
  const leveled = upTo(make(1, { levels: { 1: { favored: { enemy: ['Undead'], terrain: ['Forest'] } } } }), 6, { 6: { favored: { enemy: ['Humanoids: Gnolls and Orcs'], terrain: ['Swamp'] } } });
  assert.deepEqual(favoredPicks(leveled.traits, 'enemy'), favoredPicks(pc.traits, 'enemy'));
  assert.deepEqual(favoredPicks(leveled.traits, 'terrain'), favoredPicks(pc.traits, 'terrain'));
});

test('Level Up: the plan asks at 6, 10 and 14; a pick skipped at 1 can be made later, and picks stay through levels without them', () => {
  const one = make(1);
  const five = upTo(one, 5);
  assert.deepEqual(levelPlan(OLD, five, { kind: 'advance', index: 0 }).favored, { enemy: 2, terrain: 2 });
  // Skipped at 1: both picked at 6.
  const six = up(five, { favored: { enemy: ['Dragons', 'Fiends'], terrain: ['Desert'] } });
  assert.deepEqual(favoredPicks(six.traits, 'enemy'), ['Dragons', 'Fiends']);
  const nine = upTo(six, 9);
  assert.deepEqual(favoredPicks(nine.traits, 'enemy'), ['Dragons', 'Fiends'], 'kept through 7-9');
  assert.deepEqual(levelPlan(OLD, nine, { kind: 'advance', index: 0 }).favored, { enemy: 0, terrain: 3 });
  const ten = up(nine, { favored: { terrain: ['Arctic', 'Mountain'] } });
  assert.deepEqual(favoredPicks(ten.traits, 'terrain'), ['Desert', 'Arctic', 'Mountain']);
  const fourteen = upTo(ten, 14, { 14: { favored: { enemy: ['Giants'] } } });
  assert.deepEqual(favoredPicks(fourteen.traits, 'enemy'), ['Dragons', 'Fiends', 'Giants']);
  assert.equal(favoredFeature(fourteen.traits, 'enemy')?.name, 'Favored Enemy (3 enemies)');
  // Left at Level Up: nothing changes.
  assert.deepEqual(favoredPicks(up(upTo(one, 5)).traits, 'enemy'), []);
});

test('changed on the sheet: set, swapped, cleared; never more than the feature holds; none without the feature', () => {
  const pc = make(6);
  const set = setFavored(pc.traits, 'enemy', ['Undead', 'undead', 'Beasts', 'Fey'])!;
  assert.deepEqual(favoredPicks(set, 'enemy'), ['Undead', 'Beasts']);
  const swapped = setFavored(set, 'enemy', ['Undead', 'Plants'])!;
  assert.deepEqual(favoredPicks(swapped, 'enemy'), ['Undead', 'Plants']);
  const cleared = setFavored(swapped, 'enemy', [])!;
  assert.equal(favoredFeature(cleared, 'enemy')!.picks, undefined);
  assert.equal(setFavored([], 'enemy', ['Undead']), null);
  assert.equal(humanoidPick('Gnolls', ' '), null);
});

test('on a roll: Favored Enemy’s advantage on Survival and Intelligence checks; Natural Explorer’s proficiency again on proficient Int and Wis skills', () => {
  const pc = make(5);
  // Survival (proficient, Wis), Nature (proficient, Int), Stealth (proficient, Dex), Perception (not proficient).
  assert.ok(favoredEnemyApplies(pc, { skill: 'Survival' }));
  assert.ok(favoredEnemyApplies(pc, { skill: 'History' }));
  assert.ok(favoredEnemyApplies(pc, { ability: 'int' }));
  assert.ok(!favoredEnemyApplies(pc, { skill: 'Perception' }));
  assert.ok(!favoredEnemyApplies(pc, { ability: 'wis' }));
  assert.equal(naturalExplorerBonus(pc, { skill: 'Survival' }), 3, 'proficiency bonus at 5');
  assert.equal(naturalExplorerBonus(pc, { skill: 'Nature' }), 3);
  assert.equal(naturalExplorerBonus(pc, { skill: 'Stealth' }), 0, 'Dexterity');
  assert.equal(naturalExplorerBonus(pc, { skill: 'Perception' }), 0, 'not proficient');
  assert.equal(naturalExplorerBonus(pc, { ability: 'wis' }), 0, 'no skill');
  assert.equal(naturalExplorerBonus({ ...pc, expertise: ['Survival'] }, { skill: 'Survival' }), 0, 'Expertise is doubled already');
  // Nothing turned on: the plain check. Turned on: only what applies.
  assert.deepEqual(favoredRoll(pc, { skill: 'Survival' }, {}), { advantage: false, bonus: 0, notes: [] });
  assert.deepEqual(favoredRoll(pc, { skill: 'Survival' }, { enemy: true, terrain: true }), { advantage: true, bonus: 3, notes: ['Favored Enemy: Advantage', 'Natural Explorer: +3'] });
  assert.deepEqual(favoredRoll(pc, { skill: 'Stealth' }, { enemy: true, terrain: true }), { advantage: false, bonus: 0, notes: [] });
  // The doubled bonus: the skill's own proficiency once more.
  assert.equal(skillBonus(pc, 'Survival') + favoredRoll(pc, { skill: 'Survival' }, { terrain: true }).bonus, skillBonus({ ...pc, expertise: ['Survival'] }, 'Survival'));
  // Not a ranger: nothing offered.
  const other = { ...pc, traits: [] };
  assert.deepEqual(favoredRoll(other, { skill: 'Survival' }, { enemy: true, terrain: true }), { advantage: false, bonus: 0, notes: [] });
});
