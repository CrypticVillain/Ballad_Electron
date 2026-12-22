import type { DiceLook } from '@/lib/diceLooks';
import type { Ability, SpellInfo } from '@/lib/model';
import { natural, roll, type DieGroup, type Roll } from '@/lib/tabletop';
import type { Edition } from '@/lib/rulesets/fighting';
import type { Refill } from '@/lib/rulesets/initiative';
import type { HitResult } from '../../../../shared/table/hits';

/**
 * Play → the sheet's rolls (pure, with tests beside it), as the table's
 * chat shows them: a card for what was rolled or sent (a check, an attack,
 * a spell, a feature, an item), its rolls (to hit, damage, healing), what
 * to know (the save's DC, the range) and its text. Spells' and creatures'
 * dice are read from their text ("8d6 fire damage", "+4 to hit"), with
 * upcasting, cantrips' growth by level, and a natural 20 doubling the
 * damage dice.
 */

export type RollMode = 'normal' | 'advantage' | 'disadvantage';

export type CardRoll = {
  label: string;
  expression: string;
  total: number;
  detail: string;
  /** A d20's natural 20 or 1. */
  natural?: 20 | 1 | null;
  /** Damage or healing: its type ("fire"); a crit's dice were doubled. */
  type?: string;
  crit?: boolean;
  heal?: boolean;
  /** The dice as they fell (each die, and those advantage set aside), to throw them across Play's window. */
  dice?: { groups: DieGroup[]; constant: number };
};

export type CardKind = 'check' | 'save' | 'skill' | 'initiative' | 'attack' | 'spell' | 'feature' | 'item' | 'action' | 'death' | 'hitdie' | 'roll' | 'trait' | 'concentration' | 'table';

/** A save rolled for a target (or for concentration): its total, and whether it beat the DC. */
export type SaveResult = { total: number; detail: string; natural: 20 | 1 | null; success: boolean };

/** A token a card was aimed at (Table Settings → Targets): who, their AC then, and (a save) how they did. */
export type CardTarget = {
  tokenId: string;
  name: string;
  ac: number | null;
  save?: SaveResult;
  /** Online: hit or miss for each attack roll on the card, as the GM's computer worked it out (shared/table/hits.ts). */
  hits?: (HitResult | null)[];
};

export type RollCard = {
  kind: CardKind;
  title: string;
  /** "Level 3 Evocation · cast at level 4", "Dexterity Save". */
  subtitle?: string;
  rolls: CardRoll[];
  /** What to know: the save and its DC, the range, the casting time. */
  facts?: { label: string; value: string }[];
  /** Its words (a spell's, a feature's, an item's), shown under the rolls. */
  text?: string;
  /**
   * An attack rolled in parts (Hit, then Dmg): which part, and the damage to
   * roll again doubled if the hit was a natural 20. A Dmg after the same
   * attacker's Hit joins its card (cards.ts pairDamage).
   */
  attack?: { part: 'hit' | 'damage' | 'both'; damage?: string; extra?: string };
  /** The dice look of whoever rolled it (Settings → Dice): its dice show in the chat that way. */
  look?: DiceLook;
  /** The save it calls for (a spell's, a creature's action's): against this DC. */
  save?: { ability: Ability; dc: number };
  /** The tokens it was aimed at, when it was sent. */
  targets?: CardTarget[];
  /** Damage and healing put on tokens from it (Apply), so it isn't put on twice. */
  applied?: { name: string; amount: number; heal?: boolean }[];
  /** A spell that needs concentration, cast: its caster concentrates on it now. */
  concentration?: string;
  /** A 2024 attack with a mastered weapon: its property (Topple's DC), for the chat's buttons (play/table/CardActions). */
  mastery?: { property: string; dc?: number };
  /** Mage Armor (or Armor of Shadows'): the Armor Class it gives the caster, offered on the card (Use As Your Armor Class), never set by itself: it may be on someone else, and a player can always type their AC by hand. */
  armor?: { pcId: string; ac: number };
  /** Who rolled it at the table: their token (on the scene the table sees) and sheet, for what a hit does (play/table/effects). */
  by?: { tokenId: string | null; pcId: string | null };
  /** Timed effects it put on its targets (Sap, Slow, Vex…), shown on it with End. */
  effects?: { tokenId: string; effectId: string; name: string }[];
  /** Concentration put to the test (damage taken): whose, on what, the save's DC and (once rolled) how it went. */
  check?: { tokenId: string | null; pcId: string | null; spell: string; dc: number; result?: SaveResult };
  /**
   * Rules on an attack's damage dice (play/sheet/tableRules.ts), options on
   * the card: Great Weapon Fighting (its edition; done, with the rolls as they
   * fell before it) and Savage Attacker (offered; rolled again).
   */
  fighting?: { gwf?: Edition; gwfDone?: boolean; before?: CardRoll[]; savage?: boolean; savageDone?: boolean };
  /** Features that act as Initiative is rolled (lib/rulesets/initiative.ts): whose sheet, and each one, done or offered. */
  refills?: { pcId: string; list: Refill[] };
};

