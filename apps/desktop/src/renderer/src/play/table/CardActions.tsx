import { CrosshairIcon, DicesIcon, HeartIcon, SwordIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ABILITY_NAME } from '@/lib/tabletop';
import { cn } from '@/lib/utils';
import { canMove, type BoardAccess, type TokenView } from '@/tabletop/battlemap/tokens/resolve';
import { useBoardUi } from '@/tabletop/battlemap/ui';
import type { CardRoll, RollCard } from '../sheet/rolls';
import type { Speaker } from './actions';
import { applyRoll, mayApply, rollConcentration, rollTargetSave } from './apply';
import { amountFor, attackRollOf, targetHit, type ApplyHow } from './combat';
import type { TableEntry } from './model';
import { automates, type TableRules } from './rules';
import { useTargets, viewOf } from './targets';
import { useFrozen } from './history';
import { useState } from 'react';
import { updateRecord } from '@/lib/actions';
import { useVault } from '@/stores/vault';
import { HitOffers } from './HitOffers';
import { defensesOf } from './defenses';
import { damageTypeOf, defenseCall } from '@/lib/rulesets/defenses';

/**
 * Play → what a card in the chat lets the table do (Table Settings turns
 * each on): its targets (hit or miss, a save to roll for each), Apply on a
 * damage or healing roll, and a concentration save to roll.
 */

export type CardContext = { entry: TableEntry; speaker: Speaker; access: BoardAccess; rules: TableRules };

const HIT_TEXT = { crit: 'Crit', hit: 'Hit', miss: 'Miss' } as const;

/** Who a card was aimed at: an attack's hit or miss against each AC; a save's DC and each target's save (Roll Save for the GM, or a target's own player). */
export function CardTargets({ card, ctx }: { card: RollCard; ctx: CardContext }) {
  const targets = card.targets ?? [];
  if (!targets.length) return null;
  const attack = attackRollOf(card);
  // Table Settings: players see hit or miss, or only the GM does (creatures' AC stays hidden).
  const seesHits = ctx.access.gm || ctx.rules.playersSeeHits;
  return (
    <ul aria-label="Targets" className="flex flex-col gap-1 rounded-md border bg-muted/30 px-2 py-1.5">
      {card.save && (
        <li className="font-mono text-[10.5px] tracking-wide text-muted-foreground uppercase">
          DC {card.save.dc} {ABILITY_NAME[card.save.ability]} Save
        </li>
      )}
      {targets.map((t) => {
        const view = viewOf(t.tokenId);
        // (Online, a player's card says what the GM's computer worked out: a player never has a creature's AC.)
        const result = attack ? targetHit(attack, t) : null;
        const mine = view ? ctx.access.gm || canMove(ctx.access, view) : false;
        return (
          <li key={t.tokenId} data-target={t.name} className="flex items-center gap-1.5 text-[12px]">
            <CrosshairIcon className="size-3 shrink-0 text-destructive" />
            <span className="min-w-0 flex-1 truncate">
              {t.name}
              {seesHits && t.ac !== null && attack && <span className="text-muted-foreground"> · AC {t.ac}</span>}
            </span>
            {seesHits && result && (
              <span data-hit={result} className={cn('rounded px-1.5 font-mono text-[10px] font-bold uppercase', result === 'miss' ? 'bg-muted text-muted-foreground' : 'bg-online/20 text-online')}>
                {HIT_TEXT[result]}
              </span>
            )}
            {card.save &&
              (t.save ? (
                <span data-save={t.save.success ? 'success' : 'failure'} title={t.save.detail} className={cn('rounded px-1.5 font-mono text-[10px] font-bold uppercase', t.save.success ? 'bg-online/20 text-online' : 'bg-destructive/15 text-destructive')}>
                  {t.save.total} · {t.save.success ? 'Saves' : 'Fails'}
                </span>
              ) : mine ? (
                <Button variant="outline" size="xs" className="h-5 px-1.5 text-[10.5px]" aria-label={`Roll ${t.name}'s save`} onClick={() => rollTargetSave(ctx.entry, t.tokenId)}>
                  <DicesIcon /> Roll Save
                </Button>
              ) : (
                <span className="text-[10.5px] text-muted-foreground">to roll</span>
              ))}
          </li>
        );
      })}
    </ul>
  );
}

