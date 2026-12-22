/**
 * hits.ts — whether an attack hit (pure, shared): Play's window works it out
 * against the armor class it knows, and online the GM's computer does, since
 * a player's computer never has a creature's (docs/shared-table.md, phase 3).
 * The GM's computer writes each target's result on the card (`hits`, one
 * for each attack roll on it, Eldritch Blast's beams too); a player's window
 * shows those when it has no armor class of its own to go by.
 */

export type HitResult = 'crit' | 'hit' | 'miss';

/** The rolls of a card that are attacks (a weapon's To Hit, a Spell Attack). */
export const ATTACK_ROLL = /^To Hit|Spell Attack/;

type Roll = { label: string; total: number; natural?: number | null };

/** Against an AC: a natural 20 always hits (a crit), a natural 1 always misses; else the total against it. Null without an AC. */
export function hitOrMiss(attack: Pick<Roll, 'total' | 'natural'>, ac: number | null | undefined): HitResult | null {
  if (attack.natural === 20) return 'crit';
  if (attack.natural === 1) return 'miss';
  if (ac === null || ac === undefined || !Number.isFinite(ac)) return null;
  return attack.total >= ac ? 'hit' : 'miss';
}

type Target = { tokenId: string; ac?: number | null; hits?: (HitResult | null)[] };
type Card = { rolls?: Roll[]; targets?: Target[] };

/**
 * A card with each target's results worked out against the armor class `acOf` gives (the GM's computer: the
 * campaign's own), and that armor class kept on it for the GM's window. A card with no attack, or no targets, comes
 * back as it was.
 */
export function withHits<C extends Card>(card: C, acOf: (tokenId: string) => number | null): C {
  const attacks = (card.rolls ?? []).filter((r) => r && typeof r.label === 'string' && ATTACK_ROLL.test(r.label));
  if (!attacks.length || !Array.isArray(card.targets) || !card.targets.length) return card;
  return {
    ...card,
    targets: card.targets.map((t) => {
      const ac = acOf(t.tokenId);
      return { ...t, ac, hits: attacks.map((a) => hitOrMiss(a, ac)) };
    }),
  };
}

/** One target's result for the card's `index`th attack roll: what the GM's computer worked out, else against its AC here. */
export const targetHit = (attack: Pick<Roll, 'total' | 'natural'>, target: Target, index = 0): HitResult | null => target.hits?.[index] ?? hitOrMiss(attack, target.ac);
