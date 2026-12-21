import { toast } from 'sonner';
import { live } from '@/lib/model';
import { usePreferences } from '@/stores/preferences';
import { useVault } from '@/stores/vault';
import { useBoardUi } from '@/tabletop/battlemap/ui';
import { stamp } from '../common';
import { usePlayUi } from '../scenes/ui';
import { gmRollsHidden } from '../table/TableLog';
import { prepareLines, type CommandContext } from '../table/run';
import { expandMacro, monsterValues, pcValues, type Values } from './expand';
import type { Macro } from './model';

/**
 * Play → macros: making, changing, reordering and deleting your own, and
 * running one: its questions answered, the character's values put in, every
 * line checked, then sent to the chat (play/table/run). Whose values: the
 * token you've picked on the board (one of yours, or any for the GM), else
 * whose sheet the Sheet shows, else a player's only character.
 */

const store = () => useVault.getState();

/** Your macros in a campaign, in hotbar order. */
export const macrosOf = (macros: Record<string, Macro>, worldId: string, accountId: string) =>
  live(macros)
    .filter((m) => m.worldId === worldId && m.accountId === accountId)
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));

export function createMacro(input: Pick<Macro, 'worldId' | 'accountId' | 'name' | 'text'> & Partial<Macro>): Macro {
  const orders = macrosOf(store().vault.macros, input.worldId, input.accountId).map((m) => m.order);
  const macro: Macro = { ...stamp(), order: orders.length ? Math.max(...orders) + 1 : 0, ...input };
  store().put('macros', macro);
  return macro;
}

export const updateMacro = (id: string, changes: Partial<Macro>) => store().patch('macros', id, changes);

/** A copy, just after it. */
export function duplicateMacro(macro: Macro): Macro {
  const copy = createMacro({ ...macro, name: `${macro.name} (Copy)` });
  placeMacro(copy.id, macrosOf(store().vault.macros, macro.worldId, macro.accountId).find((m) => m.order > macro.order && m.id !== copy.id)?.id ?? null);
  return copy;
}

/** Deletes a macro (it's yours: gone, not to the Trash); returns its undo. */
export function deleteMacro(id: string): () => void {
  const was = store().vault.macros[id];
  store().purge('macros', id);
  return () => was && store().put('macros', was);
}

/** Moves a macro to just before another (null: to the end). */
export function placeMacro(id: string, before: string | null) {
  const moving = store().vault.macros[id];
  if (!moving) return;
  const list = macrosOf(store().vault.macros, moving.worldId, moving.accountId).filter((m) => m.id !== id);
  const at = before ? list.findIndex((m) => m.id === before) : -1;
  list.splice(at < 0 ? list.length : at, 0, moving);
  list.forEach((m, i) => m.order !== i && updateMacro(m.id, { order: i }));
}

/** Whose values a macro reads: the picked token's, else the Sheet's, else (a player) their only character. */
export function macroCharacter(worldId: string, gm: boolean, accountId: string): Values | null {
  const v = store().vault;
  const party = live(v.pcs).filter((p) => p.worldId === worldId && !p.archivedAt && (gm || p.ownerAccountId === accountId));
  for (const id of useBoardUi.getState().selected) {
    const t = v.tokens[id];
    if (!t || t.deletedAt || !t.refId) continue;
    const pc = t.kind === 'pc' ? party.find((p) => p.id === t.refId) : undefined;
    if (pc) return pcValues(pc);
    const m = gm && t.kind === 'monster' ? v.monsters[t.refId] : undefined;
    if (m && !m.deletedAt) return monsterValues(m);
  }
  const who = usePlayUi.getState().sheetWho;
  const picked = who?.startsWith('m:') ? (gm ? v.monsters[who.slice(2)] : undefined) : party.find((p) => p.id === who);
  if (picked && !picked.deletedAt) return 'kind' in picked ? monsterValues(picked) : pcValues(picked);
  if (party.length === 1 || (!gm && party.length)) return pcValues(party[0]!);
  return null;
}

/** Whether a macro can run, before its questions are asked: what's wrong (no character for its @{…}, a name no sheet has), or null. */
export function cantRun(macro: Macro, ctx: Omit<CommandContext, 'hidden' | 'to'>): string | null {
  const lines = expandMacro(macro.text, macroCharacter(ctx.speaker.worldId, ctx.gm, ctx.speaker.accountId));
  return 'error' in lines ? lines.error : null;
}

/** Runs a macro (its questions already answered): every line checked, then sent; or nothing, and why. */
export function runMacro(macro: Macro, ctx: Omit<CommandContext, 'hidden' | 'to'>, answers: Record<string, string> = {}): boolean {
  const lines = expandMacro(macro.text, macroCharacter(ctx.speaker.worldId, ctx.gm, ctx.speaker.accountId), answers);
  if ('error' in lines) {
    toast.error(`${macro.name || 'The macro'} didn’t run`, { description: lines.error });
    return false;
  }
  const prepared = prepareLines(lines.lines, { ...ctx, to: null, hidden: ctx.gm && gmRollsHidden() });
  if ('error' in prepared) {
    toast.error(`${macro.name || 'The macro'} didn’t run`, { description: [prepared.error, prepared.hint].filter(Boolean).join('. ') });
    return false;
  }
  prepared.run();
  if (usePreferences.getState().chatOpensOnRoll) usePlayUi.getState().setLog(true);
  return true;
}
