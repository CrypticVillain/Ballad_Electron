import '@/lib/test-env';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { featuresAt, mergeFeatures, mechanics, pactAt, refreshFeatures, toFeature } from '@/lib/compendium/classes';
import { casterLevel, multiclassSlots, multiclassProficiencies, prerequisiteText, settleFeatures } from '@/lib/compendium/multiclass';
import type { ClassEntry, Feature, PlayerCharacter } from '@/lib/model';
import { featureSpellCard } from '@/play/sheet/cards';
import { SRD_SPELLS } from '@/lib/compendium';
import { RULESETS } from '../index';
import { invocationFeature, invocationsKnown } from '../warlock';

/**
 * The 2014 classes (SRD 5.1), level by level, against the SRD 5.1's class
 * tables: written out from the rules, not read back from the data.
 */
const r = RULESETS['srd-5.1'];
const cls = (id: string) => r.classes.find((c) => c.id === id)!;
// +3 in every casting ability (16), for the prepared counts.
const scores = { str: 16, dex: 14, con: 14, int: 16, wis: 16, cha: 16 };
const LEVELS = [1, 2, 3, 5, 6, 9, 10, 11, 13, 17, 20] as const;
const at = <T>(...v: T[]) => v;

const FULL = at([2], [3], [4, 2], [4, 3, 2], [4, 3, 3], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1]);
const HALF = at([], [2], [3], [4, 2], [4, 2], [4, 3, 2], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2]);
const NONE = LEVELS.map(() => []);
const ZERO = LEVELS.map(() => 0);

type Row = {
  hitDie: number;
  saves: string[];
  skills: number;
  subclass: [string, number];
  asi: number[];
  slots: number[][];
  /** Pact Magic: [slots, slot level] (warlock). */
  pact?: [number, number][];
  cantrips: number[];
  /** Spells known, or prepared with a +3 modifier, or a wizard's spellbook. */
  spells: number[];
  prepared?: boolean;
  /** Class-table columns, at the levels above. */
  columns: Record<string, unknown[]>;
  /** The features (class and subclass) gained at each of the levels above. */
  features: string[][];
};

const ASI = [4, 8, 12, 16, 19];

