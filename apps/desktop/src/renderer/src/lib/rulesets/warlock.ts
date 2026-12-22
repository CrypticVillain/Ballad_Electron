import { classesOf, type ClassFields } from '@/lib/multiclass';
import { modifier } from '@/lib/tabletop';
import { newId, type Feature, type PlayerCharacter } from '@/lib/model';
import type { Invocation, PactBoon, Ruleset } from './types';

/**
 * warlock.ts — the warlock's choices and what they do, for either ruleset
 * (each lists its own options: Ruleset.invocations, Ruleset.pactBoons). Pure;
 * tests in warlock.test.ts.
 *
 *   Eldritch Invocations  picked at Level Up (as many as the class table's
 *            Invocations column; 2024 from level 1, 2014 from 2), each one a
 *            feature from 'Eldritch Invocation' with what it casts without a
 *            slot (`spell`) or the cantrip it improves (`choice`). One may be
 *            swapped for another at each warlock level, unless another needs it.
 *   Pact Boon (2014, level 3)  Blade, Chain or Tome, a feature from 'Pact Boon'.
 *            In 2024 they're invocations.
 *   Mystic Arcanum (11, 13, 15, 17)  a 6th- to 9th-level warlock spell, cast
 *            once per long rest without a slot: the feature's `spell` and use.
 *   Eldritch Blast  a beam per attack (rolls.ts); Agonizing Blast adds the
 *            Charisma modifier to each beam's damage, Eldritch Spear its range.
 *   Magical Cunning (2024), Eldritch Master  Pact Magic slots back: half
 *            (rounded up), or all of them with Eldritch Master.
 *   Armor of Shadows  Mage Armor on themselves, at will: their Armor Class
 *            13 + Dexterity modifier (a shield's +2 on top) while they wear no
 *            armor; the same as Mage Armor cast as a spell (mageArmorAc).
 */

export const INVOCATION_SOURCE = 'Eldritch Invocation';
export const PACT_BOON_SOURCE = 'Pact Boon';

/** Their level in the warlock class (0: none). */
export function warlockLevel(pc: ClassFields, rules: Pick<Ruleset, 'classOf'>): number {
  return classesOf(pc).find((c) => rules.classOf(c)?.id === 'warlock')?.level ?? 0;
}

/** How many invocations a warlock knows at a class level (the table's Invocations column). */
export function invocationsKnown(rules: Pick<Ruleset, 'classes'>, level: number): number {
  const extra = rules.classes.find((c) => c.id === 'warlock')?.levels[Math.min(20, level) - 1]?.extra as Record<string, number> | undefined;
  return level < 1 ? 0 : (extra?.invocations ?? extra?.invocations_known ?? 0);
}

/** The invocations on a sheet. */
export const heldInvocations = (traits: Feature[] = []) => traits.filter((f) => f.source === INVOCATION_SOURCE);

/** A cantrip they know, as the invocations' prerequisites read it. */
export type CantripFact = { name: string; damage: boolean; attack: boolean; warlock: boolean };

/**
 * Whether they can take an invocation now, and why not; and the cantrips it
 * could improve (for one with a cantrip prerequisite: pick one). `have`:
 * every feature they have (or are taking this level), by name; `held`:
 * their invocations (a repeatable one is taken again for another cantrip).
 */
export function invocationStatus(inv: Invocation, ctx: { level: number; have: string[]; held: Pick<Feature, 'name' | 'choice'>[]; cantrips: CantripFact[] }): { ok: boolean; why?: string; cantrips: string[] } {
  const taken = ctx.held.filter((h) => h.name === inv.name);
  const fits = (c: CantripFact) => (inv.cantrip === 'damage' ? c.warlock && c.damage : inv.cantrip === 'attack' ? c.warlock && c.damage && c.attack : c.name.toLowerCase() === inv.cantrip!.toLowerCase());
  const cantrips = inv.cantrip ? ctx.cantrips.filter(fits).map((c) => c.name).filter((n) => !taken.some((t) => t.choice === n)) : [];
  if (ctx.level < inv.level) return { ok: false, why: `Needs warlock level ${inv.level}`, cantrips };
  if (inv.requires && !ctx.have.includes(inv.requires)) return { ok: false, why: `Needs ${inv.requires}`, cantrips };
  if (taken.length && !(inv.repeatable && cantrips.length)) return { ok: false, why: 'Known already', cantrips };
  if (inv.cantrip && !cantrips.length) return { ok: false, why: inv.cantrip === 'damage' ? 'Needs a warlock cantrip that deals damage' : inv.cantrip === 'attack' ? 'Needs a warlock cantrip that attacks' : `Needs ${inv.cantrip}`, cantrips };
  return { ok: true, cantrips };
}

/** Whether an invocation they have can be swapped out: not while another they have needs it. */
export const canReplace = (name: string, held: Pick<Feature, 'name'>[], options: readonly Invocation[]) => !held.some((h) => options.find((o) => o.name === h.name)?.requires === name);

/** An invocation for the sheet: its words, what it casts and how often, the cantrip it improves. */
export function invocationFeature(inv: Invocation, choice?: string): Feature {
  return {
    id: newId(),
    name: inv.name,
    source: INVOCATION_SOURCE,
    text: inv.text,
    uses: inv.uses ? { max: inv.uses, used: 0, reset: 'long' } : null,
    action: inv.spell ? 'action' : 'passive',
    ...(inv.spell ? { spell: inv.spell } : {}),
    ...(choice ? { choice } : {}),
  };
}

