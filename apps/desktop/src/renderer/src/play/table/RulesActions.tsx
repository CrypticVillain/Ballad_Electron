import { Undo2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { updateRecord } from '@/lib/actions';
import { applyRefill, undoRefill } from '@/lib/rulesets/initiative';
import { useVault } from '@/stores/vault';
import type { RollCard } from '../sheet/rolls';
import { greatWeaponFighting, markRefill, savageAttacker } from '../sheet/tableRules';
import type { CardContext } from './CardActions';
import { useFrozen } from './history';

/**
 * Play → the buttons a card's rules put under it in the chat (play/sheet/
 * tableRules.ts): an attack's Great Weapon Fighting (done or undone on its
 * damage dice) and Savage Attacker (its dice rolled again); Initiative's
 * refills (lib/rulesets/initiative.ts), each undone, or done if it wasn't.
 * For whoever sent the card, the character's player, and the GM.
 */
export function RulesActions({ card, ctx }: { card: RollCard; ctx: CardContext }) {
  const pc = useVault((s) => (card.refills ? s.vault.pcs[card.refills.pcId] : undefined));
  const frozen = useFrozen(ctx.entry.worldId);
  const f = card.fighting;
  if (!f && !card.refills) return null;
  const mine = ctx.access.gm || ctx.entry.accountId === ctx.access.accountId || (pc?.ownerAccountId !== undefined && pc.ownerAccountId === ctx.access.accountId);
  if (!mine) return null;
  const patch = (next: RollCard) => useVault.getState().patch('tableLog', ctx.entry.id, { card: next });
  const refill = (i: number) => {
    const r = card.refills!.list[i]!;
    if (!pc) return;
    updateRecord('pcs', pc.id, { traits: (r.applied ? undoRefill : applyRefill)(pc.traits ?? [], r) });
    patch(markRefill(card, i, !r.applied));
  };
  return (
    <span className="flex flex-wrap gap-1">
      {f?.gwf && (
        <Button
          variant={f.gwfDone ? 'secondary' : 'outline'}
          size="xs"
          aria-pressed={Boolean(f.gwfDone)}
          disabled={frozen || !card.rolls.some((r) => /Damage/.test(r.label))}
          title={f.gwf === 'srd-5.2' ? 'Great Weapon Fighting: each 1 or 2 on a damage die counts as a 3.' : 'Great Weapon Fighting: each 1 or 2 on a damage die is rolled again, and the new roll used.'}
          onClick={() => patch(greatWeaponFighting(card))}
        >
          {f.gwfDone ? 'Undo Great Weapon Fighting' : 'Great Weapon Fighting'}
        </Button>
      )}
      {f?.savage && !f.savageDone && (
        <Button variant="outline" size="xs" disabled={frozen || !card.rolls.some((r) => /Damage/.test(r.label))} title="Savage Attacker (once a turn): roll the weapon’s damage dice again and use either total." onClick={() => patch(savageAttacker(card))}>
          Savage Attacker
        </Button>
      )}
      {card.refills?.list.map((r, i) => (
        <Button key={`${r.feature}-${i}`} variant="outline" size="xs" disabled={frozen || !pc} title={r.applied ? `Undo ${r.feature}: ${r.resource} as it was` : `${r.feature}: ${r.resource} back`} onClick={() => refill(i)}>
          {r.applied ? (
            <>
              <Undo2Icon /> Undo {r.feature}
            </>
          ) : (
            `Use ${r.feature}`
          )}
        </Button>
      ))}
    </span>
  );
}
