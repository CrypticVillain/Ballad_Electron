import { hitDice, setHitDiceUsed } from '@/lib/multiclass';
import type { Ability, Feature, Item, ItemInfo, Monster, PlayerCharacter, SpellInfo } from '@/lib/model';
import { ABILITY_NAME, modifier, saveBonus, signed, skillBonus, spellAttack, spellSaveDc, initiative as initiativeBonus } from '@/lib/tabletop';
import { castDice, cardRoll, d20Expression, damageRolls, itemHealing, parseAction, parseSpell, splitDamage, tidy, type CardRoll, type RollCard, type RollMode, attackCount } from './rolls';
import { rulesetOf, type D20Test, type Ruleset } from '@/lib/rulesets';
import { adjustRoll, combineEdges, type Afflicted } from '@/lib/rulesets/conditions';
import { attackMastery, withoutModifier, type AttackMastery } from '@/lib/rulesets/mastery';
import { mageArmorAc, pactRestored, shadowArmorAc, spellBoost } from '@/lib/rulesets/warlock';
import { classesOf } from '@/lib/multiclass';
import { greatWeaponFighting } from './tableRules';

/**
 * Play → what each thing on a sheet sends to the chat (pure: the random
 * number source is passed in by tests): a card, and what it changes on the
 * sheet (a slot spent, a use ticked, a death save marked, hit points back).
 * Every roll can be with advantage or disadvantage and an extra (Bless's
 * 1d4 on d20s, Hunter's Mark's 1d6 on damage); a natural 20 on an attack
 * doubles its damage dice. What the roller's conditions and exhaustion do
 * (lib/rulesets/conditions.ts: Poisoned's disadvantage, 2024 exhaustion's
 * −2 a level, a Stunned creature's failed save) comes in with `affected`,
 * and the card says why. A 2024 attack with a mastered weapon carries its
 * mastery (lib/rulesets/mastery.ts): its words, Topple's save, Graze's damage.
 */

/** Whose conditions count on a roll, under which rules. */
export type Affected = { rules: Ruleset; who: Afflicted };
export type SheetOptions = { mode: RollMode; d20Extra: string; damageExtra: string; affected?: Affected };
export type Sent = { card: RollCard; changes?: Partial<PlayerCharacter> };
type Rng = () => number;

const ord = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
const modeNote = (o: SheetOptions) => (o.mode === 'advantage' ? ' (Advantage)' : o.mode === 'disadvantage' ? ' (Disadvantage)' : '');
/** A d20 test: in the mode picked, with what the roller's conditions add (their edge cancels or joins the pick; exhaustion's penalty comes off). */
function d20(label: string, bonus: number, o: SheetOptions, rng: Rng, test?: D20Test, ability?: Ability): CardRoll {
  const adj = test && o.affected ? adjustRoll(o.affected.rules, o.affected.who, test, ability) : null;
  const mode: RollMode = adj?.edges.length ? combineEdges([o.mode === 'normal' ? null : o.mode, ...adj.edges]) : o.mode;
  // Exhaustion's penalty off, an effect's bonus on (Sundering Blow's +5).
  const net = (adj?.bonus ?? 0) - (adj?.penalty ?? 0);
  const extra = net ? `${tidy(o.d20Extra)}${net > 0 ? '+' : ''}${net}` : o.d20Extra;
  return cardRoll(`${label}${modeNote({ ...o, mode })}`, d20Expression(bonus, mode, extra), {}, rng)!;
}

/** What the roller's conditions did to a test, as the card's facts ("Poisoned: Disadvantage · Exhaustion 2: −4"). */
function conditionFacts(o: SheetOptions, test: D20Test, ability?: Ability): { label: string; value: string }[] {
  const notes = o.affected ? adjustRoll(o.affected.rules, o.affected.who, test, ability).notes : [];
  return notes.length ? [{ label: 'Conditions', value: notes.join(' · ') }] : [];
}

/**
 * What the table says about a character's own conditions (Table Settings →
 * Conditions And Exhaustion Change Rolls, their campaign's): set by
 * play/table/rules, so this module stays pure. None: they apply.
 */
