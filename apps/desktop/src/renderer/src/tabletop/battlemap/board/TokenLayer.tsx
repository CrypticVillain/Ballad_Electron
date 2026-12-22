import { CrosshairIcon, EyeOffIcon, SkullIcon, SparklesIcon } from 'lucide-react';
import { DazedIcon } from '@/components/shared/icons';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { mediaSrc } from '@/components/shared/Portrait';
import { useCampaignRuleset } from '@/lib/rulesets/hooks';
import { initials } from '@/lib/text';
import { cn } from '@/lib/utils';
import type { Point } from '../geometry/grid';
import { tokenWidth } from '../geometry/tokens';
import type { GridSettings } from '../model';
import { hpState, KIND_TONE, type TokenView } from '../tokens/resolve';

/**
 * Tabletop → Battle maps: the tokens, drawn on the scene (they zoom with the map).
 * Each is a round picture (or initials) in its kind's color, a hit point bar
 * above when it has them, its conditions as markers, its timed effects (Play:
 * a marker with their count, hover for each and when it ends), its name below; a
 * hidden one is faded with a dashed ring, a selected one ringed. Auras are
 * drawn first, under every token. Names, bars and markers are sized against
 * the zoom so they read the same at any zoom.
 */

const BAR: Record<ReturnType<typeof hpState>, string> = { fine: 'bg-online', hurt: 'bg-amber-500', bloodied: 'bg-destructive', down: 'bg-zinc-500' };

