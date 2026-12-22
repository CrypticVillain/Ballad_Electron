import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RULESETS } from '../index';

/**
 * The twelve 2024 classes' tables (SRD 5.2), pinned level by level against
 * the numbers written out here by hand from the class Features tables and the
 * feature words (not from scripts/srd52-classes.mjs's formulas): slots or
 * Pact Magic, cantrips, prepared spells, every class column and the features
 * gained (the class's and its SRD subclass's).
 */

const r = RULESETS['srd-5.2'];
const LEVELS = [1, 2, 3, 5, 6, 9, 10, 11, 13, 17, 20] as const;
const cls = (id: string) => r.classes.find((c) => c.id === id)!;

/** A column's values at LEVELS. */
type Col = readonly [number, number, number, number, number, number, number, number, number, number, number];

const FULL: number[][] = [[2], [3], [4, 2], [4, 3, 2], [4, 3, 3], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1]];
const HALF: number[][] = [[2], [2], [3], [4, 2], [4, 2], [4, 3, 2], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2]];
const NONE: number[][] = LEVELS.map(() => []);
/** Pact Magic: [slots, slot level]. */
const PACT = [[1, 1], [2, 1], [2, 2], [2, 3], [2, 3], [2, 5], [2, 5], [3, 5], [3, 5], [4, 5], [4, 5]] as const;

const zero: Col = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const PREP_FULL: Col = [4, 5, 6, 9, 10, 14, 15, 16, 17, 19, 22];
const PREP_HALF: Col = [2, 3, 4, 6, 6, 9, 9, 10, 11, 14, 15];

type Table = { slots: number[][]; cantrips: Col; prepared: Col; columns: Record<string, Col>; features: string[][] };

