import '@/lib/test-env';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createPc, createWorld } from '@/lib/actions';
import { buildCharacter, CLASSES, emptyDraft, featureOwner, pactAt, refreshFeatures, slotsAt } from '@/lib/compendium/classes';
import {
  addProficiencies,
  blockedBy,
  casterLevel,
  castersOf,
  changeClasses,
  meetsPrerequisites,
  multiclassProficiencies,
  multiclassSlots,
  settleFeatures,
  slotChoices,
  slotsFor,
  spellAbility,
  spellClass,
} from '@/lib/compendium/multiclass';
import { emptyVault, live, type Abilities, type ClassEntry, type Feature, type PlayerCharacter } from '@/lib/model';
import { classesOf, classLine, classNames, hitDice, recoverHitDice, setHitDiceUsed, subclassLine, withClasses } from '@/lib/multiclass';
import { longRest, shortRest } from '@/lib/tabletop';
import { spellCard, hitDieCard } from '@/play/sheet/cards';
import { campaignContents, copyCampaign, everything } from '@/tabletop/copy/copy';
import { useVault } from '@/stores/vault';

const cls = (id: string) => CLASSES.find((c) => c.id === id)!;
const entry = (id: string, level: number, subclass = ''): ClassEntry => ({ className: cls(id).name, classId: id, subclass, level, hitDie: cls(id).hitDie });
const scores = (s: Partial<Abilities> = {}): Abilities => ({ str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10, ...s });
const emptySlots = () => Array.from({ length: 9 }, () => [0, 0] as [number, number]);
/** A sheet with these classes, the first one's in its own fields. */
const sheet = (classes: ClassEntry[], more: Partial<PlayerCharacter> = {}): PlayerCharacter =>
  ({ name: 'Ines', abilities: scores({ int: 16, wis: 14, cha: 16 }), saves: [], skills: [], expertise: [], slots: emptySlots(), spells: [], traits: [], hp: { max: 30, current: 30, temp: 0 }, spellcasting: null, ...withClasses(classes), ...more }) as unknown as PlayerCharacter;
const plain = { mode: 'normal' as const, d20Extra: '', damageExtra: '' };
const maxes = (slots: [number, number][] | number[] | null) => (slots ?? []).map((s) => (Array.isArray(s) ? s[0] : s)).filter((n) => n > 0);

// ── Reading and writing a sheet's classes ──

test('a sheet of one class (an old one too) reads as that one class at its level', () => {
  const old = { className: 'Fighter', subclass: 'Champion', level: 5, classId: 'fighter', hitDie: 10 };
  assert.deepEqual(classesOf(old), [{ className: 'Fighter', subclass: 'Champion', level: 5, classId: 'fighter', subclassId: undefined, hitDie: 10 }]);
  assert.equal(classLine(old), 'Fighter 5');
  assert.equal(classNames(old), 'Fighter');
  assert.equal(classLine({ className: '', level: 3 }), '3');
  // No hit dice kept for one class: nothing about it changes.
  assert.equal(withClasses(classesOf(old)).classes, undefined);
});

test('several classes: the first in the sheet’s own fields, the level their total, the list beside them', () => {
  const fields = withClasses([entry('fighter', 3, 'Champion'), entry('wizard', 2)]);
  assert.equal(fields.className, 'Fighter');
  assert.equal(fields.subclass, 'Champion');
  assert.equal(fields.hitDie, 10);
  assert.equal(fields.level, 5);
  assert.equal(fields.classes?.length, 2);
  assert.equal(classLine(fields), 'Fighter 3 / Wizard 2');
  assert.equal(classNames(fields), 'Fighter 3 / Wizard 2');
  assert.equal(subclassLine(fields), 'Champion');
});

test('the sheet’s fields win over the list: a renamed first class, a level changed on its own', () => {
  const fields = { ...withClasses([entry('fighter', 3), entry('wizard', 2)]), className: 'Swordmage' };
  assert.equal(classesOf(fields)[0]!.className, 'Swordmage');
  assert.deepEqual(classesOf({ ...fields, level: 7 }).map((c) => c.level), [5, 2], 'more levels go on the first class');
  assert.deepEqual(classesOf({ ...fields, level: 3 }).map((c) => c.level), [1, 2], 'fewer come off the first, down to 1');
  assert.deepEqual(classesOf({ ...fields, level: 2 }).map((c) => c.level), [1, 1], '…then off the last');
});