export function TokenLayer({
  views,
  grid,
  zoom,
  rotation = 0,
  selected,
  moving,
  onPointerDown,
  active,
  targeted,
  onTarget,
  effects,
}: {
  /** Play: a token's timed effects this viewer sees (none the GM hid, for a player), each with when it ends. */
  effects?: (view: TokenView) => { id: string; name: string; ends: string }[];
  /** The tokens this viewer targets (Play): a crosshair ring. */
  targeted?: Set<string>;
  /** A right-click targets a token, or stops (Play, with targeting on). */
  onTarget?: (id: string) => void;
  /** Whose turn it is (Play's initiative): a ring of its own. */
  active?: string;
  views: TokenView[];
  grid: GridSettings;
  zoom: number;
  /** The view's turn: tokens turn back so they stay upright. */
  rotation?: number;
  selected: Set<string>;
  /** Where tokens being dragged are now (not yet saved). */
  moving: Map<string, Point>;
  onPointerDown: (e: ReactPointerEvent, id: string) => void;
}) {
  const { conditionText } = useCampaignRuleset();
  const k = 1 / zoom;
  const at = (v: TokenView) => moving.get(v.token.id) ?? v.token;
  return (
    <>
      {views.map((v) => {
        const { radius, color } = v.token.aura;
        if (!radius) return null;
        const p = at(v);
        const r = tokenWidth(grid, v.token.size) / 2 + (radius / grid.distance) * grid.size;
        return <div key={`aura-${v.token.id}`} aria-hidden className="pointer-events-none absolute rounded-full" style={{ left: p.x - r, top: p.y - r, width: r * 2, height: r * 2, background: `${color}26`, border: `${2 * k}px solid ${color}aa` }} />;
      })}
      {views.map((v) => {
        const t = v.token;
        const p = at(v);
        const w = tokenWidth(grid, t.size);
        const on = selected.has(t.id);
        const ring = KIND_TONE[t.kind];
        const aimed = targeted?.has(t.id) ?? false;
        const badges = effects?.(v) ?? [];
        const label = `${v.name}${badges.length ? `, effects: ${badges.map((b) => b.name).join(', ')}` : ''}${v.hp ? `, ${v.hp.current} of ${v.hp.max} hit points` : ''}${v.conditions.length ? `, ${v.conditions.map((c) => (c === 'Exhaustion' ? `Exhaustion ${v.exhaustion}` : c)).join(', ')}` : ''}${v.concentrating ? `, concentrating on ${v.concentrating}` : ''}${t.fate ? `, ${t.fate === 'dead' ? 'dead' : 'down'}` : ''}${t.hidden ? ', hidden' : ''}${aimed ? ', targeted' : ''}`;
        return (
          <div
            key={t.id}
            role="button"
            aria-label={label}
            aria-pressed={on}
            data-token={t.id}
            onPointerDown={(e) => onPointerDown(e, t.id)}
            onContextMenu={
              onTarget
                ? (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onTarget(t.id);
                  }
                : undefined
            }
            data-targeted={aimed ? '' : undefined}
            className="absolute"
            style={{ left: p.x - w / 2, top: p.y - w / 2, width: w, height: w, cursor: 'move', transform: rotation ? `rotate(${-rotation}deg)` : undefined }}
          >
            {active === t.id && <div aria-hidden data-turn className="absolute animate-pulse rounded-full" style={{ inset: -9 * k, border: `${3 * k}px dashed #facc15`, boxShadow: `0 0 ${14 * k}px #facc15` }} />}
            {on && <div aria-hidden className="absolute rounded-full" style={{ inset: -4 * k, border: `${3 * k}px solid var(--primary)`, boxShadow: `0 0 ${10 * k}px var(--primary)` }} />}
            {aimed && (
              <div aria-hidden className="pointer-events-none absolute rounded-full" style={{ inset: -6 * k, border: `${2.5 * k}px dashed var(--destructive)` }}>
                <CrosshairIcon className="absolute text-destructive drop-shadow" style={{ width: 18 * k, height: 18 * k, right: -6 * k, top: -6 * k }} />
              </div>
            )}
            <div
              data-fate={t.fate ?? undefined}
              className={cn('relative size-full overflow-hidden rounded-full bg-zinc-800 shadow-md', t.hidden && 'opacity-50', t.fate && 'opacity-45 grayscale')}
              style={{ border: `${Math.max(2, w * 0.05)}px ${t.hidden ? 'dashed' : 'solid'} ${ring}` }}
            >
              {v.image ? (
                <img src={mediaSrc(v.image)} alt="" draggable={false} className="pointer-events-none size-full object-cover" />
              ) : (
                <span className="flex size-full items-center justify-center font-bold text-white select-none" style={{ fontSize: w * 0.36 }}>
                  {initials(v.name)}
                </span>
              )}
              {v.hp && v.hp.current <= 0 && <span aria-hidden className="absolute inset-0 bg-black/55" />}
            </div>
            {v.hp && v.hp.max > 0 && (
              <div aria-hidden className="absolute left-1/2 -translate-x-1/2 overflow-hidden rounded-full bg-black/60" style={{ top: -9 * k, width: Math.max(w, 40 * k), height: 5 * k }}>
                <div className={cn('h-full', BAR[hpState(v.hp)])} style={{ width: `${Math.max(0, Math.min(1, v.hp.current / v.hp.max)) * 100}%` }} />
              </div>
            )}
            {v.conditions.length > 0 && (
              <div className="absolute flex flex-wrap justify-end" style={{ right: -4 * k, bottom: -4 * k, gap: 2 * k, maxWidth: w }}>
                {v.conditions.slice(0, 4).map((c) => (
                  <span key={c} title={`${c}${c === 'Exhaustion' ? ` ${v.exhaustion}` : ''}: ${conditionText[c] ?? ''}`} className="flex items-center justify-center rounded-full bg-amber-400 font-bold text-black shadow" style={{ width: 16 * k, height: 16 * k, fontSize: 9 * k }}>
                    {c === 'Exhaustion' ? `E${v.exhaustion}` : c.slice(0, 2)}
                  </span>
                ))}
                {v.conditions.length > 4 && (
                  <span className="flex items-center justify-center rounded-full bg-amber-400 font-bold text-black" style={{ width: 16 * k, height: 16 * k, fontSize: 9 * k }}>
                    +{v.conditions.length - 4}
                  </span>
                )}
              </div>
            )}
            {/* Its fate, as the GM told the table: beside it on the right, clear of its picture. */}
            {t.fate && (
              <span
                title={t.fate === 'dead' ? 'Dead' : 'Down'}
                className={cn('absolute flex items-center justify-center rounded-full text-white shadow ring-2 ring-black/40', t.fate === 'dead' ? 'bg-zinc-900' : 'bg-amber-600')}
                style={{ left: w - 4 * k, top: w / 2 - 11 * k, width: 22 * k, height: 22 * k }}
              >
                {t.fate === 'dead' ? <SkullIcon style={{ width: 14 * k, height: 14 * k }} /> : <DazedIcon style={{ width: 14 * k, height: 14 * k }} />}
              </span>
            )}
            {badges.length > 0 && (
              <span
                data-effects={badges.length}
                title={badges.map((b) => `${b.name}: ${b.ends}`).join('\n')}
                className="absolute flex items-center justify-center rounded-full bg-violet-600 font-bold text-white shadow"
                style={{ right: w - 4 * k, top: w / 2 - 8 * k, height: 16 * k, minWidth: 16 * k, gap: 1 * k, padding: `0 ${3 * k}px`, fontSize: 9 * k }}
              >
                <SparklesIcon style={{ width: 9 * k, height: 9 * k }} />
                {badges.length}
              </span>
            )}
            {v.concentrating && (
              <span title={`Concentrating on ${v.concentrating}`} className="absolute flex items-center justify-center rounded-full bg-sky-500 font-bold text-white shadow" style={{ left: -4 * k, bottom: -4 * k, width: 16 * k, height: 16 * k, fontSize: 9 * k }}>
                C
              </span>
            )}
            {t.hidden && (
              <span aria-hidden className="absolute flex items-center justify-center rounded-full bg-black/70 text-white" style={{ left: -4 * k, top: -4 * k, width: 18 * k, height: 18 * k }}>
                <EyeOffIcon style={{ width: 11 * k, height: 11 * k }} />
              </span>
            )}
            <span
              aria-hidden
              className={cn('pointer-events-none absolute left-1/2 -translate-x-1/2 truncate rounded-full bg-black/65 text-center font-medium whitespace-nowrap text-white', v.missing && 'line-through')}
              style={{ top: w + 3 * k, fontSize: 11 * k, padding: `${1 * k}px ${6 * k}px`, maxWidth: Math.max(w * 2, 140 * k) }}
            >
              {v.name}
            </span>
          </div>
        );
      })}
    </>
  );
}
