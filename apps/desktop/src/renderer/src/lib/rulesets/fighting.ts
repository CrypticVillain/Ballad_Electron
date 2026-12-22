import { classesOf, type ClassFields } from '@/lib/multiclass';
import type { Ability, Feature, Item, ItemInfo, PlayerCharacter } from '@/lib/model';
import { ABILITY_NAME, modifier, signed } from '@/lib/tabletop';
import { isRangedWeapon, isShield } from './sheet';
import type { Ruleset } from './types';

/**
 * fighting.ts — the rules a fighter, barbarian or warlock brings to the table
 * when they attack, for either ruleset (pure; tests in fighting.test.ts).
 * Play's sheet (play/sheet/tableRules.ts) puts them on attack cards; with
 * Table Settings → Apply Rules Automatically off, each one is only said on
 * the card, for the player to add by hand.
 *
 *   Rage             while raging, a Strength attack with a melee weapon (2024:
 *                    any Strength attack, an Unarmed Strike too) adds the
 *                    Rage Damage of the barbarian table; Strength checks and
 *                    saves have Advantage; Resistance to bludgeoning, piercing
 *                    and slashing damage.
 *   Fighting styles  2024: Fighting Style feats; 2014: the Fighting Style
 *                    feature's option ("Fighting Style: Archery", or "Archery").
 *                    Archery +2 to hit with a ranged weapon; Dueling +2
 *                    damage with a melee weapon in one hand and no other
 *                    weapon; Great Weapon Fighting on a two-handed (or
 *                    versatile, held in two hands) melee weapon's damage dice:
 *                    2024 a 1 or 2 counts as 3, 2014 a 1 or 2 is rolled again
 *                    once; Two-Weapon Fighting adds the ability modifier to the
 *                    off-hand (Light, or Nick's) attack's damage.
 *   Savage Attacker  2024 feat: once a turn, a weapon's damage dice rolled twice, either used.
 *   Pact of the Blade  the pact weapon's attacks may use Charisma instead of
 *                    Strength or Dexterity (the better, or the player's pick).
 *   Extra Attack     how many attacks the Attack action makes (Thirsting Blade
 *                    and Devouring Blade with the pact weapon).
 *   Devil's Sight    120 feet of sight in darkness, magical or not.
 */

export type Edition = 'srd-5.2' | 'srd-5.1';
const edition = (rules: Pick<Ruleset, 'id'>): Edition => (rules.id === 'srd-5.1' ? 'srd-5.1' : 'srd-5.2');

const named = (traits: Feature[] | undefined, re: RegExp) => (traits ?? []).find((t) => re.test(t.name.replace(/’/g, "'")));

/** Their level in a class (0: none), by the rules' class ids. */
export function levelIn(pc: ClassFields, rules: Pick<Ruleset, 'classOf'>, id: string): number {
  return classesOf(pc)
    .filter((c) => (rules.classOf({ classId: c.classId, className: c.className })?.id ?? c.className.toLowerCase()) === id)
    .reduce((sum, c) => sum + c.level, 0);
}

// ── Rage ──

/** A barbarian's Rage feature, if the sheet has it. */
export const rageFeature = (traits: Feature[] | undefined) => (traits ?? []).find((t) => t.name === 'Rage');