const TABLE: Record<string, Row> = {
  barbarian: {
    hitDie: 12, saves: ['str', 'con'], skills: 2, subclass: ['Berserker', 3], asi: ASI, slots: NONE, cantrips: ZERO, spells: ZERO,
    columns: { rage_count: [2, 2, 3, 3, 4, 4, 4, 4, 5, 6, 9999], rage_damage_bonus: [2, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4], brutal_critical_dice: [0, 0, 0, 0, 0, 1, 1, 1, 2, 3, 3] },
    features: [['Rage', 'Unarmored Defense'], ['Reckless Attack', 'Danger Sense'], ['Frenzy'], ['Extra Attack', 'Fast Movement'], ['Mindless Rage'], ['Brutal Critical (1 die)'], ['Intimidating Presence'], ['Relentless Rage'], ['Brutal Critical (2 dice)'], ['Brutal Critical (3 dice)'], ['Primal Champion']],
  },
  bard: {
    hitDie: 8, saves: ['dex', 'cha'], skills: 3, subclass: ['Lore', 3], asi: ASI, slots: FULL,
    cantrips: [2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4], spells: [4, 5, 6, 8, 9, 12, 14, 15, 16, 20, 22],
    columns: { bardic_inspiration_die: [6, 6, 6, 8, 8, 8, 10, 10, 10, 12, 12], song_of_rest_die: [0, 6, 6, 6, 6, 8, 8, 8, 10, 12, 12] },
    features: [['Spellcasting: Bard', 'Bardic Inspiration (d6)'], ['Jack of All Trades', 'Song of Rest (d6)'], ['Expertise', 'Bonus Proficiencies', 'Cutting Words'], ['Bardic Inspiration (d8)', 'Font of Inspiration'], ['Countercharm', 'Additional Magical Secrets'], ['Song of Rest (d8)'], ['Expertise', 'Bardic Inspiration (d10)', 'Magical Secrets'], [], ['Song of Rest (d10)'], ['Song of Rest (d12)'], ['Superior Inspiration']],
  },
  cleric: {
    hitDie: 8, saves: ['wis', 'cha'], skills: 2, subclass: ['Life', 1], asi: ASI, slots: FULL,
    cantrips: [3, 3, 3, 4, 4, 4, 5, 5, 5, 5, 5], spells: [4, 5, 6, 8, 9, 12, 13, 14, 16, 20, 23], prepared: true,
    columns: { channel_divinity_charges: [0, 1, 1, 1, 2, 2, 2, 2, 2, 2, 3], destroy_undead_cr: [0, 0, 0, 0.5, 0.5, 1, 1, 2, 2, 4, 4] },
    features: [['Spellcasting: Cleric', 'Domain Spells', 'Bonus Proficiency', 'Disciple of Life'], ['Channel Divinity (1/rest)', 'Channel Divinity: Turn Undead', 'Channel Divinity: Preserve Life'], [], ['Destroy Undead (CR 1/2 or below)'], ['Channel Divinity (2/rest)', 'Blessed Healer'], [], ['Divine Intervention'], ['Destroy Undead (CR 2 or below)'], [], ['Destroy Undead (CR 4 or below)', 'Supreme Healing'], ['Divine Intervention Improvement']],
  },
  druid: {
    hitDie: 8, saves: ['int', 'wis'], skills: 2, subclass: ['Land', 2], asi: ASI, slots: FULL,
    cantrips: [2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4], spells: [4, 5, 6, 8, 9, 12, 13, 14, 16, 20, 23], prepared: true,
    columns: { wild_shape_max_cr: [0, 0.25, 0.25, 0.5, 0.5, 1, 1, 1, 1, 1, 1], wild_shape_swim: [false, false, false, true, true, true, true, true, true, true, true], wild_shape_fly: [false, false, false, false, false, true, true, true, true, true, true] },
    features: [['Spellcasting: Druid', 'Druidic'], ['Wild Shape (CR 1/4 or below, no flying or swim speed)', 'Bonus Cantrip', 'Natural Recovery'], ['Circle Spells'], [], ["Land's Stride"], [], ["Nature's Ward"], [], [], [], ['Archdruid']],
  },
  fighter: {
    hitDie: 10, saves: ['str', 'con'], skills: 2, subclass: ['Champion', 3], asi: [4, 6, 8, 12, 14, 16, 19], slots: NONE, cantrips: ZERO, spells: ZERO,
    columns: { action_surges: [0, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2], indomitable_uses: [0, 0, 0, 0, 0, 1, 1, 1, 2, 3, 3], extra_attacks: [0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 3] },
    features: [['Fighting Style', 'Second Wind'], ['Action Surge (1 use)'], ['Improved Critical'], ['Extra Attack'], [], ['Indomitable (1 use)'], ['Additional Fighting Style'], ['Extra Attack (2)'], ['Indomitable (2 uses)'], ['Action Surge (2 uses)', 'Indomitable (3 uses)'], ['Extra Attack (3)']],
  },
  monk: {
    hitDie: 8, saves: ['str', 'dex'], skills: 2, subclass: ['Open Hand', 3], asi: ASI, slots: NONE, cantrips: ZERO, spells: ZERO,
    columns: { martial_arts: [4, 4, 4, 6, 6, 6, 6, 8, 8, 10, 10].map((d) => ({ dice_count: 1, dice_value: d })), ki_points: [0, 2, 3, 5, 6, 9, 10, 11, 13, 17, 20], unarmored_movement: [0, 10, 10, 10, 15, 15, 20, 20, 20, 25, 30] },
    features: [['Unarmored Defense', 'Martial Arts'], ['Ki', 'Flurry of Blows', 'Patient Defense', 'Step of the Wind', 'Unarmored Movement'], ['Deflect Missiles', 'Open Hand Technique'], ['Extra Attack', 'Stunning Strike'], ['Ki Empowered Strikes', 'Wholeness of Body'], ['Unarmored Movement improvement'], ['Purity of Body'], ['Tranquility'], ['Tongue of the Sun and Moon'], ['Quivering Palm'], ['Perfect Self']],
  },
  paladin: {
    hitDie: 10, saves: ['wis', 'cha'], skills: 2, subclass: ['Devotion', 3], asi: ASI, slots: HALF,
    cantrips: ZERO, spells: [0, 4, 4, 5, 6, 7, 8, 8, 9, 11, 13], prepared: true,
    columns: { aura_range: [0, 0, 0, 0, 10, 10, 10, 10, 10, 10, 30] },
    features: [['Divine Sense', 'Lay on Hands'], ['Fighting Style', 'Spellcasting: Paladin', 'Divine Smite'], ['Divine Health', 'Oath Spells', 'Channel Divinity', 'Channel Divinity: Sacred Weapon', 'Channel Divinity: Turn the Unholy'], ['Extra Attack'], ['Aura of Protection'], [], ['Aura of Courage'], ['Improved Divine Smite'], [], [], ['Holy Nimbus']],
  },
  ranger: {
    hitDie: 10, saves: ['str', 'dex'], skills: 3, subclass: ['Hunter', 3], asi: ASI, slots: HALF,
    cantrips: ZERO, spells: [0, 2, 3, 4, 4, 6, 6, 7, 8, 10, 11],
    columns: { favored_enemies: [1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3], favored_terrain: [1, 1, 1, 1, 2, 2, 3, 3, 3, 3, 3] },
    features: [['Favored Enemy (1 type)', 'Natural Explorer (1 terrain type)'], ['Fighting Style', 'Spellcasting: Ranger'], ['Primeval Awareness', "Hunter's Prey"], ['Extra Attack'], ['Favored Enemy (2 types)', 'Natural Explorer (2 terrain types)'], [], ['Natural Explorer (3 terrain types)', 'Hide in Plain Sight'], ['Multiattack'], [], [], ['Foe Slayer']],
  },
  rogue: {
    hitDie: 8, saves: ['dex', 'int'], skills: 4, subclass: ['Thief', 3], asi: [4, 8, 10, 12, 16, 19], slots: NONE, cantrips: ZERO, spells: ZERO,
    columns: { sneak_attack: [1, 1, 2, 3, 3, 5, 5, 6, 7, 9, 10].map((n) => ({ dice_count: n, dice_value: 6 })) },
    features: [['Expertise', 'Sneak Attack', "Thieves' Cant"], ['Cunning Action'], ['Fast Hands', 'Second-Story Work'], ['Uncanny Dodge'], ['Expertise'], ['Supreme Sneak'], [], ['Reliable Talent'], ['Use Magic Device'], ["Thief's Reflexes"], ['Stroke of Luck']],
  },
  sorcerer: {
    hitDie: 6, saves: ['con', 'cha'], skills: 2, subclass: ['Draconic', 1], asi: ASI, slots: FULL,
    cantrips: [4, 4, 4, 5, 5, 5, 6, 6, 6, 6, 6], spells: [2, 3, 4, 6, 7, 10, 11, 12, 13, 15, 15],
    columns: { sorcery_points: [0, 2, 3, 5, 6, 9, 10, 11, 13, 17, 20], metamagic_known: [0, 0, 2, 2, 2, 2, 3, 3, 3, 4, 4] },
    features: [['Spellcasting: Sorcerer', 'Dragon Ancestor', 'Draconic Resilience'], ['Font of Magic', 'Flexible Casting: Creating Spell Slots', 'Flexible Casting: Converting Spell Slot'], ['Metamagic'], [], ['Elemental Affinity'], [], ['Metamagic'], [], [], ['Metamagic'], ['Sorcerous Restoration']],
  },
  warlock: {
    hitDie: 8, saves: ['wis', 'cha'], skills: 2, subclass: ['Fiend', 1], asi: ASI, slots: NONE,
    pact: [[1, 1], [2, 1], [2, 2], [2, 3], [2, 3], [2, 5], [2, 5], [3, 5], [3, 5], [4, 5], [4, 5]],
    cantrips: [2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4], spells: [2, 3, 4, 6, 7, 10, 10, 11, 12, 14, 15],
    columns: {
      invocations_known: [0, 2, 2, 3, 3, 5, 5, 5, 6, 7, 8],
      mystic_arcanum_level_6: [0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1],
      mystic_arcanum_level_7: [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1],
      mystic_arcanum_level_8: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1],
      mystic_arcanum_level_9: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1],
    },
    features: [['Pact Magic', "Dark One's Blessing"], ['Eldritch Invocations'], ['Pact Boon'], [], ["Dark One's Own Luck"], [], ['Fiendish Resilience'], ['Mystic Arcanum (6th level)'], ['Mystic Arcanum (7th level)'], ['Mystic Arcanum (9th level)'], ['Eldritch Master']],
  },
  wizard: {
    hitDie: 6, saves: ['int', 'wis'], skills: 2, subclass: ['Evocation', 2], asi: ASI, slots: FULL,
    cantrips: [3, 3, 3, 4, 4, 4, 5, 5, 5, 5, 5], spells: [6, 8, 10, 14, 16, 22, 24, 26, 30, 38, 44], prepared: true,
    columns: { arcane_recovery_levels: [1, 1, 2, 3, 3, 5, 5, 6, 7, 9, 10] },
    features: [['Spellcasting: Wizard', 'Arcane Recovery'], ['Evocation Savant', 'Sculpt Spells'], [], [], ['Potent Cantrip'], [], ['Empowered Evocation'], [], [], [], ['Signature Spell']],
  },
};