let tableSays: (pc: PlayerCharacter) => Pick<Afflicted, 'conditionsSaid'> = () => ({});
export const setTableSays = (f: typeof tableSays) => void (tableSays = f);

/** A character's own conditions on a roll, if the options don't say whose (under the rules they were given, else their own). */
export const forPc = (pc: PlayerCharacter, o: SheetOptions, rules?: Ruleset): SheetOptions => own(pc, o, rules);
const own = (pc: PlayerCharacter, o: SheetOptions, rules?: Ruleset): SheetOptions => (o.affected ? o : { ...o, affected: { rules: rules ?? rulesetOf(pc), who: { ...pc, ...tableSays(pc) } } });
const ABILITY_OF: Record<string, Ability> = { Strength: 'str', Dexterity: 'dex', Constitution: 'con', Intelligence: 'int', Wisdom: 'wis', Charisma: 'cha' };

export const checkCard = (who: string, ability: Ability, score: number, o: SheetOptions, rng: Rng = Math.random): Sent => ({
  card: { kind: 'check', title: `${ABILITY_NAME[ability]} Check`, subtitle: who, rolls: [d20('Check', modifier(score), o, rng, 'check')], ...withFacts(conditionFacts(o, 'check')) },
});

/** A save; one their conditions fail outright (Paralyzed, Stunned: Strength and Dexterity) is still rolled, and the card says it fails. */
export function saveCard(pc: PlayerCharacter, ability: Ability, opts: SheetOptions, rng: Rng = Math.random): Sent {
  const o = own(pc, opts);
  const failed = adjustRoll(o.affected!.rules, o.affected!.who, 'save', ability).autoFail;
  return { card: { kind: 'save', title: `${ABILITY_NAME[ability]} Save`, subtitle: `${pc.name}${failed ? ' · Fails Automatically' : ''}`, rolls: [d20('Save', saveBonus(pc, ability), o, rng, 'save', ability)], ...withFacts(conditionFacts(o, 'save', ability)) } };
}

export function skillCard(pc: PlayerCharacter, skill: string, opts: SheetOptions, rng: Rng = Math.random): Sent {
  const o = own(pc, opts);
  return { card: { kind: 'skill', title: skill, subtitle: pc.name, rolls: [d20('Check', skillBonus(pc, skill), o, rng, 'check')], ...withFacts(conditionFacts(o, 'check')) } };
}

export const initiativeCard = (who: string, bonus: number, o: SheetOptions, rng: Rng = Math.random): Sent => ({
  card: { kind: 'initiative', title: 'Initiative', subtitle: who, rolls: [d20('Initiative', bonus, o, rng, 'initiative')], ...withFacts(conditionFacts(o, 'initiative')) },
});

const withFacts = (facts: { label: string; value: string }[]) => (facts.length ? { facts } : {});

export const pcInitiative = (pc: PlayerCharacter) => initiativeBonus(pc);

/**
 * An attack: to hit (unless it has no bonus: damage only, like Sneak Attack)
 * and its damage, doubled on a natural 20. `mastery`: a mastered weapon's
 * (2024): its words and facts, Topple's save against its targets, Graze's
 * damage for a miss.
 */
export function attackCard(who: string, attack: { name: string; bonus: number; damage: string }, o: SheetOptions, rng: Rng = Math.random, text?: string, mastery?: AttackMastery | null): Sent {
  const rolls: CardRoll[] = [];
  let crit = false;
  if (attack.bonus !== 0) {
    const hit = d20('To Hit', attack.bonus, o, rng, 'attack');
    crit = hit.natural === 20;
    rolls.push(hit);
  }
  const { dice, type } = splitDamage(attack.damage);
  if (dice) rolls.push(...damageRolls([{ dice, type }], crit, o.damageExtra, rng));
  if (mastery?.graze) rolls.push(grazeRoll(mastery.graze, type));
  const facts = [...conditionFacts(o, 'attack'), ...(mastery ? masteryFacts(mastery) : [])];
  const words = [mastery && `${mastery.property} (Weapon Mastery). ${mastery.text}`, text].filter(Boolean).join('\n\n');
  return {
    card: {
      kind: 'attack',
      title: attack.name || 'Attack',
      subtitle: who,
      rolls,
      ...withFacts(facts),
      ...(words ? { text: words } : {}),
      ...(mastery ? { mastery: { property: mastery.property, ...(mastery.dc ? { dc: mastery.dc } : {}) } } : {}),
      ...(mastery?.property === 'Topple' && mastery.dc ? { save: { ability: 'con' as const, dc: mastery.dc } } : {}),
    },
  };
}

