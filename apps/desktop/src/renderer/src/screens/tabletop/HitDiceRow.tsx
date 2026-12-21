import { HeartIcon, PlusIcon } from 'lucide-react';
import { rollAndShow } from '@/components/tabletop/rolling';
import { Hint } from '@/components/shared/Hint';
import { Button } from '@/components/ui/button';
import { updateRecord } from '@/lib/actions';
import { hitDice, isMulticlass, setHitDiceUsed } from '@/lib/multiclass';
import { heal, modifier, signed } from '@/lib/tabletop';
import type { PlayerCharacter } from '@/lib/model';
import { hitDieCard } from '@/play/sheet/cards';
import { usePlayMode } from '@/play/sheet/playMode';

/**
 * A multiclass character's hit dice, a pool for each size: how many are
 * left, a button to spend one (rolled, plus CON, and healed; at the table in
 * Play Mode), and one to take a die back. Nothing for a character of one class.
 */
export function HitDiceRow({ pc }: { pc: PlayerCharacter }) {
  const play = usePlayMode();
  if (!isMulticlass(pc)) return null;
  const spend = (die: number, used: number) => {
    if (play) return play.send(hitDieCard(pc, undefined, die));
    const con = modifier(pc.abilities.con);
    const r = rollAndShow(`1d${die}${con ? signed(con) : ''}`, `${pc.name || 'Character'} · Hit Die`);
    if (!r) return;
    const hp = heal(pc.hp, r.total);
    updateRecord('pcs', pc.id, { hp, hitDiceUsed: setHitDiceUsed(pc, die, used + 1), ...(pc.hp.current === 0 && hp.current > 0 ? { deathSaves: { successes: 0, failures: 0 } } : {}) });
  };
  return (
    <div role="group" aria-label="Hit dice" className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t pt-2">
      <span className="label text-[9.5px]">Hit Dice</span>
      {hitDice(pc).map(({ die, max, used }) => (
        <span key={die} className="flex items-center gap-1.5">
          <span className="font-mono text-[12px] tabular-nums" aria-label={`d${die} hit dice left`}>
            {max - used}/{max}
          </span>
          <Hint label={`Spend one on a short rest: 1d${die} plus Constitution, healed`}>
            <Button variant="outline" size="xs" aria-label={`Spend a d${die} hit die`} disabled={used >= max} onClick={() => spend(die, used)}>
              <HeartIcon /> d{die}
            </Button>
          </Hint>
          {used > 0 && (
            <Hint label={`Take a d${die} back (a long rest gives back half of all of them)`}>
              <Button variant="ghost" size="icon-xs" aria-label={`Take a d${die} hit die back`} onClick={() => updateRecord('pcs', pc.id, { hitDiceUsed: setHitDiceUsed(pc, die, used - 1) })}>
                <PlusIcon />
              </Button>
            </Hint>
          )}
        </span>
      ))}
    </div>
  );
}