const DAMAGE_TYPES = 'acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder';
const ABILITIES: Record<string, Ability> = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };

/** A dice expression tidied for the roller: "1d4 + 1" → "1d4+1", "−" → "-". */
export const tidy = (dice: string) => dice.replace(/[−–]/g, '-').replace(/\s+/g, '');

/** A crit's damage: every die rolled twice over ("2d6+3" → "4d6+3"). */
export const critDice = (dice: string) => tidy(dice).replace(/(\d*)d(\d+)/g, (_, n: string, s: string) => `${(Number(n) || 1) * 2}d${s}`);

/** More dice of a kind: "8d6" plus 2 × "1d6" → "10d6"; another kind is added on ("8d6" + "1d8" → "8d6+1d8"). */
export function addDice(dice: string, extra: string, times = 1): string {
  if (times <= 0 || !extra) return tidy(dice);
  const e = /^(\d*)d(\d+)$/.exec(tidy(extra));
  if (!e) return `${tidy(dice)}+${tidy(extra)}`;
  const count = (Number(e[1]) || 1) * times;
  const base = tidy(dice);
  const same = new RegExp(`(^|[+-])(\\d*)d${e[2]}(?!\\d)`);
  if (same.test(base)) return base.replace(same, (_, sign: string, n: string) => `${sign}${(Number(n) || 1) + count}d${e[2]}`);
  return `${base}+${count}d${e[2]}`;
}

/** A damage line from a sheet ("1d8+3 slashing", "2d6"): its dice and its type. */
export function splitDamage(text: string): { dice: string; type: string } {
  const m = /^\s*([\dd+\-−\s]+?)\s*([a-z][a-z ]*)?$/i.exec(text.trim());
  return m ? { dice: tidy(m[1]!), type: (m[2] ?? '').trim().toLowerCase() } : { dice: tidy(text), type: '' };
}

/** What a spell does when cast, read from its text: its save or attack roll, its damage or healing, and how it grows. */
export type SpellEffect = {
  save?: Ability;
  attack?: 'melee' | 'ranged';
  damage: { dice: string; type: string }[];
  healing?: { dice: string; addModifier: boolean };
  /** At Higher Levels: these dice more for each slot above `from`. */
  perSlot?: { dice: string; from: number };
  /**
   * A spell that makes several attacks, each with its own roll and damage
   * (Eldritch Blast's beams, Scorching Ray's rays): how many, what each is
   * called, and how the number grows: a cantrip's with the caster's level
   * (one more at 5, 11 and 17, in place of more dice), a spell's by one
   * for each slot above `from`.
   */
  attacks?: { count: number; noun: string; grows: 'level' | 'slot' | null; from?: number };
};

const COUNT: Record<string, number> = { two: 2, three: 3, four: 4, five: 5 };

