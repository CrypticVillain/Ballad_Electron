import type { Feature, PlayerCharacter } from '@/lib/model';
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
 * automatically; Persistent Rage only when no Rage is left (else using it now
 * would waste it): otherwise it's offered.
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

/** What their features give back as they roll Initiative now, under their rules. */
export function initiativeRefills(rules: Pick<Ruleset, 'id'>, pc: Pick<PlayerCharacter, 'traits'>): Refill[] {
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
  if (has(traits, 'Superior Inspiration')) out.push(upTo('Superior Inspiration', 'Bardic Inspiration', bardic, 2));
  if (has(traits, 'Perfect Focus')) out.push(upTo('Perfect Focus', 'Focus Points', counted(traits, /^(Monk's Focus|Monk’s Focus|Focus Points)$/), 4));
  if (has(traits, 'Archdruid')) {
    const wild = counted(traits, /^Wild Shape\b/);
    if (wild?.uses && left(wild) === 0) out.push({ feature: 'Archdruid', resource: 'Wild Shape', traitId: wild.id, used: [wild.uses.used, wild.uses.used - 1], max: wild.uses.max, free: true });
  }
  return out.filter((r): r is Refill => r !== null);
}

/** The sheet's traits with a refill done: its uses back, and its own use spent (Persistent Rage, once per long rest). */
export function applyRefill(traits: Feature[], r: Refill): Feature[] {
  return traits.map((t) => {
    if (t.id === r.traitId && t.uses) return { ...t, uses: { ...t.uses, used: r.used[1] } };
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

/** What it says, done or offered ("Persistent Rage: Rage 0 → 5 of 5"). */
export const refillText = (r: Refill) => `${r.feature}: ${r.resource} ${r.max - r.used[0]} → ${r.max - r.used[1]} of ${r.max}`;

/**
 * Initiative rolled for a character: their refills (applied, those that cost
 * nothing, when `auto`; else each offered), and the sheet's traits after.
 */
export function onInitiative(rules: Pick<Ruleset, 'id'>, pc: Pick<PlayerCharacter, 'traits'>, auto: boolean): { refills: Refill[]; traits?: Feature[] } {
  const refills = initiativeRefills(rules, pc).map((r) => ({ ...r, applied: auto && r.free }));
  if (!refills.some((r) => r.applied)) return { refills };
  const traits = refills.filter((r) => r.applied).reduce((list, r) => applyRefill(list, r), pc.traits ?? []);
  return { refills, traits };
}