for (const [id, row] of Object.entries(TABLE)) {
  test(`${id} (2014): hit die, saves, skills, subclass, ability score improvements, and levels ${LEVELS.join(', ')} by the SRD 5.1 table`, () => {
    const c = cls(id);
    assert.equal(c.levels.length, 20);
    assert.equal(c.hitDie, row.hitDie);
    assert.deepEqual(c.saves, row.saves);
    assert.equal(c.skillChoice.choose, row.skills);
    assert.deepEqual([c.subclass?.name, c.subclass?.level], row.subclass);
    assert.deepEqual(c.levels.filter((l) => l.asi).map((l) => l.level), row.asi);
    LEVELS.forEach((level, i) => {
      const where = `${id} ${level}`;
      const l = c.levels[level - 1]!;
      assert.deepEqual(l.slots?.filter((n) => n > 0) ?? [], row.pact ? [row.pact[i]![0]] : row.slots[i], `${where}: slots`);
      if (row.pact) {
        assert.deepEqual(r.slotsAt(c, level).filter(([max]) => max > 0), [], `${where}: Pact Magic isn't spell slots`);
        const pact = pactAt(c, level);
        assert.deepEqual([pact?.max, pact?.level], row.pact[i], `${where}: Pact Magic`);
      } else {
        assert.equal(pactAt(c, level), undefined);
        assert.deepEqual(r.slotsAt(c, level).map(([max]) => max).filter((n) => n > 0), row.slots[i], `${where}: sheet slots`);
      }
      const counts = r.spellCounts(c, level, scores);
      assert.equal(counts.cantrips, row.cantrips[i], `${where}: cantrips`);
      assert.equal(counts.spells, row.spells[i], `${where}: spells`);
      if (counts.spells) assert.equal(counts.prepared, Boolean(row.prepared), `${where}: prepared or known`);
      for (const [col, values] of Object.entries(row.columns)) assert.deepEqual(l.extra[col], values[i], `${where}: ${col}`);
      assert.deepEqual(featuresAt(c, level, true).map((f) => f.trait.name), row.features[i], `${where}: features`);
    });
  });
}

