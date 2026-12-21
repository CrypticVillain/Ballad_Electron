import { ArrowLeftIcon, ArrowRightIcon, CopyIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useDragList } from '@/components/shared/dragList';
import { Hint } from '@/components/shared/Hint';
import { Button } from '@/components/ui/button';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu';
import { cn } from '@/lib/utils';
import { useVault } from '@/stores/vault';
import type { Speaker } from '../table/actions';
import { cantRun, deleteMacro, duplicateMacro, macrosOf, placeMacro, runMacro } from './actions';
import { promptsOf } from './expand';
import { AskDialog, ICONS, MacroDialog, type Editing } from './MacroDialog';
import { MACRO_COLORS, type Macro } from './model';

/**
 * Play → the hotbar, under the board in Play's window: your macros (only
 * yours), each a button; click one, or press its number (1 to 9) when you're
 * not typing, to send its lines to the chat. Drag one onto another to put it
 * there (or right-click: Move Left, Move Right); right-click to edit,
 * duplicate or delete it. New Macro makes one.
 */

/** Whether a key press is someone typing, or in an open dialog or menu (not a macro's number). */
const busy = (e: KeyboardEvent) => {
  const t = e.target;
  if (t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.closest('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]'))) return true;
  return Boolean(document.querySelector('[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"],[role="menu"][data-state="open"]'));
};

export function Hotbar({ speaker, gm, people }: { speaker: Speaker; gm: boolean; people: { accountId: string; name: string; aliases?: string[] }[] }) {
  const all = useVault((s) => s.vault.macros);
  const macros = useMemo(() => macrosOf(all, speaker.worldId, speaker.accountId), [all, speaker.worldId, speaker.accountId]);
  const [editing, setEditing] = useState<Editing>(null);
  const [asking, setAsking] = useState<{ macro: Macro; prompts: { label: string; fallback: string }[] } | null>(null);
  const ctx = useMemo(() => ({ speaker, gm, people }), [speaker, gm, people]);
  const { item, marker } = useDragList('application/x-ballad-macro', (id, before) => placeMacro(id, before));

  const start = (macro: Macro) => {
    const prompts = promptsOf(macro.text);
    if ('error' in prompts) return void toast.error(`${macro.name || 'The macro'} didn’t run`, { description: prompts.error });
    // Nothing to ask about if it can't run anyway (whose @{dex_mod}?).
    const problem = cantRun(macro, ctx);
    if (problem) return void toast.error(`${macro.name || 'The macro'} didn’t run`, { description: problem });
    if (prompts.length) setAsking({ macro, prompts });
    else runMacro(macro, ctx);
  };

  // 1 to 9: the hotbar's macros, when you're not typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || e.defaultPrevented || !/^[1-9]$/.test(e.key) || busy(e)) return;
      const macro = macros[Number(e.key) - 1];
      if (!macro) return;
      e.preventDefault();
      start(macro);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const move = (macro: Macro, by: -1 | 1) => {
    const at = macros.findIndex((m) => m.id === macro.id);
    if (by < 0 && at > 0) placeMacro(macro.id, macros[at - 1]!.id);
    if (by > 0 && at < macros.length - 1) placeMacro(macro.id, macros[at + 2]?.id ?? null);
  };

  return (
    <div role="toolbar" aria-label="Macros" className="flex h-11 shrink-0 items-center gap-1.5 overflow-x-auto border-t bg-sidebar px-3">
      <span className="font-mono text-[10.5px] tracking-[0.1em] text-muted-foreground uppercase">Macros</span>
      {macros.map((m, i) => {
        const { icon: Icon } = ICONS[m.icon ?? 'dice'] ?? ICONS.dice;
        const color = m.color ? MACRO_COLORS[m.color]?.value : undefined;
        return (
          <ContextMenu key={m.id}>
            <ContextMenuTrigger asChild>
              <button
                type="button"
                {...item(m.id)}
                data-macro={m.name}
                aria-label={`${m.name || 'Macro'}${i < 9 ? ` (${i + 1})` : ''}`}
                aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}
                title={m.text}
                onClick={() => start(m)}
                className={cn('flex h-8 max-w-44 shrink-0 items-center gap-1.5 rounded-md border bg-background px-2 text-[12.5px] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', marker(m.id))}
                style={color ? { borderColor: color } : undefined}
              >
                {i < 9 && <span className="font-mono text-[10px] text-muted-foreground">{i + 1}</span>}
                <Icon className="size-3.5 shrink-0" style={color ? { color } : undefined} />
                <span className="truncate">{m.name || 'Macro'}</span>
              </button>
            </ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem onSelect={() => setEditing({ macro: m })}>
                <PencilIcon /> Edit
              </ContextMenuItem>
              <ContextMenuItem onSelect={() => duplicateMacro(m)}>
                <CopyIcon /> Duplicate
              </ContextMenuItem>
              <ContextMenuItem disabled={i === 0} onSelect={() => move(m, -1)}>
                <ArrowLeftIcon /> Move Left
              </ContextMenuItem>
              <ContextMenuItem disabled={i === macros.length - 1} onSelect={() => move(m, 1)}>
                <ArrowRightIcon /> Move Right
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                variant="destructive"
                onSelect={() => {
                  const undo = deleteMacro(m.id);
                  toast('Macro Deleted', { description: m.name, action: { label: 'Undo', onClick: undo } });
                }}
              >
                <Trash2Icon /> Delete
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        );
      })}
      {!macros.length && <span className="text-[12px] text-muted-foreground">Rolls and lines you send often, a click (or a number key) away.</span>}
      <Hint label="New Macro: chat lines on a button">
        <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setEditing({ new: { worldId: speaker.worldId, accountId: speaker.accountId } })}>
          <PlusIcon /> New Macro
        </Button>
      </Hint>
      <MacroDialog editing={editing} onClose={() => setEditing(null)} />
      <AskDialog
        macro={asking?.macro ?? null}
        prompts={asking?.prompts ?? []}
        onClose={() => setAsking(null)}
        onRun={(answers) => {
          const macro = asking?.macro;
          setAsking(null);
          if (macro) runMacro(macro, ctx, answers);
        }}
      />
    </div>
  );
}