// ── Prerequisites and proficiencies ──

test('joining a class needs its 13s, and the 13s of the classes they have', () => {
  assert.ok(meetsPrerequisites(cls('fighter'), scores({ dex: 13 })), 'a fighter needs Strength or Dexterity');
  assert.ok(!meetsPrerequisites(cls('fighter'), scores({ str: 12, dex: 12 })));
  assert.ok(!meetsPrerequisites(cls('monk'), scores({ dex: 15, wis: 12 })), 'a monk needs both');
  assert.ok(meetsPrerequisites(cls('paladin'), scores({ str: 13, cha: 13 })));
  const fighter = [entry('fighter', 3)];
  assert.deepEqual(blockedBy(fighter, cls('wizard'), scores({ str: 15, int: 13 })), []);
  assert.deepEqual(blockedBy(fighter, cls('wizard'), scores({ str: 15, int: 12 })).map((c) => c.id), ['wizard']);
  assert.deepEqual(blockedBy(fighter, cls('wizard'), scores({ str: 12, int: 16 })).map((c) => c.id), ['fighter'], 'leaving the fighter needs its 13 too');
  assert.deepEqual(blockedBy([{ className: 'Blood Hunter', subclass: '', level: 2 }], cls('rogue'), scores({ dex: 14 })), [], 'a class not the SRD’s has none');
});

test('a new class gives only its multiclass proficiencies, and the skill some give', () => {
  assert.deepEqual(multiclassProficiencies(cls('fighter')).proficiencies, ['Light Armor', 'Medium Armor', 'Shields', 'Simple Weapons', 'Martial Weapons']);
  assert.deepEqual(multiclassProficiencies(cls('wizard')), { proficiencies: [], skills: [] });
  assert.deepEqual(multiclassProficiencies(cls('rogue')).proficiencies, ['Light Armor', "Thieves' Tools"]);
  assert.ok(multiclassProficiencies(cls('rogue')).skills.includes('Stealth'));
  assert.equal(multiclassProficiencies(cls('bard')).skills.length, 18, 'a bard: any skill');
  assert.ok(!multiclassProficiencies(cls('barbarian')).proficiencies.includes('Medium Armor'));
  // Only what isn't there already, on a line of its own.
  assert.equal(addProficiencies('Light Armor, Simple Weapons', cls('cleric')), 'Light Armor, Simple Weapons\nCleric: Medium Armor, Shields');
  assert.equal(addProficiencies('All armor, Shields, Simple Weapons, Martial Weapons', cls('paladin')), 'All armor, Shields, Simple Weapons, Martial Weapons');
  assert.equal(addProficiencies('', cls('warlock')), 'Warlock: Light Armor, Simple Weapons');
});

// ── Spell slots ──

test('one casting class uses its own table', () => {
  assert.deepEqual(multiclassSlots([entry('fighter', 3), entry('wizard', 5)]).slots, cls('wizard').levels[4]!.slots);
  assert.deepEqual(maxes(multiclassSlots([entry('rogue', 2), entry('paladin', 5)]).slots), [4, 2], 'a paladin 5’s own, not a caster 2’s');
  assert.equal(multiclassSlots([entry('fighter', 3), entry('rogue', 2)]).slots, null, 'none: slots set by hand stay');
  assert.equal(multiclassSlots([entry('rogue', 2), entry('paladin', 1)]).slots, null, 'a 1st-level paladin doesn’t cast yet');
});