/** Rage Damage at their barbarian level: the class table's column (both rulesets: +2 at 1, +3 at 9, +4 at 16); 0 without barbarian levels. */
export function rageDamage(rules: Pick<Ruleset, 'classOf' | 'classes'>, pc: ClassFields): number {
  const level = levelIn(pc, rules, 'barbarian');
  if (level < 1) return 0;
  const cls = rules.classes.find((c) => c.id === 'barbarian');
  const extra = cls?.levels[Math.min(20, level) - 1]?.extra as Record<string, unknown> | undefined;
  const key = extra && Object.keys(extra).find((k) => /rage_damage/i.test(k));
  const n = key ? Number(extra[key]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : level >= 16 ? 4 : level >= 9 ? 3 : 2;
}

/** What Rage does while it lasts, in words (the sheet's note). */
export function rageNote(rules: Pick<Ruleset, 'id' | 'classOf' | 'classes'>, pc: ClassFields): string {
  const n = rageDamage(rules, pc);
  const attacks = edition(rules) === 'srd-5.1' ? 'melee weapon attacks using Strength' : 'attacks using Strength';
  return `+${n} damage on ${attacks} · Advantage on Strength checks and saves · Resistant to bludgeoning, piercing, slashing`;
}

// ── Weapons ──

/** What a weapon's stats say of it ("1d12 slashing; Heavy, Two-Handed; Cleave", "1d8 slashing; Versatile (1d10)"). */
export function weaponTraits(info: ItemInfo | undefined) {
  const stats = info?.stats ?? '';
  const ranged = isRangedWeapon(info);
  return {
    weapon: info?.category === 'Weapon',
    ranged,
    melee: info?.category === 'Weapon' && !ranged,
    finesse: /Finesse/i.test(stats),
    light: /\bLight\b/i.test(stats),
    twoHanded: /Two-Handed/i.test(stats),
    versatile: /Versatile/i.test(stats),
    thrown: /Thrown/i.test(stats),
  };
}

/** The ability a weapon attacks with on its own: Dexterity for a ranged one, the better for a Finesse one, else Strength (an Unarmed Strike's too). */
export function weaponAbility(info: ItemInfo | undefined, abilities: PlayerCharacter['abilities']): Ability {
  const w = weaponTraits(info);
  if (w.finesse) return modifier(abilities.dex) > modifier(abilities.str) ? 'dex' : 'str';
  return w.ranged ? 'dex' : 'str';
}

/** A damage line with its constant moved by `delta` ("1d8+3 slashing", +2 → "1d8+5 slashing"). */
export function shiftDamage(damage: string, delta: number): string {
  if (!delta) return damage;
  const m = /^\s*([\dd+\-−\s]+?)\s*([a-z][a-z ]*)?$/i.exec(damage.trim());
  if (!m) return damage;
  const dice = m[1]!.replace(/\s+/g, '').replace(/−/g, '-');
  let line: string;
  if (!/d/.test(dice)) {
    // No dice (an Unarmed Strike's "4"): a number.
    line = String((dice.match(/[+-]?\d+/g) ?? []).reduce((sum, n) => sum + Number(n), 0) + delta);
  } else {
    const c = /([+-]\d+)$/.exec(dice);
    const rest = c ? dice.slice(0, -c[1]!.length) : dice;
    const total = (c ? Number(c[1]) : 0) + delta;
    line = `${rest}${total ? signed(total) : ''}`;
  }
  return `${line}${m[2] ? ` ${m[2].trim()}` : ''}`;
}

// ── Pact of the Blade ──

/** Whether they have Pact of the Blade (2024 invocation, 2014 Pact Boon). */
export const hasPactBlade = (traits: Feature[] | undefined) => Boolean(named(traits, /^Pact of the Blade$/));

export type PactWeapon = NonNullable<PlayerCharacter['pactWeapon']>;

/**
 * The ability the pact weapon attacks with: Charisma or its own (Strength or
 * Dexterity), as the player picked; unpicked, whichever is better.
 */
export function pactAbility(pick: PactWeapon['ability'], own: Ability, abilities: PlayerCharacter['abilities']): Ability {
  if (pick === 'cha') return 'cha';
  if (pick === 'own') return own;
  return modifier(abilities.cha) > modifier(abilities[own]) ? 'cha' : own;
}

// ── Extra Attack ──

/**
 * How many attacks the Attack action makes with a weapon: Extra Attack and its
 * fighter's growth (2024 Two and Three Extra Attacks; 2014 Extra Attack (2)
 * and (3)), or with the pact weapon Thirsting Blade (2024's Devouring Blade: three).
 */
export function attacksPerAction(pc: Pick<PlayerCharacter, 'traits' | 'pactWeapon'>, attack: string): number {
  const names = new Set((pc.traits ?? []).map((t) => t.name));
  let n = 1;
  if (names.has('Extra Attack')) n = 2;
  if (names.has('Two Extra Attacks') || names.has('Extra Attack (2)')) n = 3;
  if (names.has('Three Extra Attacks') || names.has('Extra Attack (3)')) n = 4;
  if (pc.pactWeapon?.name === attack && names.has('Thirsting Blade')) n = Math.max(n, names.has('Devouring Blade') ? 3 : 2);
  return n;
}

// ── Fighting styles and feats ──

/** A fighting style on the sheet: a 2024 feat, or a 2014 Fighting Style option. */
export const hasStyle = (traits: Feature[] | undefined, style: string) => Boolean(named(traits, new RegExp(`^(Fighting Style: )?${style}$`)));

/** Great Weapon Fighting on one damage die: 2024, a 1 or 2 is a 3; 2014, a 1 or 2 is rolled again (once, and kept). */
export function greatWeaponDie(value: number, sides: number, ed: Edition, rng: () => number = Math.random): number {
  if (value > 2) return value;
  return ed === 'srd-5.2' ? Math.min(3, sides) : 1 + Math.floor(rng() * sides);
}

/** The chance of each face (index 1..sides) of a die rolled with Great Weapon Fighting. */
export function greatWeaponOdds(sides: number, ed: Edition): number[] {
  const odds = Array.from({ length: sides + 1 }, () => 0);
  for (let v = 1; v <= sides; v++) {
    if (v > 2) odds[v]! += 1 / sides;
    else if (ed === 'srd-5.2') odds[Math.min(3, sides)]! += 1 / sides;
    else for (let w = 1; w <= sides; w++) odds[w]! += 1 / sides / sides;
  }
  return odds;
}

/** A die's average with Great Weapon Fighting (a d6: 4 under the 2024 rules, 4.17 under the 2014 rules). */
export const greatWeaponAverage = (sides: number, ed: Edition) => greatWeaponOdds(sides, ed).reduce((sum, p, v) => sum + p * v, 0);

/** What a card adds or offers on an attack with a sheet's weapon (Play's sheet: play/sheet/tableRules.ts). */
export type AttackRules = {
  /** To hit and damage as the rules make them (with automation on; else as on the sheet). */
  bonus: number;
  damage: string;
  /** What each rule did, or (automation off) what to add by hand. */
  facts: { label: string; value: string }[];
  /** Great Weapon Fighting (its edition) and Savage Attacker: options on the card. */
  gwf?: Edition;
  savage?: boolean;
  /** Strength checks and saves have Advantage (Rage). */
  strengthAdvantage?: boolean;
};

export type AttackContext = {
  rules: Pick<Ruleset, 'id' | 'classOf' | 'classes'>;
  pc: Pick<PlayerCharacter, 'abilities' | 'traits' | 'inventory' | 'raging' | 'pactWeapon'> & ClassFields;
  /** The weapon's item, from the Library (by its name); none for an Unarmed Strike or a homebrew attack. */
  info: ItemInfo | undefined;
  /** Looks an item up by name (what else they hold: Dueling, a shield). */
  item: (name: string) => ItemInfo | undefined;
  /** Table Settings → Features Add To Rolls: Rage, the fighting styles and the pact weapon added (off: said, to add by hand). */
  auto: boolean;
  /** Table Settings → Great Weapon Fighting Applied As Rolled (none: as `auto`). */
  autoGwf?: boolean;
};

/**
 * An attack with the rules applied: the pact weapon's Charisma, Archery's +2
 * to hit, Dueling's +2 and Rage's damage (each added only with automation
 * on; else a fact says to add it), Great Weapon Fighting and Savage Attacker
 * (offered on the card).
 */
export function attackRules(attack: { name: string; bonus: number; damage: string }, ctx: AttackContext): AttackRules {
  const { pc, info, auto } = ctx;
  const traits = pc.traits;
  const w = weaponTraits(info);
  const unarmed = /^unarmed strike$/i.test(attack.name.trim());
  let bonus = attack.bonus;
  let damage = attack.damage;
  const facts: AttackRules['facts'] = [];
  const add = (label: string, what: string, apply: () => void) => {
    if (auto) apply();
    facts.push({ label, value: auto ? what : `${what} (not added: add it by hand)` });
  };
  let ability: Ability = weaponAbility(info, pc.abilities);

  // Pact of the Blade: Charisma for the pact weapon.
  if (pc.pactWeapon?.name === attack.name && hasPactBlade(traits) && (w.weapon || !info)) {
    const use = pactAbility(pc.pactWeapon.ability, ability, pc.abilities);
    const delta = modifier(pc.abilities[use]) - modifier(pc.abilities[ability]);
    if (use !== ability) {
      if (auto) {
        bonus += delta;
        damage = shiftDamage(damage, delta);
        ability = use;
        facts.push({ label: 'Pact Weapon', value: `${ABILITY_NAME[use]} (${signed(modifier(pc.abilities[use]))})` });
      } else facts.push({ label: 'Pact Weapon', value: `may use ${ABILITY_NAME[use]} (${signed(delta)} to hit and damage, by hand)` });
    } else facts.push({ label: 'Pact Weapon', value: ABILITY_NAME[use] });
  }

  // Archery: +2 to hit with a ranged weapon.
  if (w.ranged && hasStyle(traits, 'Archery')) add('Archery', '+2 to hit', () => (bonus += 2));

  // Dueling: +2 damage with a melee weapon in one hand, no other weapon.
  if (w.melee && !w.twoHanded && hasStyle(traits, 'Dueling')) {
    const weapons = (pc.inventory ?? []).filter((it: Item) => it.equipped && ctx.item(it.name)?.category === 'Weapon');
    if (weapons.length <= 1) add('Dueling', '+2 damage', () => (damage = shiftDamage(damage, 2)));
  }

  // Rage: Strength attacks add the Rage Damage (2014: melee weapons; 2024: any Strength attack, Unarmed Strikes too).
  if (pc.raging && rageFeature(traits) && ability === 'str' && (unarmed || (edition(ctx.rules) === 'srd-5.2' ? w.weapon : w.melee))) {
    const n = rageDamage(ctx.rules, pc);
    if (n) add('Rage', `+${n} damage`, () => (damage = shiftDamage(damage, n)));
  }

  // Great Weapon Fighting: two hands on a Two-Handed or Versatile melee weapon (a versatile one with a shield is in one hand).
  const shield = (pc.inventory ?? []).some((it) => it.equipped && isShield(ctx.item(it.name)));
  const gwf = w.melee && (w.twoHanded || (w.versatile && !shield)) && hasStyle(traits, 'Great Weapon Fighting') ? edition(ctx.rules) : undefined;
  const savage = (w.weapon || unarmed) && Boolean(named(traits, /^Savage Attacker$/));
  return { bonus, damage, facts, ...(gwf ? { gwf } : {}), ...(savage ? { savage } : {}) };
}

/** The off-hand attack (Two-Weapon Fighting, or Nick's): its damage keeps the ability modifier only with the Two-Weapon Fighting style. */
export const keepsOffHandModifier = (traits: Feature[] | undefined) => hasStyle(traits, 'Two-Weapon Fighting');

// ── Sight ──

/** How far they see in darkness, magical or not, from their features: Devil's Sight's 120 feet (both rulesets), else 0. */
export const devilsSight = (traits: Feature[] | undefined) => (named(traits, /^Devil's Sight$/) ? 120 : 0);