/** Graze: a miss still deals the ability modifier in the weapon's damage type (no dice: nothing to double). */
const grazeRoll = (amount: number, type: string): CardRoll => ({ label: 'Graze Damage (On A Miss)', expression: String(amount), total: amount, detail: String(amount), type });

/** A mastery's facts on its card: the property, and its numbers. */
function masteryFacts(m: AttackMastery): { label: string; value: string }[] {
  const value =
    m.property === 'Topple' ? `Topple · DC ${m.dc} Constitution or Prone`
    : m.property === 'Graze' ? `Graze · ${m.graze ?? 0} on a miss`
    : m.property === 'Push' ? 'Push · 10 ft away'
    : m.property === 'Slow' ? 'Slow · Speed −10 ft'
    : m.property === 'Sap' ? 'Sap · Disadvantage on its next attack'
    : m.property === 'Vex' ? 'Vex · Advantage on your next attack'
    : m.property === 'Cleave' ? 'Cleave · one more attack, once a turn'
    : 'Nick · the Light extra attack in your Attack action';
  return [{ label: 'Mastery', value }];
}

/**
 * Cleave's (or Nick's) extra attack with a mastered weapon: to hit, and its
 * damage without the ability modifier (unless it's negative).
 */
export function extraAttackCard(who: string, attack: { name: string; bonus: number; damage: string }, mastery: AttackMastery, o: SheetOptions, rng: Rng = Math.random): Sent {
  const sent = attackCard(who, { ...attack, damage: withoutModifier(attack.damage, mastery.mod) }, o, rng);
  return { card: { ...sent.card, subtitle: `${who} · ${mastery.property}`, text: `${mastery.property} (Weapon Mastery). ${mastery.text}` } };
}

/** A character's attack with a sheet's weapon: its mastery, if they've mastered it under their rules (2024). */
export const pcAttackMastery = (rules: Ruleset, pc: PlayerCharacter, attack: { name: string }) => attackMastery(rules, pc, attack);

/**
 * A spell cast (at `slot`; a cantrip at 0): its attack roll or save DC, its
 * damage or healing as cast, the slot spent, and its text. A spell that makes
 * several attacks (Eldritch Blast's beams, Scorching Ray's rays) rolls each
 * one, to hit and damage, so each can go at its own target. Their invocations
 * count (Agonizing Blast's Charisma on each beam, Eldritch Spear's range). A
 * spell the compendium doesn't know is sent by name. `how`: the class it was
 * learned from (a multiclass character casts it with that class's ability),
 * whether the slot is a multiclass warlock's Pact Magic, and `free`: cast
 * without a slot by a feature (Mystic Arcanum), named in the subtitle; `rules`,
 * the ruleset the character plays by (lib/rulesets: useCharacterRuleset; else
 * their own).
 */