test('several casting classes share the table: full, half and third casters, each rounded down', () => {
  assert.equal(casterLevel([entry('wizard', 3), entry('cleric', 2)]), 5);
  assert.deepEqual(maxes(multiclassSlots([entry('wizard', 3), entry('cleric', 2)]).slots), [4, 3, 2]);
  assert.equal(casterLevel([entry('paladin', 3), entry('sorcerer', 2)]), 3, 'half of 3 is 1');
  assert.equal(casterLevel([entry('paladin', 2), entry('ranger', 3)]), 2);
  assert.deepEqual(maxes(multiclassSlots([entry('paladin', 2), entry('ranger', 3)]).slots), [3]);
  assert.equal(casterLevel([entry('fighter', 7, 'Eldritch Knight'), entry('wizard', 1)]), 3, 'a third of 7 is 2');
  assert.equal(casterLevel([entry('fighter', 7, 'Champion'), entry('wizard', 1)]), 1, 'a Champion casts nothing');
  assert.equal(casterLevel([entry('rogue', 2, 'Arcane Trickster'), entry('wizard', 4)]), 4, 'not a caster before 3rd level');
  assert.deepEqual(maxes(multiclassSlots([entry('fighter', 7, 'Eldritch Knight'), entry('rogue', 2)]).slots), [4, 2], 'an Eldritch Knight alone: their own table');
  assert.deepEqual(maxes(multiclassSlots([entry('bard', 10), entry('druid', 10)]).slots), [4, 3, 3, 3, 3, 2, 2, 1, 1]);
});

test('a warlock’s Pact Magic is a pool of its own beside the shared slots', () => {
  const both = multiclassSlots([entry('warlock', 3), entry('sorcerer', 2)]);
  assert.deepEqual(both.pact, { level: 2, max: 2 });
  assert.deepEqual(maxes(both.slots), [3], 'the warlock’s levels don’t count toward the table');
  assert.deepEqual(multiclassSlots([entry('warlock', 5), entry('fighter', 1)]), { slots: null, pact: { level: 3, max: 2 } });
});

test('a warlock’s slots are always Pact Magic, one class or several, back on a short rest; slots when the classes change keep what’s spent', () => {
  // One class: Pact Magic, no spell slots, whatever's passed in as spent.
  assert.deepEqual(maxes(slotsAt(cls('warlock'), 3, [[0, 0], [2, 1]])), []);
  assert.deepEqual(pactAt(cls('warlock'), 3, 1), { level: 2, max: 2, used: 1 });
  assert.deepEqual(pactAt(cls('warlock'), 11), { level: 5, max: 3, used: 0 });
  assert.equal(pactAt(cls('wizard'), 3), undefined);
  const warlock = sheet([entry('warlock', 3)], { slots: slotsAt(cls('warlock'), 3), pact: pactAt(cls('warlock'), 3, 1) });
  assert.deepEqual(shortRest(warlock).pact, { level: 2, max: 2, used: 0 }, 'a short rest gives a lone warlock’s slots back');
  const two = slotsFor(warlock, [entry('warlock', 3), entry('fighter', 1)]);
  assert.deepEqual(two.pact, { level: 2, max: 2, used: 1 });
  assert.deepEqual(maxes(two.slots), []);
  const back = slotsFor({ ...warlock, ...withClasses([entry('warlock', 3), entry('fighter', 1)]), ...two }, [entry('warlock', 5)]);
  assert.deepEqual(back.pact, { level: 3, max: 2, used: 1 }, 'still Pact Magic, at the new level');
  assert.deepEqual(maxes(back.slots), []);
  // Made in the character creator: the same.
  const made = buildCharacter({ ...emptyDraft(null), name: 'Odile', classId: 'warlock', level: 3 }, () => undefined);
  assert.deepEqual([maxes(made.slots), made.pact], [[], { level: 2, max: 2, used: 0 }]);

  const wizard = sheet([entry('wizard', 3)], { slots: slotsAt(cls('wizard'), 3, [[4, 3], [2, 0]]) });
  const cleric = slotsFor(wizard, [entry('wizard', 3), entry('cleric', 1)]);
  assert.deepEqual(cleric.slots.slice(0, 3), [[4, 3], [3, 0], [0, 0]]);
  const fighter = slotsFor({ ...wizard, ...withClasses([entry('wizard', 3), entry('cleric', 1)]), ...cleric }, [entry('fighter', 4), entry('rogue', 1)]);
  assert.deepEqual(maxes(fighter.slots), [], 'no casting class left: no slots');

  const handmade = sheet([{ className: 'Artificer', subclass: '', level: 3 }], { slots: [[3, 1], [0, 0], ...emptySlots().slice(2)] });
  assert.deepEqual(slotsFor(handmade, [{ className: 'Artificer', subclass: '', level: 3 }, entry('fighter', 1)]).slots[0], [3, 1], 'set by hand: kept');
});

