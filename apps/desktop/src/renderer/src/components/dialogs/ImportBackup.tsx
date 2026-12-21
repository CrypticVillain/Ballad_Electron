import { useNavigate } from '@tanstack/react-router';
import { CircleAlertIcon, FileUpIcon, ImagesIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Label } from '@/components/shared/bits';
import { FIELD } from '@/components/shared/Field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { trash, trashWorld } from '@/lib/actions';
import { addWorlds, readBackup, type ReadBackup } from '@/lib/backup/backup';
import { live, type Vault } from '@/lib/model';
import { SECTION_INFO } from '@/lib/sections';
import { cn } from '@/lib/utils';
import { useUi } from '@/stores/ui';
import { useVault } from '@/stores/vault';

/**
 * Settings → Data → Import A Backup: a file made by Export Everything As
 * JSON, checked (lib/backup) and summed up before anything changes. Then
 * Add Its Worlds (copies beside yours, nothing of yours touched) or Replace
 * Everything (asked twice; what's here is first saved beside the vault, and
 * Undo puts it back).
 */

/** What you type to replace everything. */
const WORD = 'REPLACE';

export function ImportBackupButton() {
  const navigate = useNavigate();
  const [file, setFile] = useState<{ name: string; read: ReadBackup } | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const close = () => {
    setFile(null);
    setReplacing(false);
    setTyped('');
  };

  const pick = async () => {
    try {
      const picked = await window.api.files.openBackup();
      if (picked) setFile({ name: picked.name, read: readBackup(picked.text) });
    } catch (error) {
      toast.error('That file couldn’t be read', { description: error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : undefined });
    }
  };

  const add = (backup: Vault) => {
    const before = useVault.getState().vault;
    const { vault, worlds, characters } = addWorlds(before, backup);
    const loose = live(vault.pcs).filter((pc) => !before.pcs[pc.id] && !pc.worldId);
    useVault.getState().replace(vault);
    const n = worlds.length;
    toast('Worlds Added', {
      description: `${n} ${n === 1 ? 'world' : 'worlds'}${characters ? ` and ${characters} ${characters === 1 ? 'character' : 'characters'}` : ''} from ${file?.name ?? 'the backup'}, beside yours.`,
      action: {
        label: 'Undo',
        onClick: () => {
          for (const w of worlds) trashWorld(w.id);
          for (const pc of loose) trash('pcs', pc.id);
        },
      },
    });
    close();
  };

  const replace = async (backup: Vault) => {
    setBusy(true);
    try {
      if (await window.api.table?.playing?.()) {
        toast.error('Close Play’s window first', { description: 'A game is open at the table. Nothing was replaced.' });
        return;
      }
      // Off any page that's mid-edit (it saves as it closes), and everything written.
      await navigate({ to: '/' });
      await useVault.getState().flush();
      const before = useVault.getState().vault;
      let kept: string;
      try {
        kept = await window.api.vault.safetyCopy(JSON.stringify(before));
      } catch {
        toast.error('Nothing was replaced', { description: 'The copy of what’s here now couldn’t be saved first.' });
        return;
      }
      useVault.getState().replace(backup);
      close();
      useUi.getState().setSettings(false);
      toast('Everything Replaced', {
        description: `With ${file?.name ?? 'the backup'}. What was here is kept beside the vault as ${kept.split(/[\\/]/).pop()}.`,
        duration: 30_000,
        action: {
          label: 'Undo',
          onClick: () => void navigate({ to: '/' }).then(() => useVault.getState().replace(before)),
        },
      });
    } finally {
      setBusy(false);
    }
  };

  const read = file?.read;
  const summary = read?.ok ? read.summary : null;
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => void pick()}>
        <FileUpIcon /> Import A Backup
      </Button>
      <Dialog open={Boolean(file)} onOpenChange={(o) => !o && !busy && close()}>
        <DialogContent className="flex max-h-[min(680px,calc(100vh-64px))] flex-col sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle className="font-display text-xl font-black uppercase">Import A Backup</DialogTitle>
            <DialogDescription className="break-all">{file?.name}</DialogDescription>
          </DialogHeader>
          {read && !read.ok && (
            <p role="alert" className="flex gap-2.5 rounded-xl border border-destructive/40 bg-destructive/5 px-3.5 py-3 text-[13.5px]">
              <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
              {read.error}
            </p>
          )}
          {read?.ok && summary && (
            <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto px-1">
              <section className="flex flex-col gap-1.5">
                <Label>In It</Label>
                {summary.worlds.length ? (
                  <ul aria-label="Its worlds" className="flex flex-col rounded-xl border">
                    {summary.worlds.map((w) => (
                      <li key={w.id} className="flex items-baseline gap-2 border-b px-3.5 py-2 last:border-b-0">
                        <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{w.name}</span>
                        <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground uppercase">{SECTION_INFO[w.section].container}</span>
                        <span className="w-40 shrink-0 truncate text-right font-mono text-[11px] text-muted-foreground">{w.counts.map((c) => `${c.n} ${c.label}`).join(' · ') || 'Empty'}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No worlds.</p>
                )}
                <p className="font-mono text-[11px] text-muted-foreground">
                  Vault version {summary.version}
                  {summary.characters > 0 && ` · ${summary.characters} ${summary.characters === 1 ? 'character' : 'characters'} of yours in no campaign`}
                  {summary.trashed > 0 && ` · ${summary.trashed} in its Trash`}
                </p>
              </section>
              <div className="flex gap-2.5 rounded-xl bg-muted/60 px-3.5 py-2.5 text-[12.5px] text-muted-foreground">
                <ImagesIcon className="mt-0.5 size-4 shrink-0" />
                <p>
                  Pictures and music aren’t in the file: they’re kept beside the vault
                  {summary.files > 0 ? ` (this backup names ${summary.files} ${summary.files === 1 ? 'file' : 'files'})` : ''}. Copy the maps and music folders from the other vault’s folder into this one to bring them; until then they show empty.
                </p>
              </div>
              {!replacing ? (
                <div className="grid grid-cols-2 gap-2.5">
                  <button type="button" onClick={() => add(read.vault)} className="flex flex-col gap-1 rounded-xl border px-3.5 py-3 text-left hover:border-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                    <span className="text-[14px] font-semibold">Add Its Worlds</span>
                    <span className="text-[12px] text-muted-foreground">Copies of its worlds beside yours, with their own new ids. Nothing of yours changes.</span>
                  </button>
                  <button type="button" onClick={() => setReplacing(true)} className="flex flex-col gap-1 rounded-xl border px-3.5 py-3 text-left hover:border-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                    <span className="text-[14px] font-semibold text-destructive">Replace Everything…</span>
                    <span className="text-[12px] text-muted-foreground">This account’s worlds, characters and all become the backup’s. What’s here now is saved beside the vault first.</span>
                  </button>
                </div>
              ) : (
                <section aria-label="Replace everything" className="flex flex-col gap-2.5 rounded-xl border border-destructive/50 px-3.5 py-3">
                  <span className="text-[14px] font-semibold text-destructive">Replace everything in this account?</span>
                  <p className="text-[12.5px] text-muted-foreground">
                    Every world, character, note and setting kept in the vault is replaced by the backup’s. A dated copy of what’s here now is saved beside the vault first, and Undo is offered right after.
                  </p>
                  <label className="flex flex-col gap-1 text-[12.5px]">
                    Type {WORD} to go ahead
                    <Input aria-label={`Type ${WORD} to replace everything`} value={typed} autoFocus onChange={(e) => setTyped(e.target.value)} className={cn(FIELD, 'font-mono uppercase')} />
                  </label>
                </section>
              )}
            </div>
          )}
          <DialogFooter>
            {read && !read.ok && (
              <Button variant="outline" onClick={() => void pick()}>
                Another File
              </Button>
            )}
            <Button variant="ghost" disabled={busy} onClick={() => (replacing ? setReplacing(false) : close())}>
              {replacing ? 'Back' : 'Cancel'}
            </Button>
            {replacing && read?.ok && (
              <Button variant="destructive" disabled={busy || typed.trim().toUpperCase() !== WORD} onClick={() => void replace(read.vault)}>
                {busy ? 'Replacing…' : 'Replace Everything'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