export function spellCard(sheet: PlayerCharacter, name: string, info: SpellInfo | undefined, slot: number, o: SheetOptions, rng: Rng = Math.random, how: { className?: string; pact?: boolean; rules?: Ruleset; free?: string } = {}): Sent {
  const rules = how.rules ?? rulesetOf(sheet);
  const pc = { ...sheet, spellcasting: rules.multiclass.spellAbility(sheet, how, info) };
  const level = info?.level ?? 0;
  const facts: { label: string; value: string }[] = [];
  const rolls: CardRoll[] = [];
  const changes: Partial<PlayerCharacter> = {};
  if (how.free) {
    // Cast by a feature: no slot.
  } else if (how.pact && pc.pact && level > 0) {
    if (pc.pact.used < pc.pact.max) changes.pact = { ...pc.pact, used: pc.pact.used + 1 };
  } else if (slot > 0 && level > 0) {
    const [max, used] = pc.slots[slot - 1] ?? [0, 0];
    if (used < max) changes.slots = pc.slots.map((s, i) => (i === slot - 1 ? [s[0], s[1] + 1] : s));
  }
  if (!info) return { card: { kind: 'spell', title: name, subtitle: `${pc.name} casts it${how.free ? ` · ${how.free}` : ''}`, rolls }, changes };
  const fx = parseSpell(info);
  const boost = spellBoost(pc, info, rules);
  const mod = pc.spellcasting ? modifier(pc.abilities[pc.spellcasting]) : 0;
  const cast = level === 0 ? 0 : Math.max(slot, level);
  const damageOf = () => fx.damage.map((d, i) => ({ dice: `${castDice(d.dice, info, fx, cast, pc.level)}${i === 0 && boost.damage ? signed(boost.damage) : ''}`, type: d.type }));
  const attacks = fx.attack ? attackCount(fx, cast, pc.level) : 1;
  if (fx.attack && attacks > 1) {
    const bonus = spellAttack(pc) ?? 0;
    const noun = fx.attacks?.noun ?? 'Attack';
    for (let n = 1; n <= attacks; n++) {
      const hit = d20(`${noun} ${n}: ${fx.attack === 'melee' ? 'Melee' : 'Ranged'} Spell Attack`, bonus, o, rng, 'attack');
      rolls.push(hit, ...damageRolls(damageOf(), hit.natural === 20, o.damageExtra, rng).map((r) => ({ ...r, label: `${noun} ${n}: ${r.label}` })));
    }
  } else {
    let crit = false;
    if (fx.attack) {
      const bonus = spellAttack(pc) ?? 0;
      const hit = d20(`${fx.attack === 'melee' ? 'Melee' : 'Ranged'} Spell Attack`, bonus, o, rng, 'attack');
      crit = hit.natural === 20;
      rolls.push(hit);
    }
    rolls.push(...damageRolls(damageOf(), crit, o.damageExtra, rng));
  }
  if (fx.save) facts.push({ label: 'Save', value: `DC ${spellSaveDc(pc) ?? '?'} ${ABILITY_NAME[fx.save]}` });
  if (fx.healing) {
    const dice = castDice(fx.healing.dice, info, fx, cast, pc.level);
    const r = cardRoll('Healing', `${dice}${fx.healing.addModifier && mod ? signed(mod) : ''}`, { heal: true }, rng);
    if (r) rolls.push(r);
  }
  if (fx.attack) facts.push(...conditionFacts(o, 'attack'));
  facts.push({ label: 'Casting', value: info.castingTime }, { label: 'Range', value: boost.range });
  if (info.duration) facts.push({ label: 'Duration', value: `${info.concentration ? 'Concentration, ' : ''}${info.duration}` });
  const subtitle = `${level === 0 ? `${pc.name} · Cantrip` : `${pc.name} · ${ord(level)}-level ${info.school}${cast > level ? ` · cast at ${ord(cast)} level` : ''}`}${how.free ? ` · ${how.free}` : ''}`;
  const dc = spellSaveDc(pc);
  // Mage Armor cast with a slot (Armor of Shadows' is featureSpellCard's): the Armor Class it would give the caster
  // (13 + Dex, unarmored), offered on the card (CardActions: Use As Your Armor Class), not set: it may be on someone else.
  const armored = !how.free && (slot > 0 || how.pact) && info.name.toLowerCase() === 'mage armor' ? mageArmorAc(pc) : null;
  if (armored) facts.push({ label: 'Armor Class', value: `${pc.ac} → ${armored} on yourself (13 + Dex, unarmored)` });
  return {
    card: {
      kind: 'spell',
      title: info.name,
      subtitle,
      rolls,
      facts,
      text: [info.text, info.higher && `At Higher Levels. ${info.higher}`].filter(Boolean).join('\n\n'),
      ...(fx.save && dc ? { save: { ability: fx.save, dc } } : {}),
      ...(info.concentration ? { concentration: info.name } : {}),
      ...(armored ? { armor: { pcId: pc.id, ac: armored } } : {}),
    },
    changes,
  };
}

