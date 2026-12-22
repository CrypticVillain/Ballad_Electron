import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, SquareIcon, SwordsIcon, UserPlusIcon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { rulesetOf } from '@/lib/rulesets';
import { cn } from '@/lib/utils';
import { useVault } from '@/stores/vault';
import { useBoardUi } from '@/tabletop/battlemap/ui';
import type { TokenView } from '@/tabletop/battlemap/tokens/resolve';
import type { PlayScene } from '../scenes/model';
import { endCombat, endTurn, joinCombat, leaveCombat, setCombat, setSurprised as setSurprisedNow, startCombat, type Speaker } from './actions';
import { activeToken, ordered, stepTurn } from './logic';
import { useFrozen } from './history';
import { automates, tableRules } from './rules';
import { passTurn } from './surprise';

/**
 * A scene's turn order, over the board's corner: the round, everyone in the
 * fight highest initiative first, whose turn it is (their token ringed on
 * the board). The GM starts the fight (everyone on the scene rolls), steps
 * through turns, changes an initiative, adds the picked tokens or takes one
 * out, and ends it; the players see it (but not the hidden tokens), and on
 * their own turn (a token of theirs is up) End Turn passes it on.
 */
export function TurnOrder({ scene, views, gm, speaker }: { scene: PlayScene; views: TokenView[]; gm: boolean; speaker: Speaker }) {
  const [open, setOpen] = useState(true);
  // Start Combat with some surprised: who (play/table/surprise.ts).
  const [surprise, setSurprise] = useState(false);
  const [surprised, setSurprised] = useState<string[]>([]);
  const world = useVault((s) => s.vault.worlds[scene.worldId]);
  const rules = rulesetOf(world ?? null);
  // Table Settings → Surprise At Start Of Combat: the mark cleared as their first turn ends.
  const auto = automates(tableRules(world), 'autoSurprise');
  const selected = useBoardUi((s) => s.selected);
  // The GM undid something: the fight waits till they Save or Redo.
  const frozen = useFrozen(scene.worldId);
  const order = scene.combat;
  const byId = new Map(views.map((v) => [v.token.id, v]));
  if (!order) {
    if (!gm || !views.length) return null;
    if (surprise)
      return (
        <section aria-label="Who is surprised" className="flex min-h-0 w-60 max-w-full flex-col gap-1.5 rounded-xl border bg-background/95 p-2 shadow-md backdrop-blur">
          <span className="text-[12.5px] font-semibold">Who’s Surprised?</span>
          <span className="text-[11px] text-muted-foreground">{rules.play.surprise.text}</span>
          <ul className="flex max-h-[min(240px,40vh)] min-h-0 flex-col overflow-y-auto">
            {views.map((v) => (
              <li key={v.token.id}>
                <label className={cn('flex items-center gap-2 rounded px-1 py-0.5 text-[12.5px] hover:bg-muted', v.token.hidden && 'opacity-60')}>
                  <Checkbox checked={surprised.includes(v.token.id)} onCheckedChange={(on) => setSurprised(on === true ? [...surprised, v.token.id] : surprised.filter((id) => id !== v.token.id))} aria-label={`${v.name} is surprised`} />
                  <span className="min-w-0 flex-1 truncate">{v.name}</span>
                </label>
              </li>
            ))}
          </ul>
          <span className="flex gap-1.5">
            <Button size="xs" className="flex-1" disabled={frozen} onClick={() => (startCombat(scene, views, speaker, surprised), setSurprise(false), setSurprised([]))}>
              <SwordsIcon /> Start Combat
            </Button>
            <Button size="xs" variant="ghost" onClick={() => (setSurprise(false), setSurprised([]))}>
              Cancel
            </Button>
          </span>
        </section>
      );
    return (
      <span className="flex flex-wrap items-center justify-end gap-1">
        <Button size="sm" variant="outline" disabled={frozen} className="rounded-full bg-background/95 shadow-md backdrop-blur" onClick={() => startCombat(scene, views, speaker)}>
          <SwordsIcon /> Start Combat
        </Button>
        <Button size="sm" variant="outline" disabled={frozen} title="Start combat with some combatants surprised" className="rounded-full bg-background/95 shadow-md backdrop-blur" onClick={() => setSurprise(true)}>
          Surprise…
        </Button>
      </span>
    );
  }
  const active = activeToken(order);
  const up = active ? byId.get(active) : undefined;
  const myTurn = !gm && !!up && up.assignees.includes(speaker.accountId);
  const rows = ordered(order).filter((e) => byId.has(e.tokenId) && (gm || !byId.get(e.tokenId)!.token.hidden));
  const picked = selected.filter((id) => byId.has(id) && !order.entries.some((e) => e.tokenId === id));
  const setInitiative = (tokenId: string, initiative: number | null) => {
    // Keep the turn on whoever's turn it is.
    const entries = order.entries.map((e) => (e.tokenId === tokenId ? { ...e, initiative } : e));
    const turn = Math.max(0, ordered({ ...order, entries }).findIndex((e) => e.tokenId === active));
    setCombat(scene, { ...order, entries, turn });
  };
  return (
    // (Its slot on the board sets how tall it may be: the list scrolls rather than run off the board.)
    <section aria-label="Turn order" className="flex min-h-0 w-60 max-w-full flex-col rounded-xl border bg-background/95 shadow-md backdrop-blur">
      <header className="flex shrink-0 items-center gap-1 px-2 py-1.5">
        <button type="button" aria-label={open ? 'Fold the turn order' : 'Unfold the turn order'} aria-expanded={open} onClick={() => setOpen(!open)} className="rounded p-0.5 text-muted-foreground hover:text-foreground">
          <ChevronDownIcon className={cn('size-4 transition-transform', !open && '-rotate-90')} />
        </button>
        <span className="font-mono text-[11px] tracking-[0.08em] uppercase">
          Round <b className="font-display text-base font-black">{order.round}</b>
        </span>
        <span className="flex-1" />
        {gm && (
          <>
            <Button variant="ghost" size="icon-xs" aria-label="Previous turn" disabled={frozen} onClick={() => setCombat(scene, stepTurn(order, -1))}>
              <ChevronLeftIcon />
            </Button>
            <Button size="xs" disabled={frozen} onClick={() => setCombat(scene, passTurn(order, auto))}>
              Next <ChevronRightIcon />
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="End combat" title="End Combat" disabled={frozen} onClick={() => endCombat(scene, speaker)}>
              <SquareIcon />
            </Button>
          </>
        )}
        {myTurn && (
          <Button size="xs" disabled={frozen} onClick={() => endTurn(scene, up.name, speaker)}>
            End Turn <ChevronRightIcon />
          </Button>
        )}
      </header>
      {open && (
        <ol className="flex max-h-[min(360px,50vh)] min-h-0 flex-col overflow-y-auto border-t p-1">
          {rows.map((e) => {
            const v = byId.get(e.tokenId)!;
            const now = e.tokenId === active;
            return (
              <li key={e.tokenId} aria-current={now ? 'true' : undefined} className={cn('group flex items-center gap-2 rounded-md px-1.5 py-1 text-[13px]', now && 'bg-amber-400/20 font-semibold', v.token.hidden && 'opacity-60')}>
                {gm ? (
                  <input
                    aria-label={`${v.name}'s initiative`}
                    inputMode="numeric"
                    value={e.initiative ?? ''}
                    placeholder="–"
                    onChange={(ev) => {
                      const n = Number.parseInt(ev.target.value, 10);
                      setInitiative(e.tokenId, Number.isFinite(n) ? n : null);
                    }}
                    className="h-6 w-8 shrink-0 rounded border bg-background text-center font-mono text-[12px] outline-none focus:border-ring"
                  />
                ) : (
                  <span className="w-8 shrink-0 text-center font-mono text-[12px] text-muted-foreground">{e.initiative ?? '–'}</span>
                )}
                <span className="min-w-0 flex-1 truncate">{v.name}</span>
                {e.surprised &&
                  (gm ? (
                    <button type="button" aria-label={`${v.name} is no longer surprised`} title={`Surprised: ${rules.play.surprise.text} Click when it’s over.`} onClick={() => setSurprisedNow(scene, e.tokenId, false)} className="rounded bg-amber-500/20 px-1 font-mono text-[10px] text-amber-700 uppercase hover:bg-amber-500/30 dark:text-amber-300">
                      Surprised
                    </button>
                  ) : (
                    <span title={rules.play.surprise.text} className="rounded bg-amber-500/20 px-1 font-mono text-[10px] text-amber-700 uppercase dark:text-amber-300">
                      Surprised
                    </span>
                  ))}
                {v.hp && v.hp.current <= 0 && <span className="font-mono text-[10px] text-muted-foreground uppercase">Down</span>}
                {gm && (
                  <button type="button" aria-label={`Take ${v.name} out of the fight`} onClick={() => leaveCombat(scene, [e.tokenId])} className="invisible rounded p-0.5 text-muted-foreground group-hover:visible hover:text-foreground">
                    <XIcon className="size-3.5" />
                  </button>
                )}
              </li>
            );
          })}
          {gm && picked.length > 0 && (
            <li className="p-1">
              <Button variant="outline" size="xs" className="w-full" onClick={() => joinCombat(scene, picked.map((id) => byId.get(id)!), speaker)}>
                <UserPlusIcon /> Add {picked.length === 1 ? byId.get(picked[0]!)!.name : `The ${picked.length} Picked`}
              </Button>
            </li>
          )}
        </ol>
      )}
    </section>
  );
}
