import { DicesIcon, EyeIcon, FlameIcon, FootprintsIcon, HeartIcon, MessageCircleIcon, ShieldIcon, SkullIcon, SparklesIcon, SwordIcon, TablePropertiesIcon, Trash2Icon, ZapIcon, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AREA, Field, FIELD } from '@/components/shared/Field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { createMacro, deleteMacro, updateMacro } from './actions';
import { checkMacro, promptsOf } from './expand';
import { MACRO_COLORS, MACRO_ICONS, type Macro, type MacroColor, type MacroIcon } from './model';

/**
 * Play → a macro's editor (the hotbar's New Macro, or Edit on one): its name,
 * its lines, an icon and a color for its button, and what each line can say.
 */

export const ICONS: Record<MacroIcon, { icon: LucideIcon; label: string }> = {
  dice: { icon: DicesIcon, label: 'Dice' },
  sword: { icon: SwordIcon, label: 'Sword' },
  shield: { icon: ShieldIcon, label: 'Shield' },
  sparkles: { icon: SparklesIcon, label: 'Magic' },
  flame: { icon: FlameIcon, label: 'Flame' },
  heart: { icon: HeartIcon, label: 'Heart' },
  skull: { icon: SkullIcon, label: 'Skull' },
  eye: { icon: EyeIcon, label: 'Eye' },
  footprints: { icon: FootprintsIcon, label: 'Footprints' },
  message: { icon: MessageCircleIcon, label: 'Speech' },
  zap: { icon: ZapIcon, label: 'Lightning' },
  table: { icon: TablePropertiesIcon, label: 'Table' },
};

/** The macro being edited (null: closed; `new`: a new one, for this campaign and account). */
export type Editing = { macro: Macro } | { new: { worldId: string; accountId: string } } | null;