/**
 * A feature that casts a spell without a slot (Mystic Arcanum, an invocation,
 * Favored Enemy's Hunter's Mark), used: the spell cast at its own level by the
 * class the feature is from, and a use spent if it has them (none left: not cast).
 */
export function featureSpellCard(pc: PlayerCharacter, feature: Feature, info: SpellInfo | undefined, o: SheetOptions, rng: Rng = Math.random, rules: Ruleset = rulesetOf(pc)): Sent {
  if (feature.uses && feature.uses.used >= feature.uses.max) return textCard(feature.name, pc.name, `No uses of ${feature.name} left: it comes back after a ${feature.uses.reset === 'short' ? 'short or long' : 'long'} rest${feature.uses.reset === 'long' && feature.uses.recover ? ' (one after a short rest)' : ''}.`);
  const owner = rules.featureOwner(classesOf(pc), feature).cls?.name;
  const sent = spellCard(pc, feature.spell ?? '', info, 0, o, rng, { rules, free: feature.name, ...(owner ? { className: owner } : {}) });
  const traits = feature.uses ? (pc.traits ?? []).map((t) => (t.id === feature.id ? { ...t, uses: { ...feature.uses!, used: feature.uses!.used + 1 } } : t)) : undefined;
  // Armor of Shadows: Mage Armor on themselves, their Armor Class up to 13 + Dex: offered on the card (Use As Your Armor Class), not set.
  const ac = shadowArmorAc(pc, feature);
  const card = ac ? { ...sent.card, facts: [...(sent.card.facts ?? []), { label: 'Armor Class', value: `${pc.ac} → ${ac}` }], armor: { pcId: pc.id, ac } } : sent.card;
  return { card, changes: { ...sent.changes, ...(traits ? { traits } : {}) } };
}

/** A feature: its text; used (`use`), a use ticked and its roll (Second Wind's 1d10 + level), and what it gives back (Magical Cunning's Pact Magic slots). */
export function featureCard(pc: PlayerCharacter, feature: Feature, use: boolean, o: SheetOptions, rng: Rng = Math.random): Sent {
  const rolls: CardRoll[] = [];
  let changes: Partial<PlayerCharacter> | undefined;
  if (use && feature.roll) {
    const r = cardRoll(feature.name, tidy(feature.roll), {}, rng);
    if (r) rolls.push(r);
  }
  if (use && feature.uses && feature.uses.used < feature.uses.max) {
    changes = { traits: (pc.traits ?? []).map((t) => (t.id === feature.id ? { ...t, uses: { ...feature.uses!, used: feature.uses!.used + 1 } } : t)) };
    // Magical Cunning, Eldritch Master: Pact Magic slots back.
    const pact = pactRestored(pc, feature);
    if (pact) changes.pact = pact;
  }
  const left = feature.uses ? feature.uses.max - feature.uses.used - (changes ? 1 : 0) : null;
  const facts = [...(feature.action && feature.action !== 'passive' ? [{ label: 'Use', value: { action: 'Action', bonus: 'Bonus Action', reaction: 'Reaction' }[feature.action] }] : []), ...(left !== null ? [{ label: 'Uses Left', value: `${left} of ${feature.uses!.max}` }] : [])];
  void o;
  return { card: { kind: 'feature', title: feature.name || 'Feature', subtitle: `${pc.name}${feature.source ? ` · ${feature.source}` : ''}`, rolls, facts, text: feature.text }, ...(changes ? { changes } : {}) };
}