test('changing classes fills in hit dice and gives a non-caster who joins a casting class their casting ability', () => {
  const fighter = sheet([{ className: 'Fighter', classId: 'fighter', subclass: '', level: 3 }]);
  const changes = changeClasses(fighter, [classesOf(fighter)[0]!, entry('wizard', 1)]);
  assert.deepEqual(changes.classes?.map((c) => c.hitDie), [10, 6]);
  assert.equal(changes.spellcasting, 'int');
  assert.equal(changes.level, 4);
  assert.deepEqual(maxes(changes.slots!), [2]);
});

// ── Spells, by class ──

test('each class’s spells are cast with its own ability; older spells fall back on the class lists', () => {
  const pc = sheet([entry('wizard', 3), entry('cleric', 2)], { spellcasting: 'int', abilities: scores({ int: 16, wis: 12 }) });
  assert.equal(spellAbility(pc, { className: 'Cleric' }), 'wis');
  assert.equal(spellAbility(pc, { className: 'Wizard' }), 'int');
  assert.equal(spellAbility(pc, {}, { classes: ['Cleric', 'Paladin'] }), 'wis', 'an old spell on the cleric’s list');
  assert.equal(spellAbility(pc, {}, { classes: ['Wizard', 'Cleric'] }), 'int', 'on both lists: the first class’s');
  assert.equal(spellAbility(pc, {}), 'int', 'nothing to go on: the sheet’s own');
  assert.equal(spellClass(sheet([entry('wizard', 3)]), { className: 'Cleric' }), undefined, 'one class: none of this');
  const casters = castersOf(pc);
  assert.deepEqual(casters.map((c) => [c.name, c.ability, c.dc, c.attack]), [['Wizard', 'int', 14, 6], ['Cleric', 'wis', 12, 4]]);
  // The attack rolls with the cleric's Wisdom.
  const sacred = { name: 'Guiding Bolt', level: 1, school: 'Evocation', castingTime: '1 action', range: '120 feet', components: '', duration: '1 round', concentration: false, ritual: false, classes: ['Cleric'], text: 'Make a ranged spell attack against the target. On a hit, the target takes 4d6 radiant damage.', higher: '' };
  const card = spellCard({ ...pc, slots: [[3, 0], ...emptySlots().slice(1)] }, 'Guiding Bolt', sacred, 1, plain, () => 0, { className: 'Cleric' }).card;
  assert.match(card.rolls[0]!.expression, /\+4$/);
});

test('casting with Pact Magic spends it, not a shared slot; the lowest slot is offered first, the pact’s at a tie', () => {
  const pc = sheet([entry('warlock', 3), entry('sorcerer', 2)], { slots: [[3, 0], ...emptySlots().slice(1)], pact: { level: 2, max: 2, used: 0 }, spellcasting: 'cha' });
  assert.deepEqual(slotChoices(pc, 1).map((s) => s.key), ['1', 'pact']);
  assert.deepEqual(slotChoices({ ...pc, slots: [[3, 0], [1, 0], ...emptySlots().slice(2)] }, 2).map((s) => s.key), ['pact', '2']);
  const hex = { name: 'Hex', level: 1, school: 'Enchantment', castingTime: '1 bonus action', range: '90 feet', components: '', duration: '1 hour', concentration: true, ritual: false, classes: ['Warlock'], text: 'You place a curse.', higher: '' };
  const { changes } = spellCard(pc, 'Hex', hex, 2, plain, () => 0, { className: 'Warlock', pact: true });
  assert.deepEqual(changes?.pact, { level: 2, max: 2, used: 1 });
  assert.equal(changes?.slots, undefined);
  // A short rest brings Pact Magic back; a long one everything.
  assert.deepEqual(shortRest({ traits: [], pact: { level: 2, max: 2, used: 2 } }).pact, { level: 2, max: 2, used: 0 });
  assert.deepEqual(longRest({ ...pc, pact: { level: 2, max: 2, used: 1 }, slots: [[3, 2]] }).pact?.used, 0);
  assert.deepEqual(Object.keys(shortRest({ traits: [] })), ['traits'], 'no Pact Magic: nothing new on a short rest');
});