/** A spell's several attacks, read from its words (see SpellEffect.attacks). */
function attacksOf(spell: Pick<SpellInfo, 'text' | 'higher' | 'level'>): SpellEffect['attacks'] {
  const all = `${spell.text} ${spell.higher}`;
  const beams = /\btwo (beams|rays|bolts) at (?:level 5|5th level)/i.exec(all);
  if (spell.level === 0 && beams) return { count: 1, noun: cap(beams[1]!.slice(0, -1)), grows: 'level' };
  const many = /\b(two|three|four|five) (?:[a-z]+ )*?(rays|beams|bolts)\b/i.exec(spell.text);
  if (!many || !/attack (?:roll )?for each (ray|beam|bolt)/i.test(spell.text)) return undefined;
  const more = /additional (?:ray|beam|bolt) for each (?:spell )?(?:slot )?level above (\d)/i.exec(spell.higher);
  return { count: COUNT[many[1]!.toLowerCase()]!, noun: cap(many[2]!.slice(0, -1)), grows: more ? 'slot' : null, ...(more ? { from: Number(more[1]) } : {}) };
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

/** How many attacks a spell makes as cast (at `slot`; a cantrip, by the caster's level): 1 if it makes one. */
export function attackCount(effect: SpellEffect, slot: number, casterLevel: number): number {
  const a = effect.attacks;
  if (!a) return 1;
  if (a.grows === 'level') return cantripTimes(casterLevel);
  if (a.grows === 'slot' && a.from !== undefined && slot > a.from) return a.count + slot - a.from;
  return a.count;
}

export function parseSpell(spell: Pick<SpellInfo, 'text' | 'higher' | 'level'>): SpellEffect {
  const text = spell.text;
  const save = /\b(strength|dexterity|constitution|intelligence|wisdom|charisma) saving throw/i.exec(text)?.[1];
  const attack = /\b(melee|ranged) spell attack/i.exec(text)?.[1];
  const damage: SpellEffect['damage'] = [];
  for (const m of text.matchAll(new RegExp(`(\\d+d\\d+(?:\\s*[+−-]\\s*\\d+)?)\\s+(${DAMAGE_TYPES})\\s+damage`, 'gi'))) {
    const d = { dice: tidy(m[1]!), type: m[2]!.toLowerCase() };
    if (!damage.some((x) => x.dice === d.dice && x.type === d.type)) damage.push(d);
  }
  const heal = /regains?\s+(?:a number of\s+)?hit points equal to\s+(\d+d\d+)(\s*\+\s*your spellcasting ability modifier)?/i.exec(text) ?? /regains?\s+(\d+d\d+(?:\s*\+\s*\d+)?)\s+hit points/i.exec(text);
  const up = /increases by (\d+d\d+) for each (?:slot )?level above (\d)/i.exec(spell.higher);
  const attacks = attacksOf(spell);
  return {
    ...(save ? { save: ABILITIES[save.toLowerCase()]! } : {}),
    ...(attack ? { attack: attack.toLowerCase() as 'melee' | 'ranged' } : {}),
    damage,
    ...(heal ? { healing: { dice: tidy(heal[1]!), addModifier: Boolean(heal[2]) } } : {}),
    ...(up ? { perSlot: { dice: up[1]!, from: Number(up[2]) } } : {}),
    ...(attacks ? { attacks } : {}),
  };
}

/** A cantrip's dice at a character's level: twice at 5th, three times at 11th, four at 17th. */
export const cantripTimes = (level: number) => (level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1);

/** A spell's damage (or healing) dice as cast: grown by the slot (or, a cantrip, by the caster's level; one that makes more attacks instead keeps its dice). */
export function castDice(dice: string, spell: Pick<SpellInfo, 'level'>, effect: SpellEffect, slot: number, casterLevel: number): string {
  if (effect.attacks?.grows === 'level') return tidy(dice);
  if (spell.level === 0) {
    const m = /^(\d*)d(\d+)(.*)$/.exec(tidy(dice));
    if (!m) return tidy(dice);
    return `${(Number(m[1]) || 1) * cantripTimes(casterLevel)}d${m[2]}${m[3]}`;
  }
  if (effect.perSlot && slot > effect.perSlot.from) return addDice(dice, effect.perSlot.dice, slot - effect.perSlot.from);
  return tidy(dice);
}

/** A creature's action, read from its text: "+4 to hit", "Hit: 2d4 + 2 slashing", "DC 10 Constitution save". */
export function parseAction(text: string): { toHit?: number; damage: { dice: string; type: string }[]; save?: { dc: number; ability: string } } {
  const hit = /([+-]\d+)\s+to hit/i.exec(text);
  const damage: { dice: string; type: string }[] = [];
  for (const m of text.matchAll(new RegExp(`(\\d+d\\d+(?:\\s*[+−-]\\s*\\d+)?)\\)?\\s*(${DAMAGE_TYPES})`, 'gi'))) damage.push({ dice: tidy(m[1]!), type: m[2]!.toLowerCase() });
  const save = /DC\s*(\d+)\s+(strength|dexterity|constitution|intelligence|wisdom|charisma)/i.exec(text);
  return { ...(hit ? { toHit: Number(hit[1]) } : {}), damage, ...(save ? { save: { dc: Number(save[1]), ability: save[2]![0]!.toUpperCase() + save[2]!.slice(1).toLowerCase() } } : {}) };
}

/** Healing a potion or the like gives, from its text: "regain 2d4 + 2 hit points". */
export const itemHealing = (text: string) => {
  const m = /regains?\s+(\d+d\d+(?:\s*\+\s*\d+)?)\s+hit points/i.exec(text);
  return m ? tidy(m[1]!) : null;
};

/** A d20 roll with a bonus (and extra, like Bless's +1d4), in a mode. */
export function d20Expression(bonus: number, mode: RollMode, extra = ''): string {
  const die = mode === 'advantage' ? '2d20kh1' : mode === 'disadvantage' ? '2d20kl1' : '1d20';
  const b = bonus ? (bonus > 0 ? `+${bonus}` : `${bonus}`) : '';
  const x = tidy(extra);
  return `${die}${b}${x ? (/^[+-]/.test(x) ? x : `+${x}`) : ''}`;
}

/** "1d20 (14) + 5": each group's kept dice, then the constant (as the dice tray says it). */
function breakdown(result: Roll): string {
  const parts = result.groups.map((g, i) => `${i === 0 ? (g.sign < 0 ? '-' : '') : g.sign < 0 ? ' - ' : ' + '}${g.notation} (${g.kept.join(', ')})`);
  if (result.constant) parts.push(` ${result.constant < 0 ? '-' : '+'} ${Math.abs(result.constant)}`);
  return parts.join('');
}

/** Rolls an expression into a card's roll (null if it isn't dice). */
export function cardRoll(label: string, expression: string, extras: Partial<CardRoll> = {}, random: () => number = Math.random): CardRoll | null {
  const r: Roll | null = roll(expression, random);
  if (!r) return null;
  return { label, expression: r.expression, total: r.total, detail: breakdown(r), ...(expression.includes('d20') ? { natural: natural(r) } : {}), dice: { groups: r.groups, constant: r.constant }, ...extras };
}

/**
 * A card's rolls as one throw of the dice (to hit and damage tumbling
 * together), with each roll's total to show when they land. Null if none
 * of them kept their dice.
 */
export function thrownOf(title: string, rolls: CardRoll[]): { roll: Roll; parts: { label: string; total: number; detail: string; natural?: 20 | 1 | null }[] } | null {
  const withDice = rolls.filter((r) => r.dice?.groups.length);
  if (!withDice.length) return null;
  const roll: Roll = {
    expression: withDice.map((r) => r.expression).join(' · '),
    total: withDice.length === 1 ? withDice[0]!.total : withDice.reduce((sum, r) => sum + r.total, 0),
    groups: withDice.flatMap((r) => r.dice!.groups),
    constant: withDice.length === 1 ? withDice[0]!.dice!.constant : 0,
    label: withDice.length === 1 ? `${title} · ${withDice[0]!.label}` : title,
  };
  return { roll, parts: withDice.map((r) => ({ label: r.label, total: r.total, detail: r.detail, natural: r.natural ?? null })) };
}

/** Damage rolls for each part, doubled dice on a crit; extra damage (Hunter's Mark's 1d6) added to the first. */
export function damageRolls(parts: { dice: string; type: string }[], crit: boolean, extra = '', random: () => number = Math.random): CardRoll[] {
  return parts
    .map((p, i) => {
      const x = i === 0 && tidy(extra) ? (/^[+-]/.test(tidy(extra)) ? tidy(extra) : `+${tidy(extra)}`) : '';
      const dice = `${crit ? critDice(p.dice) : tidy(p.dice)}${crit && x ? critDice(x) : x}`;
      return cardRoll(crit ? 'Critical Damage' : 'Damage', dice, { type: p.type, crit }, random);
    })
    .filter((r): r is CardRoll => r !== null);
}