/** An item: what it is and its text; used (`use`), a potion's healing rolled and one fewer carried. */
export function itemCard(pc: PlayerCharacter, item: Item, info: ItemInfo | undefined, use: boolean, rng: Rng = Math.random): Sent {
  const rolls: CardRoll[] = [];
  let changes: Partial<PlayerCharacter> | undefined;
  const healing = info ? itemHealing(info.text) : null;
  if (use && healing) {
    const r = cardRoll('Healing', healing, { heal: true }, rng);
    if (r) rolls.push(r);
    changes = { inventory: pc.inventory.map((i) => (i === item ? { ...i, qty: Math.max(0, i.qty - 1) } : i)).filter((i) => i.qty > 0) };
    // Drunk by whoever carries it: the hit points back (up from 0, the death saves start over).
    if (r && r.total > 0) changes = { ...changes, hp: { ...pc.hp, current: Math.min(pc.hp.max, pc.hp.current + r.total) }, ...(pc.hp.current <= 0 ? { deathSaves: { successes: 0, failures: 0 } } : {}) };
  }
  const facts = [
    ...(info?.type ? [{ label: 'Type', value: info.type }] : []),
    ...(info?.stats ? [{ label: 'Stats', value: info.stats }] : []),
    ...(item.qty > 1 ? [{ label: 'Carried', value: String(item.qty) }] : []),
    ...(item.equipped ? [{ label: 'Equipped', value: 'Yes' }] : []),
  ];
  return { card: { kind: 'item', title: item.name, subtitle: `${pc.name}${use && healing ? ' drinks it' : ''}`, rolls, facts, text: [info?.text, item.notes].filter(Boolean).join('\n\n') }, ...(changes ? { changes } : {}) };
}

/** A death save: 10 or more succeeds, a natural 20 brings them back with 1 HP, a natural 1 is two failures. */
export function deathSaveCard(pc: PlayerCharacter, rng: Rng = Math.random): Sent {
  const r = cardRoll('Death Save', '1d20', {}, rng)!;
  const s = pc.deathSaves;
  let changes: Partial<PlayerCharacter>;
  let outcome: string;
  if (r.natural === 20) {
    changes = { hp: { ...pc.hp, current: 1 }, deathSaves: { successes: 0, failures: 0 } };
    outcome = 'Back up with 1 hit point!';
  } else if (r.total >= 10) {
    changes = { deathSaves: { ...s, successes: Math.min(3, s.successes + 1) } };
    outcome = changes.deathSaves!.successes >= 3 ? 'A success: stable.' : 'A success.';
  } else {
    changes = { deathSaves: { ...s, failures: Math.min(3, s.failures + (r.natural === 1 ? 2 : 1)) } };
    outcome = changes.deathSaves!.failures >= 3 ? 'A failure: dead.' : r.natural === 1 ? 'Two failures.' : 'A failure.';
  }
  return { card: { kind: 'death', title: 'Death Save', subtitle: `${pc.name} · ${outcome}`, rolls: [r] }, changes };
}

/** A hit die spent on a short rest: its roll plus CON, healed. It comes out of its size's pool (`die`; else the biggest left), and only while one is left. */
export function hitDieCard(pc: PlayerCharacter, rng: Rng = Math.random, die?: number): Sent {
  const con = modifier(pc.abilities.con);
  const pools = hitDice(pc);
  const pool = pools.find((p) => (die === undefined ? p.used < p.max : p.die === die));
  if (!pool || pool.used >= pool.max) return textCard('Hit Die', pc.name, `No ${die ? `d${die} ` : ''}hit dice left. A long rest gives them back (half of them under the 2014 rules).`);
  const r = cardRoll('Hit Die', `1d${pool.die}${con ? signed(con) : ''}`, { heal: true }, rng)!;
  const gained = Math.max(0, r.total);
  return { card: { kind: 'hitdie', title: 'Hit Die', subtitle: `${pc.name} · ${gained} hit points back`, rolls: [r] }, changes: { hp: { ...pc.hp, current: Math.min(pc.hp.max, pc.hp.current + gained) }, hitDiceUsed: setHitDiceUsed(pc, pool.die, pool.used + 1) } };
}

/** Words only (a combat action's rules, a note): sent as a card with no rolls. */
export const textCard = (title: string, subtitle: string, text: string, kind: RollCard['kind'] = 'trait'): Sent => ({ card: { kind, title, subtitle, rolls: [], text } });

// ── Creatures (the GM's) ──

export const monsterSaveCard = (m: Monster, ability: Ability, o: SheetOptions, rng: Rng = Math.random): Sent => ({
  card: { kind: 'save', title: `${ABILITY_NAME[ability]} Save`, subtitle: m.name, rolls: [d20('Save', modifier(m.abilities[ability]), o, rng, 'save', ability)], ...withFacts(conditionFacts(o, 'save', ability)) },
});