test('2014 warlock: invocations known at every level (2 at 2nd, one more at 5, 7, 9, 12, 15, 18)', () => {
  const want = [0, 2, 2, 2, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 7, 7, 7, 8, 8, 8];
  assert.deepEqual(Array.from({ length: 20 }, (_, i) => invocationsKnown(r, i + 1)), want);
});

test('2014 warlock: the SRD 5.1’s 32 invocations, their prerequisites, and the three Pact Boons', () => {
  const by = Object.fromEntries(r.invocations.map((i) => [i.name, i]));
  assert.equal(r.invocations.length, 32);
  const needs = (name: string) => [by[name]!.level, by[name]!.requires ?? '', by[name]!.cantrip ?? ''];
  assert.deepEqual(needs('Agonizing Blast'), [1, '', 'Eldritch Blast']);
  assert.deepEqual(needs('Eldritch Spear'), [1, '', 'Eldritch Blast']);
  assert.deepEqual(needs('Repelling Blast'), [1, '', 'Eldritch Blast']);
  assert.deepEqual(needs('Book of Ancient Secrets'), [1, 'Pact of the Tome', '']);
  assert.deepEqual(needs('Voice of the Chain Master'), [1, 'Pact of the Chain', '']);
  assert.deepEqual(needs('Thirsting Blade'), [5, 'Pact of the Blade', '']);
  assert.deepEqual(needs('Lifedrinker'), [12, 'Pact of the Blade', '']);
  assert.deepEqual(needs('Chains of Carceri'), [15, 'Pact of the Chain', '']);
  const byLevel = (level: number) => r.invocations.filter((i) => i.level === level && !i.requires).map((i) => i.name);
  assert.deepEqual(byLevel(5), ['Mire the Mind', 'One with Shadows', 'Sign of Ill Omen']);
  assert.deepEqual(byLevel(7), ['Bewitching Whispers', 'Dreadful Word', 'Sculptor of Flesh']);
  assert.deepEqual(byLevel(9), ['Ascendant Step', 'Minions of Chaos', 'Otherworldly Leap', 'Whispers of the Grave']);
  assert.deepEqual(byLevel(15), ['Master of Myriad Forms', 'Visions of Distant Realms', 'Witch Sight']);
  // At will without a slot, or once a long rest with a warlock slot.
  assert.deepEqual(['Armor of Shadows', 'Fiendish Vigor', 'Mask of Many Faces', 'Ascendant Step', 'Chains of Carceri'].map((n) => by[n]!.spell), ['Mage Armor', 'False Life', 'Disguise Self', 'Levitate', 'Hold Monster']);
  assert.deepEqual(['Thief of Five Fates', 'Mire the Mind', 'Sign of Ill Omen', 'Bewitching Whispers', 'Dreadful Word', 'Sculptor of Flesh', 'Minions of Chaos'].map((n) => [by[n]!.learns, by[n]!.uses]), [['Bane', 1], ['Slow', 1], ['Bestow Curse', 1], ['Compulsion', 1], ['Confusion', 1], ['Polymorph', 1], ['Conjure Elemental', 1]]);
  assert.deepEqual(r.pactBoons.map((b) => b.name), ['Pact of the Blade', 'Pact of the Chain', 'Pact of the Tome']);
});