const TABLES: Record<string, Table> = {
  barbarian: {
    slots: NONE,
    cantrips: zero,
    prepared: zero,
    columns: { rages: [2, 2, 3, 3, 4, 4, 4, 4, 5, 6, 6], rage_damage: [2, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4], weapon_mastery: [2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4] },
    features: [['Rage', 'Unarmored Defense', 'Weapon Mastery'], ['Danger Sense', 'Reckless Attack'], ['Primal Knowledge', 'Frenzy'], ['Extra Attack', 'Fast Movement'], ['Mindless Rage'], ['Brutal Strike'], ['Retaliation'], ['Relentless Rage'], ['Improved Brutal Strike'], ['Improved Brutal Strike (2d10)'], ['Primal Champion']],
  },
  bard: {
    slots: FULL,
    cantrips: [2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4],
    prepared: PREP_FULL,
    columns: { bardic_die: [6, 6, 6, 8, 8, 8, 10, 10, 10, 12, 12] },
    features: [['Bardic Inspiration', 'Spellcasting'], ['Expertise', 'Jack of All Trades'], ['Bonus Proficiencies', 'Cutting Words'], ['Font of Inspiration'], ['Magical Discoveries'], ['Expertise'], ['Magical Secrets'], [], [], [], ['Words of Creation']],
  },
  cleric: {
    slots: FULL,
    cantrips: [3, 3, 3, 4, 4, 4, 5, 5, 5, 5, 5],
    prepared: PREP_FULL,
    columns: { channel_divinity: [0, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4] },
    features: [['Spellcasting', 'Divine Order'], ['Channel Divinity'], ['Disciple of Life', 'Life Domain Spells', 'Preserve Life'], ['Sear Undead'], ['Blessed Healer'], [], ['Divine Intervention'], [], [], ['Supreme Healing'], ['Greater Divine Intervention']],
  },
  druid: {
    slots: FULL,
    cantrips: [2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4],
    prepared: PREP_FULL,
    columns: { wild_shape: [0, 2, 2, 2, 3, 3, 3, 3, 3, 4, 4], wild_shape_forms: [0, 4, 4, 6, 6, 8, 8, 8, 8, 8, 8], wild_shape_cr: [0, 0.25, 0.25, 0.5, 0.5, 1, 1, 1, 1, 1, 1] },
    features: [['Spellcasting', 'Druidic', 'Primal Order'], ['Wild Shape', 'Wild Companion'], ['Circle of the Land Spells', "Land's Aid"], ['Wild Resurgence'], ['Natural Recovery'], [], ["Nature's Ward"], [], [], [], ['Archdruid']],
  },
  fighter: {
    slots: NONE,
    cantrips: zero,
    prepared: zero,
    columns: { second_wind: [2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4], weapon_mastery: [3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6], action_surge: [0, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2], indomitable: [0, 0, 0, 0, 0, 1, 1, 1, 2, 3, 3] },
    features: [['Fighting Style', 'Second Wind', 'Weapon Mastery'], ['Action Surge', 'Tactical Mind'], ['Improved Critical', 'Remarkable Athlete'], ['Extra Attack', 'Tactical Shift'], [], ['Indomitable', 'Tactical Master'], ['Heroic Warrior'], ['Two Extra Attacks'], ['Studied Attacks'], [], ['Three Extra Attacks']],
  },
  monk: {
    slots: NONE,
    cantrips: zero,
    prepared: zero,
    columns: { martial_arts: [6, 6, 6, 8, 8, 8, 8, 10, 10, 12, 12], focus_points: [0, 2, 3, 5, 6, 9, 10, 11, 13, 17, 20], unarmored_movement: [0, 10, 10, 10, 15, 15, 20, 20, 20, 25, 30] },
    features: [['Martial Arts', 'Unarmored Defense'], ["Monk's Focus", 'Unarmored Movement', 'Uncanny Metabolism'], ['Deflect Attacks', 'Open Hand Technique'], ['Extra Attack', 'Stunning Strike'], ['Empowered Strikes', 'Wholeness of Body'], ['Acrobatic Movement'], ['Heightened Focus', 'Self-Restoration'], ['Fleet Step'], ['Deflect Energy'], ['Quivering Palm'], ['Body and Mind']],
  },
  paladin: {
    slots: HALF,
    cantrips: zero,
    prepared: PREP_HALF,
    columns: { channel_divinity: [0, 0, 2, 2, 2, 2, 2, 3, 3, 3, 3], weapon_mastery: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2] },
    features: [['Lay On Hands', 'Spellcasting', 'Weapon Mastery'], ['Fighting Style', "Paladin's Smite"], ['Channel Divinity', 'Oath of Devotion Spells', 'Sacred Weapon'], ['Extra Attack', 'Faithful Steed'], ['Aura of Protection'], ['Abjure Foes'], ['Aura of Courage'], ['Radiant Strikes'], [], [], ['Holy Nimbus']],
  },
  ranger: {
    slots: HALF,
    cantrips: zero,
    prepared: PREP_HALF,
    columns: { favored_enemy: [2, 2, 2, 3, 3, 4, 4, 4, 5, 6, 6], weapon_mastery: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2] },
    features: [['Spellcasting', 'Favored Enemy', 'Weapon Mastery'], ['Deft Explorer', 'Fighting Style'], ["Hunter's Lore", "Hunter's Prey"], ['Extra Attack'], ['Roving'], ['Expertise'], ['Tireless'], ["Superior Hunter's Prey"], ['Relentless Hunter'], ['Precise Hunter'], ['Foe Slayer']],
  },
  rogue: {
    slots: NONE,
    cantrips: zero,
    prepared: zero,
    columns: { sneak_attack: [1, 1, 2, 3, 3, 5, 5, 6, 7, 9, 10], weapon_mastery: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2] },
    features: [['Expertise', 'Sneak Attack', "Thieves' Cant", 'Weapon Mastery'], ['Cunning Action'], ['Steady Aim', 'Fast Hands', 'Second-Story Work'], ['Cunning Strike', 'Uncanny Dodge'], ['Expertise'], ['Supreme Sneak'], [], ['Improved Cunning Strike'], ['Use Magic Device'], ["Thief's Reflexes"], ['Stroke of Luck']],
  },
  sorcerer: {
    slots: FULL,
    cantrips: [4, 4, 4, 5, 5, 5, 6, 6, 6, 6, 6],
    prepared: [2, 4, 6, 9, 10, 14, 15, 16, 17, 19, 22],
    columns: { sorcery_points: [0, 2, 3, 5, 6, 9, 10, 11, 13, 17, 20], metamagic: [0, 2, 2, 2, 2, 2, 4, 4, 4, 6, 6] },
    features: [['Spellcasting', 'Innate Sorcery'], ['Font of Magic', 'Metamagic'], ['Draconic Resilience', 'Draconic Spells'], ['Sorcerous Restoration'], ['Elemental Affinity'], [], [], [], [], [], ['Arcane Apotheosis']],
  },
  warlock: {
    slots: NONE,
    cantrips: [2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4],
    prepared: [2, 3, 4, 6, 7, 10, 10, 11, 12, 14, 15],
    columns: {
      invocations: [1, 3, 3, 5, 5, 7, 7, 7, 8, 9, 10],
      pact_slots: PACT.map(([n]) => n) as unknown as Col,
      slot_level: PACT.map(([, l]) => l) as unknown as Col,
      mystic_arcanum: [0, 0, 0, 0, 0, 0, 0, 6, 7, 9, 9],
    },
    features: [['Eldritch Invocations', 'Pact Magic'], ['Magical Cunning'], ["Dark One's Blessing", 'Fiend Spells'], [], ["Dark One's Own Luck"], ['Contact Patron'], ['Fiendish Resilience'], ['Mystic Arcanum (Level 6)'], ['Mystic Arcanum (Level 7)'], ['Mystic Arcanum (Level 9)'], ['Eldritch Master']],
  },
  wizard: {
    slots: FULL,
    cantrips: [3, 3, 3, 4, 4, 4, 5, 5, 5, 5, 5],
    prepared: [4, 5, 6, 9, 10, 14, 15, 16, 17, 22, 25],
    columns: {},
    features: [['Spellcasting', 'Ritual Adept', 'Arcane Recovery'], ['Scholar'], ['Evocation Savant', 'Potent Cantrip'], ['Memorize Spell'], ['Sculpt Spells'], [], ['Empowered Evocation'], [], [], [], ['Signature Spells']],
  },
};