export function MacroDialog({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const macro = editing && 'macro' in editing ? editing.macro : null;
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [icon, setIcon] = useState<MacroIcon | undefined>();
  const [color, setColor] = useState<MacroColor | undefined>();
  useEffect(() => {
    if (!editing) return;
    setName(macro?.name ?? '');
    setText(macro?.text ?? '');
    setIcon(macro?.icon ?? 'dice');
    setColor(macro?.color);
    // Only as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);
  const problem = text.trim() ? checkMacro(text) : null;
  const asks = promptsOf(text);
  const save = () => {
    const fields = { name: name.trim() || 'Macro', text: text.trim(), icon, color };
    if (macro) updateMacro(macro.id, fields);
    else if (editing && 'new' in editing) createMacro({ ...editing.new, ...fields });
    onClose();
  };
  const remove = () => {
    if (!macro) return;
    const undo = deleteMacro(macro.id);
    onClose();
    toast('Macro Deleted', { description: macro.name, action: { label: 'Undo', onClick: undo } });
  };
  return (
    <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[calc(100vh-64px)] flex-col sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl font-black uppercase">{macro ? 'Edit Macro' : 'New Macro'}</DialogTitle>
          <DialogDescription>Chat lines you send often, on a button under the board (and its number key). Only you have it.</DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-col gap-4 overflow-y-auto"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) save();
          }}
        >
          <Field label="Name">
            <Input value={name} maxLength={40} placeholder="Sneak Attack" onChange={(e) => setName(e.target.value)} className={FIELD} />
          </Field>
          <Field label="Lines (each one is sent to the chat)">
            <Textarea
              value={text}
              rows={4}
              placeholder={'/r 1d20+@{dex_mod}+@{prof} Shortbow\n/r 1d6+@{dex_mod}+?{Extra damage|0} Damage'}
              onChange={(e) => setText(e.target.value)}
              aria-invalid={Boolean(problem) || undefined}
              className={cn(AREA, 'font-mono text-[12.5px]')}
            />
          </Field>
          {problem ? (
            <p role="alert" className="-mt-2 text-[12.5px] text-destructive">
              {problem}
            </p>
          ) : (
            !('error' in asks) &&
            asks.length > 0 && <p className="-mt-2 text-[12.5px] text-muted-foreground">It asks: {asks.map((a) => `${a.label}${a.fallback ? ` (${a.fallback} if left empty)` : ''}`).join(', ')}.</p>
          )}
          <div role="radiogroup" aria-label="Icon" className="flex flex-wrap gap-1">
            {MACRO_ICONS.map((k) => {
              const { icon: Icon, label } = ICONS[k];
              return (
                <button key={k} type="button" role="radio" aria-checked={icon === k} aria-label={label} title={label} onClick={() => setIcon(k)} className={cn('flex size-8 items-center justify-center rounded-md border text-muted-foreground hover:text-foreground', icon === k && 'border-primary bg-primary/10 text-foreground')}>
                  <Icon className="size-4" />
                </button>
              );
            })}
          </div>
          <div role="radiogroup" aria-label="Color" className="flex flex-wrap items-center gap-1.5">
            <button type="button" role="radio" aria-checked={!color} onClick={() => setColor(undefined)} className={cn('h-7 rounded-full border px-2.5 text-[12px] text-muted-foreground', !color && 'border-primary text-foreground')}>
              None
            </button>
            {Object.entries(MACRO_COLORS).map(([k, c]) => (
              <button key={k} type="button" role="radio" aria-checked={color === k} aria-label={c.label} title={c.label} onClick={() => setColor(k)} className={cn('size-7 rounded-full border-2 border-transparent', color === k && 'border-foreground')}>
                <span className="block size-full rounded-full border-2 border-background" style={{ background: c.value }} />
              </button>
            ))}
          </div>
          <details className="rounded-lg border px-3 py-2 text-[12.5px] text-muted-foreground">
            <summary className="cursor-pointer text-foreground">What a line can say</summary>
            <ul className="mt-2 flex list-disc flex-col gap-1 pl-4">
              <li>Anything the chat takes: <code>/r 2d6+3 Damage</code>, <code>/gr 1d20</code>, <code>/w gm …</code>, <code>/em …</code>, <code>/table Rumors</code> (the GM’s), or words.</li>
              <li>
                A value from the character’s sheet: <code>@{'{str_mod}'}</code>, <code>@{'{dex_save}'}</code>, <code>@{'{prof}'}</code>, <code>@{'{perception}'}</code>, <code>@{'{ac}'}</code>, <code>@{'{level}'}</code>, <code>@{'{spell_attack}'}</code>. Whose: the token you’ve picked, else the Sheet’s.
              </li>
              <li>
                A question as it runs: <code>?{'{Bonus|0}'}</code> (0 if you leave it empty).
              </li>
            </ul>
          </details>
          <DialogFooter className="items-center">
            {macro && (
              <Button type="button" variant="ghost" size="sm" onClick={remove} className="mr-auto text-destructive hover:text-destructive">
                <Trash2Icon /> Delete Macro
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!text.trim()}>
              {macro ? 'Save' : 'Add Macro'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A macro's questions, asked as it runs: each answer, or its fallback when left empty. */
export function AskDialog({ macro, prompts, onRun, onClose }: { macro: Macro | null; prompts: { label: string; fallback: string }[]; onRun: (answers: Record<string, string>) => void; onClose: () => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  useEffect(() => setAnswers({}), [macro]);
  return (
    <Dialog open={Boolean(macro)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle>{macro?.name || 'Macro'}</DialogTitle>
          <DialogDescription>Left empty, each takes what’s in it now.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            onRun(answers);
          }}
        >
          {prompts.map((p, i) => (
            <Field key={p.label} label={p.label}>
              <Input autoFocus={i === 0} value={answers[p.label] ?? ''} placeholder={p.fallback} onChange={(e) => setAnswers((a) => ({ ...a, [p.label]: e.target.value }))} className={FIELD} />
            </Field>
          ))}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Run</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
