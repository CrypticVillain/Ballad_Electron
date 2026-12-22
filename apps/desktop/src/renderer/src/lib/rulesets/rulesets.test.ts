import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as classes from '@/lib/compendium/classes';
import * as multiclass from '@/lib/compendium/multiclass';
import * as encounters from '@/lib/encounterMath';
import { SOURCES } from '@/lib/library';
import { CONDITIONS, proficiencyBonus } from '@/lib/tabletop';
import { asRulesetId, DEFAULT_RULESET, getRuleset, isRulesetId, LEGACY_RULESET, RULESET_IDS, RULESET_LIST, RULESETS, rulesetIdOf, rulesetOf, rulesetOptions, type Ruleset, type RulesetHook } from './index';
import { buildCharacter2014 } from './srd51';
import { FALLBACKS } from './srd52';

test('the registry: every ruleset by id, newest first, named without trademarks, its Library sources real ones', () => {
  assert.deepEqual(RULESET_IDS, ['srd-5.2', 'srd-5.1']);
  assert.deepEqual(RULESET_LIST.map((r) => r.id), RULESET_IDS);
  assert.equal(DEFAULT_RULESET, 'srd-5.2', 'the latest rules for anything new');
  assert.equal(LEGACY_RULESET, 'srd-5.1', 'what everything before rulesets was built under');
  assert.equal(RULESETS['srd-5.2'].name, '5e 2024 Rules (SRD 5.2)');
  assert.equal(RULESETS['srd-5.1'].name, '5e 2014 Rules (SRD 5.1)');
  assert.deepEqual(RULESET_LIST.map((r) => r.short), ['5e 2024', '5e 2014']);
  assert.deepEqual(RULESETS['srd-5.2'].sources, ['srd-2024']);
  assert.deepEqual(RULESETS['srd-5.1'].sources, ['srd-2014']);
  for (const r of RULESET_LIST) {
    assert.equal(RULESETS[r.id], r);
    assert.doesNotMatch(`${r.name} ${r.short}`, /D&D|Dungeons/, 'no trademarks in labels');
    assert.match(r.credit, /Creative Commons Attribution 4\.0/);
    for (const src of r.sources) assert.ok(SOURCES.some((s) => s.key === src) || src === 'srd-2014', `${src} is a Library source`);
  }
  assert.deepEqual(rulesetOptions(), [
    { value: 'srd-5.2', label: '5e 2024 Rules (SRD 5.2)' },
    { value: 'srd-5.1', label: '5e 2014 Rules (SRD 5.1)' },
  ]);
});

test('a saved value as a ruleset: itself if it is one, else the 2014 rules, never a throw', () => {
  assert.equal(isRulesetId('srd-5.2'), true);
  for (const junk of ['5e', '5e (2024)', '', 'SRD-5.2', null, undefined, 5, {}, ['srd-5.2']]) {
    assert.equal(isRulesetId(junk), false);
    assert.equal(asRulesetId(junk), 'srd-5.1');
    assert.equal(getRuleset(junk), RULESETS['srd-5.1']);
  }
  assert.equal(getRuleset('srd-5.2'), RULESETS['srd-5.2']);
});

test('which applies: a campaign’s own; a character’s campaign’s while in one, else their own', () => {
  const lantern = { id: 'w1', section: 'tabletop' as const, tabletop: { ruleset: 'srd-5.2' } };
  const old = { id: 'w2', section: 'tabletop' as const, tabletop: { ruleset: '5e' } };
  const worlds = { w1: lantern, w2: old };
  assert.equal(rulesetIdOf(lantern), 'srd-5.2');
  assert.equal(rulesetIdOf(old), 'srd-5.1', 'the free text campaigns had');
  assert.equal(rulesetIdOf({ id: 'w3', section: 'tabletop' }), 'srd-5.1', 'a campaign with no details');
  assert.equal(rulesetIdOf(null), 'srd-5.2', 'nothing yet: the default');

  assert.equal(rulesetIdOf({ worldId: 'w1', ruleset: 'srd-5.1' }, worlds), 'srd-5.2', 'the campaign wins over their own');
  assert.equal(rulesetIdOf({ worldId: 'w2', ruleset: 'srd-5.2' }, worlds), 'srd-5.1');
  assert.equal(rulesetIdOf({ worldId: 'elsewhere', ruleset: 'srd-5.2' }, worlds), 'srd-5.2', 'a campaign not known here: their own');
  assert.equal(rulesetIdOf({ worldId: null, ruleset: 'srd-5.2' }, worlds), 'srd-5.2', 'in no campaign: their own');
  assert.equal(rulesetIdOf({ worldId: null }), 'srd-5.1', 'a character from before rulesets');
  // Another account's campaign, as the table lists it.
  assert.equal(rulesetIdOf({ worldId: 'gm', ruleset: 'srd-5.1' }, (id) => (id === 'gm' ? { ruleset: 'srd-5.2' } : undefined)), 'srd-5.2');
  assert.equal(rulesetOf({ worldId: 'w1' }, worlds), RULESETS['srd-5.2']);
});

