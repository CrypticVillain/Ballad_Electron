import { CloudOffIcon, RefreshCwIcon, Undo2Icon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Led } from '@/components/shared/bits';
import { confirmDelete } from '@/components/shared/Confirm';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label as UiLabel } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { relativeTime } from '@/lib/dates';
import { useRecord } from '@/lib/hooks';
import { SECTION_INFO, worldSection } from '@/lib/sections';
import { sizeText } from '@/lib/text';
import { turnSync, useProjectSync, useSync } from '@/stores/sync';
import { useUi } from '@/stores/ui';
import { ACCOUNT_PROJECT, STATE_TEXT, WHERE, type ProjectHere, type SyncDetail, type SyncState } from '../../../../shared/sync/status';

/** How a project stands, as a light: on, something to see to, or just now. */
export const syncTone = (state: SyncState): 'online' | 'accent' | 'muted' | 'off' => (state === 'step' || state === 'table' ? 'online' : state === 'full' || state === 'update' || state === 'problem' ? 'accent' : state === 'off' ? 'off' : 'muted');

const files = (n: number) => (n === 1 ? '1 file' : `${n.toLocaleString('en-US')} files`);

const things = (n: number) => (n === 1 ? '1 thing' : `${n} things`);

/** What a state means, in a sentence. */
function saidOf(p: ProjectHere): string {
  const since = p.at ? ` Last in step ${relativeTime(new Date(p.at).toISOString())}.` : '';
  switch (p.state) {
    case 'step':
      return p.coming ? `The writing is the same here and in the cloud. ${files(p.coming)} still to come.` : 'This computer and the cloud have the same.';
    case 'syncing':
      return 'On its way.';
    case 'waiting':
      return p.tooBig.length ? `Too big to sync: ${p.tooBig.join(', ')}. Everything else is in step.` : 'Something came for what you’re typing in. It waits until you pause.';
    case 'offline':
      return `The cloud can’t be reached. Keep writing: it goes when it can be.${since}`;
    case 'table':
      return 'This campaign is online, so its table keeps it. Sync goes on once you take it offline.';
    case 'update':
      return 'A newer Ballad changed this project. Update Ballad on this computer to go on syncing it. Nothing here was touched.';
    case 'full':
      return 'There’s no room left in the cloud for your projects’ writing. Take one you no longer need out of the cloud. Everything stays on this computer.';
    case 'problem':
      return `Something went wrong. Ballad tries again every minute.${since}`;
    default:
      return 'This project is only on this computer.';
  }
}

/**
 * A project's sync (the world menu's Sync…, and the status bar): on or off, how it stands, its pictures, what it takes
 * in the cloud, Undo Last Sync, and taking it out of the cloud. Nothing syncs until it's turned on here.
 */