/** What a hit can do to its targets (Weapon Mastery, Brutal Strike, Repelling Blast): play/table/HitOffers. */
export function MasteryActions({ card, ctx }: { card: RollCard; ctx: CardContext }) {
  return <HitOffers card={card} ctx={ctx} />;
}

/**
 * Mage Armor on a card: the Armor Class it gives the caster, for them to use
 * (only the one who cast it sees the button). Never set by itself: it may be
 * on someone else, and anyone can type an Armor Class on the sheet instead.
 */
export function ArmorAction({ card, ctx }: { card: RollCard; ctx: CardContext }) {
  const armor = card.armor;
  const current = useVault((s) => (armor ? s.vault.pcs[armor.pcId]?.ac : undefined));
  const [used, setUsed] = useState(false);
  if (!armor || current === undefined || ctx.entry.accountId !== ctx.access.accountId) return null;
  const done = used || current === armor.ac;
  return (
    <Button variant="outline" size="xs" className="h-5 self-start px-1.5 text-[10.5px]" disabled={done} onClick={() => {
      updateRecord('pcs', armor.pcId, { ac: armor.ac });
      setUsed(true);
    }}>
      {done ? `Armor Class ${armor.ac}` : `Use As Your Armor Class (${armor.ac})`}
    </Button>
  );
}

/** The tokens Apply would put a roll on: the card's targets, else what's targeted or picked on the board now. */
function useApplyTo(card: RollCard): TokenView[] {
  const targeted = useTargets((s) => s.ids);
  const picked = useBoardUi((s) => s.selected);
  const ids = card.targets?.length ? card.targets.map((t) => t.tokenId) : targeted.length ? targeted : picked;
  return [...new Set(ids)].map(viewOf).filter((v): v is TokenView => Boolean(v));
}