// ── Hit dice ──

test('hit dice pool by size: spent one at a time, half of them back on a long rest, the biggest first', () => {
  const pc = sheet([entry('fighter', 3), entry('wizard', 2), entry('paladin', 1)]);
  assert.deepEqual(hitDice(pc), [{ die: 10, max: 4, used: 0 }, { die: 6, max: 2, used: 0 }], 'the fighter’s and paladin’s d10s are one pool');
  const spent = { ...pc, hitDiceUsed: { 10: 4, 6: 2 } };
  assert.deepEqual(setHitDiceUsed(pc, 6, 9), { 6: 2 }, 'no more than they have');
  assert.deepEqual(recoverHitDice(spent), { 10: 1, 6: 2 }, 'six dice: three back, the d10s first');
  assert.deepEqual(recoverHitDice({ ...spent, hitDiceUsed: { 10: 2, 6: 2 } }), { 6: 1 });
  assert.deepEqual(longRest(spent).hitDiceUsed, { 10: 1, 6: 2 });
  assert.deepEqual(recoverHitDice({ ...sheet([entry('fighter', 1), entry('wizard', 1)]), hitDiceUsed: { 10: 1, 6: 1 } }), { 6: 1 }, 'at least one back');
  // Spending one from Play's sheet: its pool's die, healed.
  const sent = hitDieCard({ ...pc, hp: { max: 30, current: 10, temp: 0 } }, () => 0.999, 6);
  assert.equal(sent.card.rolls[0]!.expression, '1d6');
  assert.deepEqual(sent.changes?.hitDiceUsed, { 6: 1 });
  assert.equal(sent.changes?.hp?.current, 16);
});

test('a character of one class has a pool of hit dice too: spent one at a time, none once they’re gone, half back on a long rest', () => {
  const pc = sheet([entry('fighter', 5)], { hitDie: 10, hp: { max: 40, current: 10, temp: 0 } });
  assert.deepEqual(hitDice(pc), [{ die: 10, max: 5, used: 0 }]);
  const sent = hitDieCard(pc, () => 0.999);
  assert.equal(sent.card.rolls[0]!.expression, '1d10');
  assert.deepEqual(sent.changes?.hitDiceUsed, { 10: 1 });
  const out = hitDieCard({ ...pc, hitDiceUsed: { 10: 5 } }, () => 0.999);
  assert.deepEqual([out.card.rolls.length, out.changes], [0, undefined], 'none left: no roll, no healing');
  assert.deepEqual(longRest({ ...pc, hitDiceUsed: { 10: 5 } }).hitDiceUsed, { 10: 3 }, 'half of five, rounded down, back');
});

// ── Features ──

const feature = (name: string, source: string, extra: Partial<Feature> = {}): Feature => ({ id: `${source}:${name}`, name, source, text: '', ...extra });

