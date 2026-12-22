import type { Feature, PlayerCharacter } from '@/lib/model';
import { roll } from '@/lib/tabletop';
import type { Ruleset } from './types';

/**
 * initiative.ts — what a character's features do when they roll Initiative
 * (pure; tests in initiative.test.ts). Every place Initiative is rolled for a
 * character (Play's sheet, Start Combat, a token added to the fight) asks
 * `onInitiative` once.
 *
 *   2024 (SRD 5.2)                              2014 (SRD 5.1)
 *   Persistent Rage (Barbarian 15): all Rage    —  (it only keeps Rage going)
 *     uses back, once per long rest
 *   Uncanny Metabolism (Monk 2): all Focus      —
 *     Points back and Martial Arts die + monk
 *     level hit points, once per long rest
 *   Superior Inspiration (Bard 18): Bardic      Superior Inspiration (Bard 20):
 *     Inspiration back up to 2                    one back if none are left
 *   Perfect Focus (Monk 15): Focus Points       Perfect Self (Monk 20): 4 ki
 *     back up to 4                                points if none are left
 *   Archdruid (Druid 20): one Wild Shape use    —  (Wild Shape is unlimited)
 *     back if none are left
 *
 * Each is a `Refill`: the feature, the uses it changes (before and after) and
 * what it spends (Persistent Rage's once per long rest), so it can be undone.
 * One that costs nothing is applied when the table applies the rules
 * automatically; Persistent Rage only when no Rage is left, Uncanny
 * Metabolism only when no Focus Points are (else using it now would waste
 * it): otherwise it's offered. Uncanny Metabolism's healing is rolled as it's
 * done (`refillChanges`), and taken off again if it's undone.
 */

export type Refill = {
  /** The feature that does it ("Persistent Rage"). */
  feature: string;
  /** What comes back ("Rage", "Bardic Inspiration", "Focus Points"). */
  resource: string;
  /** The trait whose uses change, its uses spent before and after, and its most. */
  traitId: string;
  used: [before: number, after: number];
  max: number;
  /** A use it spends of a feature of its own (Persistent Rage, once per long rest): that trait and its uses before. */
  spends?: { traitId: string; uses: Feature['uses'] | null };
  /** Hit points it heals (Uncanny Metabolism: Martial Arts die + monk level): its dice, and once done what it rolled and the hit points before and after. */
  heal?: { dice: string; rolled?: number; hp?: [before: number, after: number] };
  /** It costs nothing to take now (applied when the table applies the rules). */
  free: boolean;
  /** Done (on the sheet). */
  applied?: boolean;
};

const left = (f: Feature) => (f.uses ? f.uses.max - f.uses.used : 0);
const counted = (traits: Feature[], re: RegExp) => traits.find((t) => re.test(t.name) && t.uses && t.uses.max > 0);
const has = (traits: Feature[], name: string) => traits.find((t) => t.name === name);

/** A refill of `f` up to `upTo` uses left (if it's below that); null if nothing comes back. */
function upTo(feature: string, resource: string, f: Feature | undefined, target: number, when: (f: Feature) => boolean = () => true): Refill | null {
  if (!f?.uses || !when(f)) return null;
  const want = Math.min(f.uses.max, target);
  if (left(f) >= want) return null;
  return { feature, resource, traitId: f.id, used: [f.uses.used, f.uses.max - want], max: f.uses.max, free: true };
}

