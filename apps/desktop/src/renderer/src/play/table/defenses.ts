import { rulesetOf } from '@/lib/rulesets';
import { handDefenses, mergeDefenses, noDefenses, rageDefenses, speciesDefenses, statBlockDefenses, type DefenseText, type Defenses } from '@/lib/rulesets/defenses';
import { useVault } from '@/stores/vault';
import type { TokenView } from '@/tabletop/battlemap/tokens/resolve';

/**
 * Play → a token's damage defenses, from what the table has (the rules:
 * lib/rulesets/defenses.ts): a party member's species traits, Rage while
 * they're raging (a sheet that says so), and what's added on their sheet by
 * hand; a creature's stat block, or what's set on its token in its place;
 * anyone else's, what's set on the token.
 */

const store = () => useVault.getState();

/** Whether defenses were typed in at all. */
export const anyText = (d: DefenseText | null | undefined) => Boolean(d && (d.resist?.trim() || d.immune?.trim() || d.vulnerable?.trim()));

export function defensesOf(view: TokenView): Defenses {
  const v = store().vault;
  const t = view.token;
  if (t.kind === 'pc' && t.refId && v.pcs[t.refId]) {
    const pc = v.pcs[t.refId]!;
    const rules = rulesetOf(pc);
    const names = new Set([pc.species, ...rules.species.flatMap((s) => [s.name, ...(s.subraces ?? []).map((x) => x.name)])].filter(Boolean).map((n) => n!.toLowerCase()));
    const species = (source: string) => source === 'Species' || names.has(source.toLowerCase());
    // A sheet that says they're raging (Play's rage, where it's kept): Bludgeoning, Piercing and Slashing.
    const raging = Boolean((pc as { raging?: boolean }).raging);
    return mergeDefenses({ ...noDefenses(), resist: [...speciesDefenses(pc.traits, species, pc.lineageId), ...(raging ? rageDefenses() : [])] }, handDefenses(pc.defenses));
  }
  if (anyText(t.defenses)) return handDefenses(t.defenses, 'Set On The Token');
  if (t.kind === 'monster' && t.refId && v.monsters[t.refId]) return statBlockDefenses(v.monsters[t.refId]!.traits);
  return noDefenses();
}

/** What a token's defenses are set from by hand: a party member's sheet, else the token. */
export function setDefenses(view: TokenView, text: DefenseText | null) {
  const t = view.token;
  if (t.kind === 'pc' && t.refId && store().vault.pcs[t.refId]) store().patch('pcs', t.refId, { defenses: text ?? undefined });
  else store().patch('tokens', t.id, { defenses: text });
}