test('Armor of Shadows: its Mage Armor sets the Armor Class to 13 + Dexterity while unarmored', () => {
  const armor = invocationFeature(r.invocations.find((i) => i.name === 'Armor of Shadows')!);
  const pc = { id: 'w', name: 'Vex', ruleset: 'srd-5.1', className: 'Warlock', classId: 'warlock', subclass: '', level: 2, abilities: { ...scores, dex: 16 }, ac: 13, inventory: [], spellcasting: 'cha', slots: Array.from({ length: 9 }, () => [0, 0]), traits: [armor], spells: [] } as unknown as PlayerCharacter;
  const sent = featureSpellCard(pc, armor, SRD_SPELLS.find((s) => s.name === 'Mage Armor'), { mode: 'normal', d20Extra: '', damageExtra: '' }, () => 0.5, r);
  assert.equal(sent.card.facts?.find((f) => f.label === 'Armor Class')?.value, '13 → 16');
  assert.equal(sent.changes?.ac, undefined, 'offered, not set');
  assert.equal(sent.card.armor?.ac, 16);
});

test('2014 features that grow: uses, dice and what brings them back', () => {
  const m = (id: string, name: string, level: number) => mechanics(name, '', cls(id), level, scores);
  assert.deepEqual(m('bard', 'Song of Rest (d8)', 9).roll, '1d8');
  assert.deepEqual(m('bard', 'Bardic Inspiration (d6)', 4).uses, { max: 3, used: 0, reset: 'long' });
  assert.deepEqual(m('bard', 'Bardic Inspiration (d8)', 5).uses, { max: 3, used: 0, reset: 'short' }, 'Font of Inspiration');
  assert.deepEqual(m('druid', 'Wild Shape (CR 1 or below)', 19).uses, { max: 2, used: 0, reset: 'short' });
  assert.equal(m('druid', 'Wild Shape (CR 1 or below)', 20).uses, null, 'Archdruid');
  assert.equal(m('barbarian', 'Rage', 20).uses, null, 'Primal Champion');
  assert.deepEqual(m('paladin', 'Cleansing Touch', 14).uses, { max: 3, used: 0, reset: 'long' });
  assert.deepEqual(m('paladin', 'Holy Nimbus', 20).uses, { max: 1, used: 0, reset: 'long' });
  assert.equal(m('paladin', 'Divine Smite', 2).roll, '2d8');
  assert.equal(m('paladin', 'Improved Divine Smite', 11).roll, '1d8');
  assert.deepEqual(m('wizard', 'Signature Spell', 20).uses, { max: 2, used: 0, reset: 'short' });
  assert.deepEqual(m('cleric', 'Channel Divinity (2/rest)', 6).uses, { max: 2, used: 0, reset: 'short' });
  assert.deepEqual(m('fighter', 'Indomitable (2 uses)', 13).uses, { max: 2, used: 0, reset: 'long' });
  assert.equal(m('rogue', 'Sneak Attack', 11).roll, '6d6');
  assert.equal(m('monk', 'Martial Arts', 11).roll, '1d8+2');
  assert.deepEqual(m('monk', 'Ki', 7).uses, { max: 7, used: 0, reset: 'short' });
  assert.deepEqual(m('sorcerer', 'Font of Magic', 9).uses, { max: 9, used: 0, reset: 'long' });
  assert.deepEqual(m('paladin', 'Lay on Hands', 6).uses, { max: 30, used: 0, reset: 'long' });

  // Leveling up: the grown feature takes the lesser one's place (not a second copy).
  const built = (id: string, level: number) => mergeFeatures([], Array.from({ length: level }, (_, i) => featuresAt(cls(id), i + 1, true)).flat().map(({ trait, source }) => toFeature(trait, source, cls(id), level, scores)));
  const named = (list: Feature[], re: RegExp) => list.filter((f) => re.test(f.name)).map((f) => f.name);
  assert.deepEqual(named(built('barbarian', 17), /^Brutal Critical/), ['Brutal Critical (3 dice)']);
  assert.deepEqual(named(built('ranger', 14), /^Favored Enemy|^Natural Explorer/), ['Favored Enemy (3 enemies)', 'Natural Explorer (3 terrain types)']);
  assert.deepEqual(named(built('cleric', 9), /^Domain Spells/), ['Domain Spells']);
  // Rage and Wild Shape stop being counted at 20.
  const entry = (id: string, level: number): ClassEntry => ({ className: cls(id).name, classId: id, subclass: '', level });
  const rage = built('barbarian', 19).find((f) => f.name === 'Rage')!;
  assert.deepEqual(rage.uses, { max: 6, used: 0, reset: 'long' });
  assert.equal(refreshFeatures([rage], [entry('barbarian', 20)], scores)[0]!.uses, null);
  const shape = built('druid', 19).find((f) => f.name.startsWith('Wild Shape'))!;
  assert.equal(refreshFeatures([shape], [entry('druid', 20)], scores)[0]!.uses, null);
});