/** A creature's action: its attack roll and damage (doubled on a natural 20), its save DC, its text. */
export function monsterActionCard(m: Monster, action: { name: string; text: string }, o: SheetOptions, rng: Rng = Math.random): Sent {
  const fx = parseAction(action.text);
  const rolls: CardRoll[] = [];
  let crit = false;
  if (fx.toHit !== undefined) {
    const hit = d20('To Hit', fx.toHit, o, rng, 'attack');
    crit = hit.natural === 20;
    rolls.push(hit);
  }
  rolls.push(...damageRolls(fx.damage, crit, o.damageExtra, rng));
  const facts = [...(fx.save ? [{ label: 'Save', value: `DC ${fx.save.dc} ${fx.save.ability}` }] : []), ...(fx.toHit !== undefined ? conditionFacts(o, 'attack') : [])];
  const ability = fx.save ? ABILITY_OF[fx.save.ability] : undefined;
  return { card: { kind: 'action', title: action.name, subtitle: m.name, rolls, facts, text: action.text, ...(fx.save && ability ? { save: { ability, dc: fx.save.dc } } : {}) } };
}

export const abilityOf = (name: string) => ABILITY_OF[name];

// ── Tabletop's sheet, in Play Mode ──

/** A d20 with a bonus that has no card of its own (a spell attack, a to-hit alone), titled as the sheet labels it. */
export const bonusCard = (title: string, who: string, bonus: number, o: SheetOptions, rng: Rng = Math.random): Sent => ({
  card: { kind: 'roll', title, subtitle: who, rolls: [d20('Roll', bonus, o, rng)] },
});

/** An attack's roll to hit alone (damage rolled after, if it hits). */
export const hitCard = (who: string, attack: { name: string; bonus: number }, o: SheetOptions, rng: Rng = Math.random): Sent => ({
  card: { kind: 'attack', title: attack.name || 'Attack', subtitle: `${who} · To Hit`, rolls: [d20('To Hit', attack.bonus, o, rng, 'attack')], attack: { part: 'hit' }, ...withFacts(conditionFacts(o, 'attack')) },
});

/** An attack's damage alone (it hit): its dice and type, the extra (Hunter's Mark), doubled on a `crit`. */
export function damageCard(who: string, attack: { name: string; damage: string }, o: SheetOptions, rng: Rng = Math.random, crit = false): Sent {
  const { dice, type } = splitDamage(attack.damage);
  return { card: { kind: 'attack', title: attack.name || 'Attack', subtitle: `${who} · Damage`, rolls: dice ? damageRolls([{ dice, type }], crit, o.damageExtra, rng) : [], attack: { part: 'damage', damage: attack.damage, extra: o.damageExtra } } };
}

/**
 * Dmg after Hit: the damage joins the hit's card (one attack, to hit and
 * damage), its dice doubled if the hit was a natural 20 (rolled again,
 * critically). Null if `hit` isn't that attack's to-hit, still waiting for
 * its damage.
 */
export function pairDamage(hit: RollCard | undefined, damage: RollCard, rng: Rng = Math.random): RollCard | null {
  if (hit?.attack?.part !== 'hit' || damage.attack?.part !== 'damage' || hit.title !== damage.title) return null;
  const crit = hit.rolls[0]?.natural === 20;
  const { dice, type } = splitDamage(damage.attack.damage ?? '');
  const rolls = crit && dice ? damageRolls([{ dice, type }], true, damage.attack.extra ?? '', rng) : damage.rolls;
  // Its rules' options (Great Weapon Fighting, Savage Attacker) come with it. A crit's dice are rolled again:
  // Great Weapon Fighting, if it was done on the damage as rolled (automation on), is done on them too.
  const fighting = damage.fighting && (crit ? { ...damage.fighting, gwfDone: false, before: [] } : damage.fighting);
  const paired: RollCard = { ...hit, subtitle: (hit.subtitle ?? '').replace(/ · To Hit$/, ''), rolls: [...hit.rolls, ...rolls], attack: { part: 'both' }, ...(fighting ? { fighting } : {}), ...(damage.facts?.length ? { facts: [...(hit.facts ?? []), ...damage.facts.filter((f) => !hit.facts?.some((h) => h.label === f.label))] } : {}) };
  return crit && damage.fighting?.gwfDone ? greatWeaponFighting(paired, rng) : paired;
}