/** A 2014 Pact Boon for the sheet. */
export const pactBoonFeature = (boon: PactBoon): Feature => ({ id: newId(), name: boon.name, source: PACT_BOON_SOURCE, text: boon.text, uses: null, action: 'passive' });

/** The spell level of a Mystic Arcanum feature ("Mystic Arcanum (6th level)", "Mystic Arcanum (Level 6)"); null for any other. */
export const arcanumLevel = (name: string): number | null => {
  const m = /^Mystic Arcanum \((?:Level )?(\d)/.exec(name);
  return m ? Number(m[1]) : null;
};

/** The arcanum a warlock level brings: a 6th-level spell at 11, 7th at 13, 8th at 15, 9th at 17 (both rulesets). */
export const arcanumGained = (classLevel: number): number | null => ({ 11: 6, 13: 7, 15: 8, 17: 9 })[classLevel] ?? null;

/**
 * What their invocations do to a spell they cast: Agonizing Blast's
 * Charisma modifier on each beam's damage (2014: Eldritch Blast; 2024: the
 * cantrip picked for it), Eldritch Spear's range (2014: 300 feet; 2024: 30
 * feet per warlock level more).
 */
export function spellBoost(pc: Pick<PlayerCharacter, 'traits' | 'abilities'> & ClassFields, spell: { name: string; range: string }, rules: Pick<Ruleset, 'id' | 'classOf'>): { damage: number; range: string } {
  const on = (name: string) => heldInvocations(pc.traits).some((f) => f.name === name && (f.choice ?? 'Eldritch Blast').toLowerCase() === spell.name.toLowerCase());
  const damage = on('Agonizing Blast') ? modifier(pc.abilities.cha) : 0;
  let range = spell.range;
  if (on('Eldritch Spear')) {
    const feet = Number(/(\d+)\s*f(?:ee|oo)t/i.exec(spell.range)?.[1] ?? 0);
    range = rules.id === 'srd-5.1' ? '300 feet' : `${feet + 30 * warlockLevel(pc, rules)} feet`;
  }
  return { damage, range };
}

/** An equipped item that's body armor by its name (Leather Armor, Chain Mail, Breastplate, Plate…); a shield isn't. */
const ARMOR_NAME = /\b(armor|mail|plate|breastplate|chain shirt|hide)\b/i;

/**
 * Armor of Shadows cast (Mage Armor on themselves): their Armor Class while
 * it lasts, 13 + Dexterity modifier and a shield's +2; null for any other
 * feature, in armor (Mage Armor ends when they don it), or if it's no better
 * than their Armor Class now.
 */
export function shadowArmorAc(pc: Pick<PlayerCharacter, 'abilities' | 'ac' | 'inventory'>, feature: Pick<Feature, 'name'>): number | null {
  return feature.name === 'Armor of Shadows' ? mageArmorAc(pc) : null;
}

/**
 * Mage Armor on themselves (the spell cast, or Armor of Shadows): their
 * Armor Class while it lasts, 13 + Dexterity modifier and a shield's +2;
 * null in armor (it ends when they don it), or if it's no better than their
 * Armor Class now (one set by hand that's higher stays).
 */
export function mageArmorAc(pc: Pick<PlayerCharacter, 'abilities' | 'ac' | 'inventory'>): number | null {
  const worn = (pc.inventory ?? []).filter((it) => it.equipped !== false);
  if (worn.some((it) => ARMOR_NAME.test(it.name) && !/shield/i.test(it.name))) return null;
  const ac = 13 + modifier(pc.abilities.dex) + (worn.some((it) => /\bshield\b/i.test(it.name)) ? 2 : 0);
  return ac > pc.ac ? ac : null;
}

/**
 * What an invocation's spell does to the sheet, as facts for its card: Armor
 * of Shadows' Mage Armor makes their Armor Class 13 + their Dexterity
 * modifier while they wear no armor (both rulesets).
 */
export function invocationFacts(pc: Pick<PlayerCharacter, 'abilities'>, feature: Pick<Feature, 'source' | 'spell'>): { label: string; value: string }[] {
  if (feature.source !== INVOCATION_SOURCE || feature.spell?.toLowerCase() !== 'mage armor') return [];
  return [{ label: 'Armor Class', value: `${13 + modifier(pc.abilities.dex)} while unarmored (13 + Dex)` }];
}

/**
 * Pact Magic slots a feature gives back when used: Magical Cunning (2024)
 * half the slots, rounded up (all with 2024's Eldritch Master); the 2014
 * Eldritch Master (a use per long rest) all of them. Undefined: it gives none.
 */
export function pactRestored(pc: Pick<PlayerCharacter, 'pact' | 'traits'>, feature: Pick<Feature, 'name' | 'uses'>): PlayerCharacter['pact'] | undefined {
  if (!pc.pact) return undefined;
  const all = feature.name === 'Eldritch Master' ? Boolean(feature.uses) : feature.name === 'Magical Cunning' ? (pc.traits ?? []).some((f) => f.name === 'Eldritch Master' && !f.uses) : false;
  if (feature.name !== 'Magical Cunning' && !all) return undefined;
  const back = all ? pc.pact.used : Math.min(pc.pact.used, Math.ceil(pc.pact.max / 2));
  return { ...pc.pact, used: pc.pact.used - back };
}