test('2014 multiclassing: 13s, what joining gives, the shared slot table, Pact Magic apart, overlaps', () => {
  assert.deepEqual(['fighter', 'monk', 'paladin', 'ranger', 'wizard'].map((id) => prerequisiteText(cls(id))), ['Strength 13 or Dexterity 13', 'Dexterity 13 and Wisdom 13', 'Strength 13 and Charisma 13', 'Dexterity 13 and Wisdom 13', 'Intelligence 13']);
  assert.deepEqual(multiclassProficiencies(cls('rogue')).proficiencies, ['Light Armor', "Thieves' Tools"]);
  assert.deepEqual(multiclassProficiencies(cls('sorcerer')).proficiencies, []);
  const e = (id: string, level: number, subclass = ''): ClassEntry => ({ className: cls(id).name, classId: id, subclass, level });
  // Full levels, half the paladin's and ranger's, a third of an Eldritch Knight's: each rounded down.
  assert.equal(casterLevel([e('wizard', 3), e('paladin', 3), e('ranger', 5), e('fighter', 5, 'Eldritch Knight')]), 3 + 1 + 2 + 1);
  assert.deepEqual(multiclassSlots([e('cleric', 3), e('paladin', 5)]).slots!.filter((n) => n > 0), [4, 3, 2], 'caster level 5');
  assert.deepEqual(multiclassSlots([e('paladin', 3), e('ranger', 3)]).slots!.filter((n) => n > 0), [3], 'caster level 2');
  assert.deepEqual(multiclassSlots([e('sorcerer', 3), e('warlock', 5)]), { slots: cls('sorcerer').levels[2]!.slots, pact: { level: 3, max: 2 } });
  // Extra Attack from two classes: the most, not the sum.
  const own = (name: string, source: string): Feature => ({ id: name, name, source, text: '' });
  const settled = settleFeatures([own('Extra Attack (2)', 'Fighter')], [{ trait: { name: 'Extra Attack', text: '' }, source: 'Paladin' }], [e('fighter', 11)]);
  assert.deepEqual([settled.gained.length, settled.had.length], [0, 1]);
});

test('2014 proficiencies read as the SRD lists them', () => {
  assert.ok(cls('wizard').proficiencies.includes('Light crossbows'));
  assert.ok(!cls('sorcerer').proficiencies.some((p) => /^light$/i.test(p.trim()) || p === 'Crossbows, light'));
  assert.ok(cls('bard').proficiencies.includes('Three musical instruments of your choice'));
  assert.ok(cls('monk').proficiencies.some((p) => /artisan/.test(p)));
});