test('the 2014 rules are the compendium’s, unchanged', () => {
  const r = RULESETS['srd-5.1'];
  assert.equal(r.classes, classes.CLASSES);
  assert.equal(r.species, classes.SPECIES);
  assert.equal(r.backgrounds, classes.BACKGROUNDS);
  assert.equal(r.features, classes.ALL_FEATURES);
  assert.equal(r.conditions, CONDITIONS);
  assert.equal(r.classOf, classes.classOf);
  assert.equal(r.slotsAt, classes.slotsAt);
  assert.equal(r.pactAt, classes.pactAt);
  assert.equal(r.spellCounts, classes.spellCounts);
  assert.equal(r.proficiencyBonus, proficiencyBonus);
  assert.equal(r.multiclass.casterLevel, multiclass.casterLevel);
  assert.equal(r.multiclass.changeClasses, multiclass.changeClasses);
  assert.equal(r.creation.buildCharacter, buildCharacter2014, 'the compendium’s, finished with Unarmored Defense and the like (lib/rulesets/sheet.ts)');
  assert.equal(r.creation.abilityBonuses, 'species');
  assert.deepEqual(r.creation.steps, ['basics', 'species', 'class', 'background', 'abilities', 'equipment', 'spells', 'review']);
  assert.notEqual(r.encounters.partyBudget, encounters.partyBudget, 'the 2014 thresholds, not the 2024 budgets');
  assert.deepEqual(r.encounters.difficulties, ['easy', 'medium', 'hard', 'deadly']);
  assert.equal(r.play.weaponMastery, null);
  assert.equal(r.play.inspiration.label, 'Inspiration');
  assert.deepEqual(r.fallbacks, []);

  // A few answers, as they've always been.
  const warlock = r.classes.find((c) => c.id === 'warlock')!;
  const wizard = r.classes.find((c) => c.id === 'wizard')!;
  assert.equal(r.isPactCaster(warlock), true);
  assert.deepEqual(r.pactAt(warlock, 5), { level: 3, max: 2, used: 0 });
  assert.deepEqual(r.slotsAt(wizard, 3).slice(0, 3), [[4, 0], [2, 0], [0, 0]]);
  assert.equal(r.proficiencyBonus(5), 3);
  assert.equal(r.multiclass.casterLevel([{ className: 'Wizard', classId: 'wizard', subclass: '', level: 3 }, { className: 'Paladin', classId: 'paladin', subclass: '', level: 5 }]), 5);
});

/** The members each hook covers (srd52.ts lists the ones still borrowed). */
const HOOKS: Record<RulesetHook, (r: Ruleset) => unknown[]> = {
  classes: (r) => [r.classes, r.classOf, r.featuresAt, r.toFeature, r.featureOwner, r.refreshFeatures, r.primaryAbility],
  species: (r) => [r.species],
  backgrounds: (r) => [r.backgrounds],
  feats: (r) => [r.feats],
  features: (r) => [r.features],
  conditions: (r) => [r.conditions, r.conditionText, r.conditionEffects, r.exhaustion],
  proficiency: (r) => [r.proficiencyBonus],
  spellcasting: (r) => [r.isPactCaster, r.slotsAt, r.pactAt, r.spellCounts],
  multiclass: (r) => [r.multiclass],
  creation: (r) => [r.creation],
  encounters: (r) => [r.encounters],
  play: (r) => [r.play],
};

test('the 2024 rules: registered, and what each hook still borrows from the 2014 rules is listed (take a hook off FALLBACKS when it is filled)', () => {
  const r = RULESETS['srd-5.2'];
  assert.equal(r.id, 'srd-5.2');
  assert.match(r.credit, /SRD 5\.2/);
  assert.deepEqual(r.fallbacks, FALLBACKS);
  for (const filled of ['classes', 'features', 'proficiency', 'spellcasting', 'multiclass'] as const) assert.ok(!FALLBACKS.includes(filled), `${filled}: the 2024 rules' own`);
  for (const [hook, members] of Object.entries(HOOKS) as [RulesetHook, (r: Ruleset) => unknown[]][]) {
    const borrowed = members(r).every((m, i) => m === members(RULESETS['srd-5.1'])[i]);
    if (FALLBACKS.includes(hook)) assert.ok(borrowed, `${hook} is listed as borrowed but has 2024 members: take it off FALLBACKS`);
    else assert.ok(!members(r).some((m, i) => m === members(RULESETS['srd-5.1'])[i] && typeof m !== 'number'), `${hook} is off FALLBACKS but still borrows a 2014 member`);
  }
  // Filled: the conditions, encounters and the rules of play are the 2024 rules' own.
  for (const hook of ['conditions', 'encounters', 'play'] as RulesetHook[]) assert.ok(!FALLBACKS.includes(hook) && HOOKS[hook](r).every((m, i) => m !== HOOKS[hook](RULESETS['srd-5.1'])[i]), `${hook} is 2024's own`);
});