/** Apply, on a damage or healing roll: full, half or double (or half to those that saved) on its targets. */
export function ApplyMenu({ card, roll, index, ctx }: { card: RollCard; roll: CardRoll; index: number; ctx: CardContext }) {
  const all = useApplyTo(card);
  // The GM undid something: nothing goes on the board till they Save or Redo.
  const frozen = useFrozen(ctx.speaker.worldId);
  const to = all.filter((v) => mayApply(ctx.access, v, ctx.speaker.worldId));
  const saved = card.save && card.targets?.some((t) => t.save);
  // What each target's damage defenses make of this roll's type (resistant: half; vulnerable: double; immune: none), with why.
  const type = roll.heal ? null : damageTypeOf(roll.type || roll.label);
  const calls = to.map((v) => ({ v, call: defenseCall(type, defensesOf(v)) }));
  const found = calls.filter((c) => c.call && c.call.how !== 'full');
  // Table Settings → Suggest Damage Defenses When Applying: picked first; off, their defenses are only listed (pick the amount yourself).
  const suggest = automates(ctx.rules, 'autoDefenses');
  const sure = suggest ? found : [];
  const maybe = calls.flatMap((c) => (c.call?.maybe ?? []).map((m) => `${c.v.name}: ${m}`));
  const apply = (how: ApplyHow) => applyRoll(ctx.entry, index, how, to.map((v) => v.token.id), ctx.speaker, ctx.access);
  const targetOf = (v: TokenView) => card.targets?.find((t) => t.tokenId === v.token.id);
  const item = (how: ApplyHow, label: string) => (
    <DropdownMenuItem onSelect={() => apply(how)} disabled={!to.length}>
      {label}
      <span className="ml-auto font-mono text-[11px] text-muted-foreground">{to.length === 1 ? amountFor(roll.total, how, targetOf(to[0]!)) : ''}</span>
    </DropdownMenuItem>
  );
  const HOW_WORD = { none: 'No Damage', half: 'Half Damage', double: 'Double Damage', halfDouble: 'Half, Then Double', full: 'Full Damage' } as const;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="xs" className="h-5 shrink-0 px-1.5 text-[10.5px]" aria-label={`Apply ${roll.label}`} disabled={frozen} title={frozen ? 'The board is frozen: the GM is rewinding' : undefined}>
          {roll.heal ? <HeartIcon /> : <SwordIcon />} Apply
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="text-[11.5px] font-normal text-muted-foreground">
          {to.length ? `To ${to.map((v) => v.name).join(', ')}` : all.length ? 'Not yours to change: only the GM can.' : 'Target tokens (right-click) or pick them on the board first.'}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {roll.heal ? (
          item('heal', `Heal ${roll.total}`)
        ) : (
          <>
            {sure.length > 0 && (
              <>
                {/* Suggested first (and so picked, as the menu opens): as their defenses say. Any other option is still there. */}
                <DropdownMenuItem data-suggested={sure.length === 1 && to.length === 1 ? sure[0]!.call!.how : 'defenses'} onSelect={() => apply('defenses')}>
                  <span className="flex min-w-0 flex-col">
                    <span>Suggested: {to.length === 1 ? HOW_WORD[sure[0]!.call!.how] : 'Each As Their Defenses'}</span>
                    {sure.map(({ v, call }) => (
                      <span key={v.token.id} className="text-[10.5px] text-muted-foreground">
                        {to.length > 1 ? `${v.name}: ` : ''}
                        {call!.reason}
                      </span>
                    ))}
                  </span>
                  <span className="ml-auto self-start font-mono text-[11px] text-muted-foreground">{to.length === 1 ? amountFor(roll.total, 'defenses', targetOf(to[0]!), sure[0]!.call!.how) : ''}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {saved && item('saves', 'Full, Half To Those That Saved')}
            {item('full', `Full Damage (${roll.total})`)}
            {item('half', `Half Damage (${Math.floor(roll.total / 2)})`)}
            {item('double', `Double Damage (${roll.total * 2})`)}
            {item('none', 'No Damage')}
            {!suggest && found.length > 0 && (
              <p aria-label="Their defenses" className="px-2 py-1 text-[10.5px] text-muted-foreground">
                Their defenses: {found.map(({ v, call }) => `${to.length > 1 ? `${v.name}: ` : ''}${call!.reason}`).join('; ')}
              </p>
            )}
            {maybe.length > 0 && <p className="px-2 py-1 text-[10.5px] text-muted-foreground">Might apply: {maybe.join('; ')}</p>}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What's been applied from a card: who took (or got back) how much. */
export function AppliedLine({ card }: { card: RollCard }) {
  if (!card.applied?.length) return null;
  return (
    <span aria-label="Applied" className="text-[11px] text-muted-foreground">
      Applied: {card.applied.map((a, i) => (
        <span key={i} className={a.heal ? 'text-online' : 'text-destructive'}>
          {i > 0 ? ', ' : ''}
          {a.name} {a.heal ? '+' : '−'}
          {a.amount}
        </span>
      ))}
    </span>
  );
}

/** A concentration card: its save to roll (the GM, or the caster's player), or how it went. */
export function ConcentrationCheck({ card, ctx }: { card: RollCard; ctx: CardContext }) {
  const check = card.check;
  if (!check) return null;
  if (check.result)
    return (
      <span data-concentration={check.result.success ? 'kept' : 'lost'} className={cn('text-[12px] font-medium', check.result.success ? 'text-online' : 'text-destructive')}>
        {check.result.success ? `Keeps concentrating on ${check.spell}.` : `Loses concentration: ${check.spell} ends.`}
      </span>
    );
  const view = check.tokenId ? viewOf(check.tokenId) : undefined;
  const mine = ctx.access.gm || (view ? canMove(ctx.access, view) : false);
  return mine ? (
    <Button size="xs" className="self-start" onClick={() => rollConcentration(ctx.entry, ctx.speaker)}>
      <DicesIcon /> Roll Constitution Save
    </Button>
  ) : (
    <span className="text-[12px] text-muted-foreground">Their save is to roll.</span>
  );
}