const FOCUS = /^(Monk's Focus|Monk’s Focus|Focus Points)$/;

/** Who rolls Initiative, as their refills read them (hit points: Uncanny Metabolism's healing). */
type Roller = Pick<PlayerCharacter, 'traits'> & Partial<Pick<PlayerCharacter, 'hp' | 'level'>>;

/** What their features give back as they roll Initiative now, under their rules. `monkLevel`: for Uncanny Metabolism's healing, if its feature has no roll. */
export function initiativeRefills(rules: Pick<Ruleset, 'id'>, pc: Roller, monkLevel = pc.level): Refill[] {
  const traits = pc.traits ?? [];
  const out: (Refill | null)[] = [];
  const bardic = counted(traits, /^Bardic Inspiration\b/);
  if (rules.id === 'srd-5.1') {
    if (has(traits, 'Superior Inspiration')) out.push(upTo('Superior Inspiration', 'Bardic Inspiration', bardic, 1, (f) => left(f) === 0));
    if (has(traits, 'Perfect Self')) out.push(upTo('Perfect Self', 'Ki Points', counted(traits, /^Ki$/), 4, (f) => left(f) === 0));
    return out.filter((r): r is Refill => r !== null);
  }
  const persistent = has(traits, 'Persistent Rage');
  const rage = counted(traits, /^Rage$/);
  if (persistent && rage?.uses && rage.uses.used > 0 && !(persistent.uses && persistent.uses.used >= persistent.uses.max)) {
    out.push({ feature: 'Persistent Rage', resource: 'Rage', traitId: rage.id, used: [rage.uses.used, 0], max: rage.uses.max, spends: { traitId: persistent.id, uses: persistent.uses ?? null }, free: left(rage) === 0 });
  }
  const uncanny = has(traits, 'Uncanny Metabolism');
  const focus = counted(traits, FOCUS);
  if (uncanny && focus?.uses && !(uncanny.uses && uncanny.uses.used >= uncanny.uses.max) && (focus.uses.used > 0 || (pc.hp && pc.hp.current < pc.hp.max))) {
    out.push({ feature: 'Uncanny Metabolism', resource: 'Focus Points', traitId: focus.id, used: [focus.uses.used, 0], max: focus.uses.max, spends: { traitId: uncanny.id, uses: uncanny.uses ?? null }, heal: { dice: uncanny.roll || `1d6+${monkLevel ?? 1}` }, free: left(focus) === 0 });
  }
  if (has(traits, 'Superior Inspiration')) out.push(upTo('Superior Inspiration', 'Bardic Inspiration', bardic, 2));
  if (has(traits, 'Perfect Focus')) out.push(upTo('Perfect Focus', 'Focus Points', focus, 4));
  if (has(traits, 'Archdruid')) {
    const wild = counted(traits, /^Wild Shape\b/);
    if (wild?.uses && left(wild) === 0) out.push({ feature: 'Archdruid', resource: 'Wild Shape', traitId: wild.id, used: [wild.uses.used, wild.uses.used - 1], max: wild.uses.max, free: true });
  }
  return out.filter((r): r is Refill => r !== null);
}

/** The sheet's traits with a refill done: its uses back, and its own use spent (Persistent Rage, once per long rest). */
export function applyRefill(traits: Feature[], r: Refill): Feature[] {
  return traits.map((t) => {
    // Never fewer back than another refill gave already (Uncanny Metabolism and Perfect Focus both at once).
    if (t.id === r.traitId && t.uses) return { ...t, uses: { ...t.uses, used: Math.min(t.uses.used, r.used[1]) } };
    if (r.spends && t.id === r.spends.traitId) return { ...t, uses: t.uses ? { ...t.uses, used: Math.min(t.uses.max, t.uses.used + 1) } : { max: 1, used: 1, reset: 'long' as const } };
    return t;
  });
}

/** The sheet's traits with a refill undone: the uses as they were before it, and its own use back. */
export function undoRefill(traits: Feature[], r: Refill): Feature[] {
  return traits.map((t) => {
    if (t.id === r.traitId && t.uses) return { ...t, uses: { ...t.uses, used: r.used[0] } };
    if (r.spends && t.id === r.spends.traitId) return { ...t, uses: r.spends.uses };
    return t;
  });
}

/**
 * A refill done on a sheet: its uses (`applyRefill`) and, Uncanny Metabolism,
 * its healing rolled (a roll already made is kept) and put on. Returns the
 * sheet's changes and the refill as done (what it rolled, the hit points before and after).
 */
export function refillChanges(pc: Pick<PlayerCharacter, 'traits'> & Partial<Pick<PlayerCharacter, 'hp'>>, r: Refill, rng: () => number = Math.random): { changes: Partial<PlayerCharacter>; refill: Refill } {
  const traits = applyRefill(pc.traits ?? [], r);
  if (!r.heal || !pc.hp) return { changes: { traits }, refill: { ...r, applied: true } };
  const rolled = r.heal.rolled ?? Math.max(0, roll(r.heal.dice, rng)?.total ?? 0);
  const before = pc.hp.current;
  const after = Math.min(pc.hp.max, before + rolled);
  const hp = { ...pc.hp, current: after };
  return { changes: { traits, hp, ...(before <= 0 && after > 0 ? { deathSaves: { successes: 0, failures: 0 } } : {}) }, refill: { ...r, applied: true, heal: { ...r.heal, rolled, hp: [before, after] } } };
}

/** A refill undone on a sheet: its uses as they were, and the hit points it healed taken off again. */
export function undoRefillChanges(pc: Pick<PlayerCharacter, 'traits'> & Partial<Pick<PlayerCharacter, 'hp'>>, r: Refill): { changes: Partial<PlayerCharacter>; refill: Refill } {
  const traits = undoRefill(pc.traits ?? [], r);
  const healed = r.heal?.hp ? r.heal.hp[1] - r.heal.hp[0] : 0;
  const hp = pc.hp && healed ? { ...pc.hp, current: Math.max(0, pc.hp.current - healed) } : undefined;
  return { changes: { traits, ...(hp ? { hp } : {}) }, refill: { ...r, applied: false, ...(r.heal ? { heal: { dice: r.heal.dice } } : {}) } };
}

/** What it says, done or offered ("Persistent Rage: Rage 0 → 5 of 5"; "… · heals 1d6+2", once done "· healed 6"). */
export const refillText = (r: Refill) => `${r.feature}: ${r.resource} ${r.max - r.used[0]} → ${r.max - r.used[1]} of ${r.max}${healText(r)}`;
export const healText = (r: Refill) => (!r.heal ? '' : r.applied && r.heal.rolled !== undefined ? ` · healed ${r.heal.hp ? r.heal.hp[1] - r.heal.hp[0] : r.heal.rolled} (${r.heal.dice}: ${r.heal.rolled})` : ` · heals ${r.heal.dice}`);

/**
 * Initiative rolled for a character: their refills (applied, those that cost
 * nothing, when `auto`; else each offered), and the sheet's changes after
 * (`traits`, and `changes`: the traits with any healing).
 */
export function onInitiative(rules: Pick<Ruleset, 'id'>, pc: Roller, auto: boolean, rng: () => number = Math.random, monkLevel?: number): { refills: Refill[]; traits?: Feature[]; changes?: Partial<PlayerCharacter> } {
  const offered = initiativeRefills(rules, pc, monkLevel ?? pc.level);
  if (!auto || !offered.some((r) => r.free)) return { refills: offered.map((r) => ({ ...r, applied: false })) };
  let sheet: Pick<PlayerCharacter, 'traits'> & Partial<Pick<PlayerCharacter, 'hp'>> = pc;
  let changes: Partial<PlayerCharacter> = {};
  const refills = offered.map((r) => {
    if (!r.free) return { ...r, applied: false };
    const done = refillChanges(sheet, r, rng);
    changes = { ...changes, ...done.changes };
    sheet = { ...sheet, ...done.changes };
    return done.refill;
  });
  return { refills, traits: changes.traits, changes };
}