test('the 2024 class tables, levels 1, 2, 3, 5, 6, 9, 10, 11, 13, 17 and 20: slots, Pact Magic, cantrips, prepared spells, columns, features', () => {
  assert.deepEqual(Object.keys(TABLES), r.classes.map((c) => c.id), 'every class is pinned');
  for (const [id, t] of Object.entries(TABLES)) {
    const c = cls(id);
    LEVELS.forEach((level, i) => {
      const at = `${c.name} ${level}`;
      const row = c.levels[level - 1]!;
      // Slots: a warlock's are Pact Magic, never spell slots.
      assert.deepEqual(r.slotsAt(c, level).map(([max]) => max).filter((n) => n > 0), t.slots[i], `${at}: slots`);
      if (id === 'warlock') assert.deepEqual(r.pactAt(c, level), { max: PACT[i]![0], level: PACT[i]![1], used: 0 }, `${at}: Pact Magic`);
      else assert.equal(r.pactAt(c, level), undefined, `${at}: no Pact Magic`);
      const counts = r.spellCounts(c, level);
      assert.equal(counts.cantrips, t.cantrips[i], `${at}: cantrips`);
      assert.equal(counts.spells, t.prepared[i], `${at}: prepared spells`);
      const expected = Object.fromEntries(Object.entries(t.columns).map(([k, col]) => [k, col[i]!]).filter(([k, v]) => !(k === 'mystic_arcanum' && v === 0)));
      assert.deepEqual(row.extra, expected, `${at}: class columns`);
      assert.deepEqual(r.featuresAt(c, level, true).map((f) => f.trait.name), t.features[i], `${at}: features`);
    });
    // Ability Score Improvements, and the Epic Boon at 19.
    const asi = id === 'fighter' ? [4, 6, 8, 12, 14, 16] : id === 'rogue' ? [4, 8, 10, 12, 16] : [4, 8, 12, 16];
    assert.deepEqual(c.levels.filter((l) => l.asi).map((l) => l.level), asi, `${c.name}: ASI levels`);
    assert.equal((c.levels[18]!.extra as Record<string, number>).epic_boon, 1, `${c.name}: Epic Boon at 19`);
    assert.equal(c.subclass?.level, 3, `${c.name}: subclass at 3`);
  }
});

test('the 2024 classes’ hit dice, saves, skills and proficiencies', () => {
  const row = (id: string) => {
    const c = cls(id);
    return [c.hitDie, c.saves.join('/'), c.skillChoice.choose, c.spellcasting];
  };
  assert.deepEqual(r.classes.map((c) => [c.id, ...row(c.id)]), [
    ['barbarian', 12, 'str/con', 2, null],
    ['bard', 8, 'dex/cha', 3, 'cha'],
    ['cleric', 8, 'wis/cha', 2, 'wis'],
    ['druid', 8, 'int/wis', 2, 'wis'],
    ['fighter', 10, 'str/con', 2, null],
    ['monk', 8, 'str/dex', 2, null],
    ['paladin', 10, 'wis/cha', 2, 'cha'],
    ['ranger', 10, 'str/dex', 3, 'wis'],
    ['rogue', 8, 'dex/int', 4, null],
    ['sorcerer', 6, 'con/cha', 2, 'cha'],
    ['warlock', 8, 'wis/cha', 2, 'cha'],
    ['wizard', 6, 'int/wis', 2, 'int'],
  ]);
  assert.equal(cls('bard').skillChoice.from.length, 18, 'a bard picks any three');
  assert.ok(cls('wizard').skillChoice.from.includes('Nature'), '2024 wizards can pick Nature');
  assert.ok(cls('fighter').skillChoice.from.includes('Persuasion'), '2024 fighters can pick Persuasion');
  assert.deepEqual(cls('monk').proficiencies.slice(0, 2), ['Simple Weapons', 'Martial Weapons (Light)']);
  assert.ok(!cls('monk').proficiencies.some((p) => /Armor|Shield/.test(p)), 'a monk trains in no armor');
  assert.ok(cls('druid').proficiencies.includes('Herbalism Kit'));
});

test('the 2024 warlock’s Invocations column, every level: 1 at 1, 3 at 2, 5 at 5, 6 at 7, 7 at 9, 8 at 12, 9 at 15, 10 at 18', () => {
  const col = cls('warlock').levels.map((l) => (l.extra as Record<string, number>).invocations);
  assert.deepEqual(col, [1, 3, 3, 3, 5, 5, 6, 6, 7, 7, 7, 8, 8, 8, 9, 9, 9, 10, 10, 10]);
});