/** A weapon (an attack), linked in the chat: its numbers and what the compendium says of it, nothing rolled. */
export function weaponCard(who: string, attack: { name: string; bonus: number; damage: string }, info?: { type: string; stats: string; text: string }): Sent {
  const facts = [{ label: 'To Hit', value: signed(attack.bonus) }, ...(attack.damage ? [{ label: 'Damage', value: attack.damage }] : []), ...(info?.stats ? [{ label: 'Stats', value: info.stats }] : [])];
  return { card: { kind: 'attack', title: attack.name || 'Attack', subtitle: [who, info?.type].filter(Boolean).join(' · '), rolls: [], facts, ...(info?.text ? { text: info.text } : {}) } };
}

/** A spell, linked in the chat: what it is and does, nothing cast (no slot spent). */
export const spellInfoCard = (pc: PlayerCharacter, name: string, info: SpellInfo | undefined, className?: string, rules?: Ruleset): Sent => (info ? { card: { ...spellCard(pc, name, info, 0, { mode: 'normal', d20Extra: '', damageExtra: '' }, undefined, { className, rules }).card, rolls: [], concentration: undefined } } : textCard(name, pc.name, ''));

// ── The Library, linked in the chat (Play Mode) ──

const levelLine = (s: Pick<SpellInfo, 'level' | 'school' | 'ritual'>) => `${s.level === 0 ? `${s.school} cantrip` : `${ord(s.level)}-level ${s.school}`}${s.ritual ? ' (ritual)' : ''}`;

/** A spell from the Library: what it is, its casting, range and duration, its words. */
export const librarySpellCard = (s: SpellInfo): Sent => ({
  card: {
    kind: 'spell',
    title: s.name,
    subtitle: levelLine(s),
    rolls: [],
    facts: [{ label: 'Casting', value: s.castingTime }, { label: 'Range', value: s.range }, { label: 'Components', value: s.components }, { label: 'Duration', value: `${s.concentration ? 'Concentration, ' : ''}${s.duration}` }].filter((f) => f.value),
    text: [s.text, s.higher && `At Higher Levels. ${s.higher}`].filter(Boolean).join('\n\n'),
  },
});

/** An item from the Library: its type and rarity, stats, cost and weight, its words. */
export const libraryItemCard = (i: ItemInfo): Sent => ({
  card: {
    kind: 'item',
    title: i.name,
    subtitle: [i.type, i.rarity, i.attunement ? 'requires attunement' : ''].filter(Boolean).join(' · '),
    rolls: [],
    facts: [...(i.stats ? [{ label: 'Stats', value: i.stats }] : []), ...(i.cost ? [{ label: 'Cost', value: i.cost }] : []), ...(i.weight ? [{ label: 'Weight', value: `${i.weight} lb` }] : [])],
    text: i.text,
  },
});

/** A creature from the Library: its size and type, AC, HP, speed and CR, and what it can do. */
export function libraryMonsterCard(m: { name: string; size: string; type: string; ac: number; hp: number; hpDice: string; speed: string; cr: string; traits: { name: string; text: string }[]; actions: { name: string; text: string }[] }): Sent {
  const blocks = [...m.traits, ...m.actions].map((b) => `***${b.name}.*** ${b.text}`);
  return {
    card: {
      kind: 'trait',
      title: m.name,
      subtitle: `${m.size} ${m.type}`,
      rolls: [],
      facts: [{ label: 'AC', value: String(m.ac) }, { label: 'HP', value: `${m.hp}${m.hpDice ? ` (${m.hpDice})` : ''}` }, { label: 'Speed', value: m.speed }, { label: 'CR', value: m.cr }],
      text: blocks.join('\n\n'),
    },
  };
}
