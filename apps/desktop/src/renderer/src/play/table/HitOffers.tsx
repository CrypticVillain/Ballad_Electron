import { MoveRightIcon, SparklesIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { classesOf } from '@/lib/multiclass';
import { rulesetOf } from '@/lib/rulesets';
import { brutalStrikeOffers, fitsSize, masteryOffer, repellingBlast, type Offer } from '@/lib/rulesets/offers';
import { useVault } from '@/stores/vault';
import { addCondition } from '@/tabletop/battlemap/tokens/actions';
import { canMove, type TokenView } from '@/tabletop/battlemap/tokens/resolve';
import type { RollCard } from '../sheet/rolls';
import type { CardContext } from './CardActions';
import { withExtraDamage } from '../sheet/tableRules';
import { applyOffer, endEffect, hitTargets, noteOnCard, pushToken, rollerToken } from './effects';
import { viewOf } from './targets';

/**
 * Play → what a hit can do to each target it hit, on its card in the chat:
 * a mastered weapon's Sap, Slow, Vex and Push, and Topple's Prone on a
 * failed save (2024); a barbarian's Brutal Strike (2024, level 9: Forceful
 * and Hamstring Blow; 13: Staggering and Sundering Blow); Repelling Blast
 * (either ruleset). Offered only on a hit (or where there's no AC to tell).
 * Brutal Strike's extra damage (1d10; 2d10 from 17) is rolled on the card,
 * of the weapon's type, the first time one of its effects is used.
 * What the rules make simply happen (Sap, Slow, Vex; Topple's Prone) the
 * table may have put on by itself (Table Settings → Weapon Mastery On A Hit): it's listed
 * here with End. Everything else is a button: nothing happens till it's
 * clicked, and the table can always do it by hand instead.
 */

const HAS = (pc: { traits?: { name: string; choice?: string }[] } | undefined, name: string) => (pc?.traits ?? []).find((t) => t.name === name);

/** The offers a card's roller has for its hits: their weapon's mastery, their Brutal Strike, their Repelling Blast. */
function offersOf(card: RollCard): Offer[] {
  const v = useVault.getState().vault;
  const pc = card.by?.pcId ? v.pcs[card.by.pcId] : undefined;
  const out: Offer[] = [];
  const mastery = masteryOffer(card.mastery?.property);
  if (mastery) out.push(mastery);
  if (pc) {
    const rules = rulesetOf(pc);
    if (rules.id === 'srd-5.2' && card.kind === 'attack') {
      const level = classesOf(pc).find((c) => rules.classOf(c)?.id === 'barbarian')?.level ?? 0;
      if (HAS(pc, 'Brutal Strike') || level >= 9) out.push(...brutalStrikeOffers(level));
    }
    const repelling = HAS(pc, 'Repelling Blast');
    const cantrip = repelling?.choice || 'Eldritch Blast';
    if (repelling && card.title.toLowerCase() === cantrip.toLowerCase()) out.push(repellingBlast(rules.id));
  }
  return out;
}

const small = 'h-5 px-1.5 text-[10.5px]';

export function HitOffers({ card, ctx }: { card: RollCard; ctx: CardContext }) {
  // Kept current as effects go on and off its targets.
  const tokens = useVault((s) => s.vault.tokens);
  const hits = hitTargets(card);
  const gm = ctx.access.gm;
  const roller = ctx.entry.accountId === ctx.access.accountId;
  const shown = (v: TokenView | undefined): v is TokenView => Boolean(v) && (gm || !v!.token.hidden);
  const applied = (card.effects ?? []).filter((a) => shown(viewOf(a.tokenId)));
  const offers = gm || roller ? offersOf(card) : [];
  // Whose token rolled it (a Tabletop sheet in Play Mode names only its character: their token on the scene).
  const from = card.by?.tokenId ?? (card.by?.pcId ? rollerToken(ctx.entry.worldId, { pcId: card.by.pcId }) : null);
  /** An offer used: its extra damage on the card, once (Brutal Strike's). */
  const extra = (o: Offer) => {
    if (!o.extra) return;
    const now_ = useVault.getState().vault.tableLog[ctx.entry.id]?.card ?? card;
    const next = withExtraDamage(now_, o.extra);
    if (next !== now_) useVault.getState().patch('tableLog', ctx.entry.id, { card: next });
  };
  const causer = { tokenId: from };

  // Topple: a target it hit that failed its save, knocked Prone (unless it is already).
  const topple =
    card.mastery?.property === 'Topple'
      ? (card.targets ?? [])
          .filter((t) => t.save && !t.save.success && hits.some((h) => h.tokenId === t.tokenId))
          .map((t) => viewOf(t.tokenId))
          .filter((v): v is TokenView => shown(v) && (gm || canMove(ctx.access, v)))
      : [];

  const rows = hits
    .map((h) => ({ h, view: viewOf(h.tokenId) }))
    .filter((x): x is { h: (typeof hits)[number]; view: TokenView } => shown(x.view))
    .map(({ h, view }) => {
      const buttons = offers.filter((o) => fitsSize(o, view.token.size)).flatMap((o) => {
        if (o.push) {
          if (!from) return [];
          return [
            <Button key={o.name} variant="outline" size="xs" className={small} aria-label={`${o.name}: push ${view.name} ${o.push} ft`} title={o.extra ? `${o.text} With ${o.extra.dice} extra damage.` : o.text} onClick={() => {
              extra(o);
              pushToken(view.token.id, from, o.push!, o.name);
            }}>
              <MoveRightIcon /> {o.name === 'Push' ? `Push ${o.push} ft` : `${o.name} (${o.push} ft)`}
            </Button>,
          ];
        }
        // Already on it from this card: listed below, with End.
        const on = applied.some((a) => a.tokenId === view.token.id && a.name === o.effects[0]?.name && tokens[a.tokenId]?.effects?.some((e) => e.id === a.effectId));
        if (on) return [];
        return [
          <Button
            key={o.name}
            variant="outline"
            size="xs"
            className={small}
            aria-label={`Put ${o.name} on ${view.name}`}
            title={o.extra ? `${o.text} With ${o.extra.dice} extra damage.` : o.text}
            onClick={() => {
              extra(o);
              const made = applyOffer(o, view.token.id, causer, ctx.speaker);
              noteOnCard(ctx.entry, made.map((e) => ({ tokenId: view.token.id, effectId: e.id, name: e.name })));
            }}
          >
            <SparklesIcon /> {o.name}
          </Button>,
        ];
      });
      return buttons.length ? { view, known: h.known, buttons } : null;
    })
    .filter((r): r is NonNullable<typeof r> => Boolean(r));

  if (!rows.length && !applied.length && !topple.length) return null;
  return (
    <div aria-label="What the hit does" className="flex flex-col gap-1">
      {topple.length > 0 && (
        <span className="flex flex-wrap gap-1">
          {topple.map((v) => (
            <Button key={v.token.id} variant="outline" size="xs" className={small} disabled={v.conditions.includes('Prone')} onClick={() => addCondition(v.token, 'Prone')}>
              {v.conditions.includes('Prone') ? `${v.name} Is Prone` : `Knock ${v.name} Prone`}
            </Button>
          ))}
        </span>
      )}
      {rows.map(({ view, known, buttons }) => (
        <span key={view.token.id} data-offers={view.name} className="flex flex-wrap items-center gap-1 text-[11px]">
          <span className="text-muted-foreground">
            {view.name}
            {known ? '' : ' (if it hit)'}:
          </span>
          {buttons}
        </span>
      ))}
      {applied.map((a) => {
        const view = viewOf(a.tokenId);
        const still = tokens[a.tokenId]?.effects?.some((e) => e.id === a.effectId);
        return (
          <span key={a.effectId} data-applied-effect={a.name} className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <SparklesIcon className="size-3 text-amber-600" />
            <span className="min-w-0 flex-1 truncate">
              {a.name} on {view?.name ?? 'a token'}
              {still ? '' : ' (ended)'}
            </span>
            {still && (gm || roller || (view && canMove(ctx.access, view))) && (
              <Button variant="ghost" size="xs" className={small} aria-label={`End ${a.name} on ${view?.name ?? 'it'}`} onClick={() => endEffect(a.tokenId, a.effectId)}>
                <XIcon /> End
              </Button>
            )}
          </span>
        );
      })}
    </div>
  );
}