export function SyncDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const world = useRecord('worlds', id);
  const info = SECTION_INFO[world?.section ?? worldSection('writing')];
  const why = useSync((s) => s.why);
  const available = useSync((s) => s.available);
  const p = useProjectSync(id);
  const [detail, setDetail] = useState<SyncDetail | null>(null);
  const [busy, setBusy] = useState(false);

  const look = useCallback(() => {
    if (!id || !available) return;
    void window.api.sync.detail(id).then((answer) => answer.ok && setDetail(answer.value));
  }, [id, available]);
  useEffect(() => setDetail(null), [id]);
  // (Again whenever it's come in step.)
  useEffect(look, [look, p?.state, p?.at]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      look();
    } finally {
      setBusy(false);
    }
  };
  const on = Boolean(p && p.state !== 'off');
  const undo = detail?.undo;

  const undoLast = async () => {
    const answer = await window.api.sync.undo(id!);
    if (!answer.ok) return void toast.error('That didn’t work', { description: answer.message });
    const { back, since } = answer.value ?? { back: 0, since: 0 };
    if (!back && !since) toast('There’s nothing to undo');
    else toast.success(back === 1 ? 'Put 1 thing back' : `Put ${back} things back`, since ? { description: `${since === 1 ? 'One was' : `${since} were`} left: you’ve changed ${since === 1 ? 'it' : 'them'} since.` } : undefined);
  };
  const remove = async () => {
    if (!(await confirmDelete('Remove this project from the cloud?', 'It stops syncing everywhere. Every computer that has it keeps its own copy. Its deleted files in the cloud trash go too.', 'Remove From The Cloud'))) return;
    await turnSync(window.api.sync.remove(id!));
  };

  return (
    <Dialog open={Boolean(id)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Sync {world?.name || `Untitled ${info.container}`}</DialogTitle>
          <DialogDescription>Keeps this project the same on every computer signed in to your Monospace account. It’s encrypted before it leaves this one, so nobody else can read it, Monospace Labs included.</DialogDescription>
        </DialogHeader>
        {!available || !p ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-[13px] text-muted-foreground">{why ?? (world?.sample ? 'The starter content is on every computer already, so it doesn’t sync.' : 'Looking…')}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <UiLabel htmlFor="sync-project" className="flex-1">
                Sync This Project
              </UiLabel>
              <Switch id="sync-project" checked={on} disabled={busy} onCheckedChange={(o) => void run(() => turnSync(window.api.sync.set(p.id, o)))} />
            </div>
            <div role="status" aria-label="Sync status" className="flex flex-col gap-1 rounded-lg border p-3">
              <span className="flex items-center gap-2 text-sm font-medium">
                <Led tone={syncTone(p.state)} />
                {STATE_TEXT[p.state]}
              </span>
              <p className="text-[13px] text-muted-foreground">{p.state === 'off' && p.cloud ? 'It doesn’t sync on this computer. It’s still in the cloud, and on your other computers.' : saidOf(p)}</p>
              {p.left > 0 && (
                <p role="alert" className="text-[13px] text-destructive">
                  {files(p.left)} didn’t fit in your cloud storage.{' '}
                  <button type="button" className="underline" onClick={() => (onClose(), useUi.getState().openSettings('storage'))}>
                    Open Storage
                  </button>
                </p>
              )}
            </div>
            {on && (
              <div className="flex items-center gap-3">
                <UiLabel htmlFor="sync-media" className="flex-1">
                  Pictures And Audio On This Computer
                </UiLabel>
                <Switch id="sync-media" checked={p.media} disabled={busy} onCheckedChange={(m) => void run(() => turnSync(window.api.sync.setMedia(p.id, m)))} />
              </div>
            )}
            {detail?.room && (
              <p className="text-[13px] text-muted-foreground">
                In the cloud: {sizeText(detail.room.records)} of writing{detail.room.files > 0 && `, ${sizeText(detail.room.files)} of files`}. All your projects together can hold {sizeText(detail.room.most)} of writing; files count toward your cloud storage.
              </p>
            )}
            {(on || p.cloud) && (
              <div className="flex flex-wrap items-center gap-2">
                {on && (
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(() => turnSync(window.api.sync.now()))}>
                    <RefreshCwIcon /> Sync Now
                  </Button>
                )}
                {on && (
                  <Button variant="outline" size="sm" disabled={busy || !undo} title={undo ? `From ${relativeTime(undo.at)}` : 'No sync has replaced or deleted anything here in the last 30 days'} onClick={() => void run(undoLast)}>
                    <Undo2Icon /> Undo Last Sync
                  </Button>
                )}
                {p.cloud && (
                  <Button variant="ghost" size="sm" disabled={busy} className="text-destructive hover:text-destructive" onClick={() => void run(remove)}>
                    <CloudOffIcon /> Remove From The Cloud…
                  </Button>
                )}
              </div>
            )}
            {on && Boolean(detail?.merged.length) && (
              <div className="flex flex-col gap-1">
                <span className="text-[13px] font-medium">Changed On Two Computers, Brought Together</span>
                <ul aria-label="Brought together" className="flex flex-col gap-1 text-[13px] text-muted-foreground">
                  {detail!.merged.map((m, i) => (
                    <li key={i}>
                      <span className="text-foreground">{m.name}</span>, {relativeTime(m.at)}. {m.clash ? `Both changed the same place, and the newer was kept. ${WHERE[m.clash]}` : 'Both changes are there.'}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {on && undo && (
              <p className="text-[13px] text-muted-foreground">
                The last sync {[undo.replaced && `replaced ${things(undo.replaced)}`, undo.deleted && `deleted ${things(undo.deleted)}`].filter(Boolean).join(' and ')} here, {relativeTime(undo.at)}.
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A project as a list shows it. */
const nameOf = (p: ProjectHere) => (p.id === ACCOUNT_PROJECT ? 'Spells, Items, Pictures, Music And Word Counts' : p.name || 'Untitled');

/** Settings → Sync: every project, here or only in the cloud, with its switch; and Sync All My Projects. */
export function SyncSettings() {
  const { available, why, all, projects } = useSync();
  const [busy, setBusy] = useState(false);
  const turn = async (work: () => Promise<unknown>) => {
    setBusy(true);
    await work().finally(() => setBusy(false));
  };
  if (!available) return <p className="text-[13px] text-muted-foreground">{why ?? 'Looking…'}</p>;
  const shown = projects.filter((p) => p.id !== ACCOUNT_PROJECT || p.cloud);
  return (
    <div className="flex flex-col gap-5">
      <p className="text-[13px] text-muted-foreground">Projects you turn on here are kept the same on every computer signed in to your Monospace account, encrypted before they leave this one. Everything also stays on this computer, and works without a connection.</p>
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <UiLabel htmlFor="sync-all">Sync All My Projects</UiLabel>
          <p className="text-[13px] text-muted-foreground">New ones too, as you make them on this computer.</p>
        </div>
        <Switch id="sync-all" checked={all} disabled={busy} onCheckedChange={(o) => void turn(() => turnSync(window.api.sync.setAll(o)))} />
      </div>
      <ul aria-label="Your projects" className="flex flex-col divide-y">
        {shown.map((p) => (
          <li key={p.id} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13.5px] font-medium">{nameOf(p)}</p>
              <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                <Led tone={syncTone(p.state)} />
                {p.state === 'off' && p.cloud ? (p.here ? 'Off On This Computer' : 'In The Cloud, Not Here') : STATE_TEXT[p.state]}
                {p.coming > 0 && ` · ${files(p.coming)} to come`}
                {p.left > 0 && ` · ${files(p.left)} didn’t fit`}
              </p>
            </div>
            {p.here && p.id !== ACCOUNT_PROJECT && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Sync options for ${nameOf(p)}`}
                onClick={() => {
                  useUi.getState().setSettings(false);
                  useUi.getState().openWorldDialog({ kind: 'sync', id: p.id });
                }}
              >
                Options…
              </Button>
            )}
            <Switch aria-label={`Sync ${nameOf(p)}`} checked={p.state !== 'off'} disabled={busy} onCheckedChange={(o) => void turn(() => turnSync(window.api.sync.set(p.id, o)))} />
          </li>
        ))}
      </ul>
      {!projects.some((p) => p.id !== ACCOUNT_PROJECT) && <p className="text-[13px] text-muted-foreground">No projects of your own yet.</p>}
    </div>
  );
}