test('Extra Attack doesn’t stack, a second Unarmored Defense isn’t gained, and a better one takes the place of the lesser', () => {
  const traits = [feature('Extra Attack', 'Paladin'), feature('Unarmored Defense', 'Barbarian')];
  const others = [entry('paladin', 5), entry('barbarian', 1)];
  const gain = (...names: string[]) => names.map((name) => ({ trait: { name, text: '' }, source: 'Fighter' }));
  const second = settleFeatures(traits, gain('Extra Attack', 'Action Surge'), others);
  assert.deepEqual(second.gained.map((g) => g.trait.name), ['Action Surge']);
  assert.deepEqual(second.had.map((g) => [g.trait.name, g.from]), [['Extra Attack', 'Paladin']]);
  const better = settleFeatures(traits, gain('Extra Attack (2)'), others);
  assert.deepEqual(better.gained.map((g) => g.trait.name), ['Extra Attack (2)']);
  assert.deepEqual(better.replaced, ['Paladin:Extra Attack']);
  const monk = settleFeatures(traits, [{ trait: { name: 'Unarmored Defense', text: '' }, source: 'Monk' }, { trait: { name: 'Martial Arts', text: '' }, source: 'Monk' }], others);
  assert.deepEqual(monk.gained.map((g) => g.trait.name), ['Martial Arts'], 'the barbarian’s came first');
  assert.equal(settleFeatures(traits, gain('Extra Attack'), []).gained.length, 1, 'one class: nothing set apart');
  const divinity = settleFeatures([feature('Channel Divinity', 'Paladin', { uses: { max: 1, used: 0, reset: 'short' } })], [{ trait: { name: 'Channel Divinity (1/rest)', text: '' }, source: 'Cleric' }], [entry('paladin', 3)]);
  assert.equal(divinity.had.length, 1, 'a second Channel Divinity: no second use');
});

test('counted features grow with the level in their own class', () => {
  const classes = [entry('fighter', 2), entry('barbarian', 3)];
  assert.deepEqual(featureOwner(classes, { name: 'Rage', source: 'Barbarian' }).level, 3);
  assert.deepEqual(featureOwner(classes, { name: 'Second Wind', source: 'Other' }).cls?.id, 'fighter', 'not said where it’s from: a class that has it');
  assert.deepEqual(featureOwner(classes, { name: 'Breath Weapon', source: 'Dragonborn' }).level, 5, 'a species’: the total');
  const traits = refreshFeatures([feature('Rage', 'Barbarian', { uses: { max: 2, used: 1, reset: 'long' } }), feature('Second Wind', 'Fighter', { uses: { max: 1, used: 0, reset: 'short' }, roll: '1d10+1' })], classes, scores());
  assert.equal(traits[0]!.uses?.max, 3, 'a barbarian 3 rages three times');
  assert.equal(traits[0]!.uses?.used, 1);
  assert.equal(traits[1]!.roll, '1d10+2', 'Second Wind adds the fighter level, not the total');
  // One class: the character's level, as ever.
  assert.equal(refreshFeatures([feature('Second Wind', 'Fighter')], [entry('fighter', 7)], scores())[0]!.roll, '1d10+7');
});

// ── Where characters go ──

beforeEach(() => useVault.setState({ vault: emptyVault() }));

test('Copy Campaign carries a multiclass character’s classes, Pact Magic and hit dice', () => {
  const { world } = createWorld({ name: 'Lantern', section: 'tabletop' });
  const pc = createPc(world.id, { name: 'Ines', ...withClasses([entry('warlock', 3), entry('fighter', 2)]), pact: { level: 2, max: 2, used: 1 }, hitDiceUsed: { 10: 1 }, spells: [{ name: 'Hex', level: 1, prepared: true, className: 'Warlock' }] });
  const vault = useVault.getState().vault;
  const plan = everything(campaignContents(vault, world.id), 'Lantern II');
  assert.equal(campaignContents(vault, world.id).party[0]!.detail, 'Warlock 3 / Fighter 2');
  const { vault: next, world: copy } = copyCampaign(vault, world.id, plan);
  const copied = live(next.pcs).find((p) => p.worldId === copy.id)!;
  assert.notEqual(copied.id, pc.id);
  assert.deepEqual(copied.classes, pc.classes);
  assert.deepEqual(copied.pact, pc.pact);
  assert.deepEqual(copied.hitDiceUsed, pc.hitDiceUsed);
  assert.equal(copied.spells[0]!.className, 'Warlock');
  const rested = copyCampaign(vault, world.id, { ...plan, restParty: true }).vault;
  const after = live(rested.pcs).filter((p) => p.worldId !== world.id).at(-1)!;
  assert.deepEqual(after.pact?.used, 0, 'after a long rest');
  assert.deepEqual(after.hitDiceUsed, {});
});
