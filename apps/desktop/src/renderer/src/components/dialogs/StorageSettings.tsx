import { RotateCcwIcon, SaveIcon, Trash2Icon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Label } from '@/components/shared/bits';
import { confirmDelete } from '@/components/shared/Confirm';
import { SelectField } from '@/components/shared/SelectField';
import { Button } from '@/components/ui/button';
import { sizeText } from '@/lib/text';
import { nounOf } from '@/lib/trash';
import { relativeTime } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { appBytes, appName, KEEP_DAYS, keepText, type StorageHere, type TrashItem } from '../../../../shared/cloud/storage';
import type { OnlineAnswer } from '../../../../shared/ipc';

const DAY = 86_400_000;
const files = (n: number) => (n === 1 ? '1 file' : `${n.toLocaleString('en-US')} files`);

/** A file in the trash, in words: what Ballad's was; another app's, only that app can say (they're sealed). */
const nameOf = (t: TrashItem): string => (t.what ? `${nounOf(t.what.collection)} · ${t.what.name || 'Untitled'}` : t.title || 'Encrypted File');
const unnamed = (t: TrashItem) => !t.what && !t.title;

/** "Goes in 3 days", "Goes today". */
function goesText(t: TrashItem): string {
  const days = Math.ceil((t.goes - Date.now()) / DAY);
  return days <= 1 ? 'Goes today' : `Goes in ${days} days`;
}

/**
 * Settings → Storage: the Monospace account's cloud storage, which every app
 * of the suite shares (docs/cloudflare-files.md). What's used of the plan and
 * by which app, what was added this month, how long deleted files are kept
 * (for every app, or one of its own), and the cloud trash: put back, deleted
 * for good, or emptied. Files are sealed before they leave a computer, so only
 * the app a file is from can say what it was; Ballad puts its own back here,
 * another app's go back when that app is next open.
 */
export function StorageSettings() {
  const [here, setHere] = useState<StorageHere | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [app, setApp] = useState<string | null>(null);
  const working = useRef(false);

  const look = useCallback(async () => {
    const answer = await window.api.storage.get();
    // (Something was asked for meanwhile: its answer is newer.)
    if (working.current) return;
    if (answer.ok) setHere(answer.value);
    setProblem(answer.ok ? '' : answer.message);
  }, []);
  useEffect(() => {
    void look();
    const every = setInterval(() => void look(), 30_000);
    return () => clearInterval(every);
  }, [look]);

  const run = async (work: () => Promise<OnlineAnswer<StorageHere>>, done?: (now: StorageHere) => void) => {
    working.current = true;
    setBusy(true);
    try {
      const answer = await work();
      if (!answer.ok) return void toast.error('That didn’t work', { description: answer.message });
      setHere(answer.value);
      setProblem('');
      done?.(answer.value);
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  if (!here)
    return (
      <div className="flex flex-col gap-3">
        <Label>Cloud Storage</Label>
        <p className="text-[13px] text-muted-foreground">{problem || 'Looking at your storage…'}</p>
        {problem && (
          <Button variant="outline" size="sm" className="self-start" onClick={() => void look()}>
            Try Again
          </Button>
        )}
      </div>
    );

  const { use, trash, left } = here;
  const share = Math.min(100, (use.used / Math.max(1, use.plan.bytes)) * 100);
  const full = use.used >= use.plan.bytes;
  const shown = app ? trash.filter((t) => t.app === app) : trash;
  const inTrash = [...new Set(trash.map((t) => t.app))].sort();

  const keep = async (days: number | null, one: string | null) => {
    const preview = await window.api.storage.keepPreview(days, one);
    if (!preview.ok) return void toast.error('That didn’t work', { description: preview.message });
    const { files: n, bytes } = preview.value;
    if (n > 0 && !(await confirmDelete(`Delete ${files(n)} now?`, `${n === 1 ? 'It’s' : 'They’re'} already in the trash longer than that (${sizeText(bytes)}), so ${n === 1 ? 'it goes' : 'they go'} for good. This can’t be undone.`, 'Delete Now'))) return;
    await run(() => window.api.storage.setKeep(days, one));
  };
  const remove = async (t: TrashItem) => {
    const what = unnamed(t) ? `${appName(t.app)} sealed this file, so what it is can’t be shown here. If you’re not sure, open ${appName(t.app)} and look first. Deleting it can’t be undone.` : 'It can’t be brought back.';
    if (await confirmDelete(`Delete ${unnamed(t) ? `this encrypted file from ${appName(t.app)}` : nameOf(t)} forever?`, what, 'Delete Forever')) await run(() => window.api.storage.emptyTrash(null, [t.id]));
  };
  const empty = async () => {
    const going = shown.filter((t) => !t.restoring);
    const hidden = going.filter(unnamed).length;
    const said = [`${going.length === 1 ? 'The one file' : `All ${files(going.length)}`} in it (${sizeText(going.reduce((n, t) => n + t.size, 0))}) ${going.length === 1 ? 'goes' : 'go'} for good. This can’t be undone.`, hidden ? `${hidden === 1 ? 'One is an encrypted file' : `${hidden} are encrypted files`} whose names only the app they’re from can show.` : ''];
    if (await confirmDelete(app ? `Empty ${appName(app)}’s cloud trash?` : 'Empty the cloud trash of every app?', said.filter(Boolean).join(' '), 'Empty Trash')) await run(() => window.api.storage.emptyTrash(app));
  };
  const restore = (t: TrashItem) =>
    run(
      () => window.api.storage.restore([t.id]),
      (now) => {
        const still = now.trash.find((x) => x.id === t.id);
        if (!still) toast.success('Restored', { description: nameOf(t) });
        else if (t.app !== 'ballad') toast(`${appName(t.app)} puts it back when it’s next open`);
      },
    );
  const save = async (t: TrashItem) => {
    const answer = await window.api.storage.saveCopy(t.id);
    if (!answer.ok) toast.error('That didn’t work', { description: answer.message });
    else if (answer.value) toast.success('Saved a copy');
  };

  return (
    <div className="flex flex-col gap-6">
      <section aria-label="Cloud Storage" className="flex flex-col gap-2">
        <Label>Cloud Storage</Label>
        <p className="text-sm">
          <span className="font-medium">{sizeText(use.used)}</span> of {sizeText(use.plan.bytes)} used <span className="text-muted-foreground">· {use.plan.name} Plan</span>
        </p>
        <div role="meter" aria-label="Storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share)} className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className={cn('h-full rounded-full', full ? 'bg-destructive' : 'bg-primary')} style={{ width: `${share}%` }} />
        </div>
        <p className="text-[13px] text-muted-foreground">One amount for every Monospace app. In Ballad it holds the pictures and music of your characters, of projects you sync and of campaigns you put online; everything stays on this computer too.</p>
        {left > 0 && (
          <p role="alert" className="text-[13px] text-destructive">
            {left === 1 ? 'One of Ballad’s files didn’t fit, so it isn’t' : `${left} of Ballad’s files didn’t fit, so they aren’t`} on your other computers. Make room (empty the trash below, or delete what you no longer need) and Ballad sends {left === 1 ? 'it' : 'them'}.
          </p>
        )}
      </section>

      <section aria-label="Storage By App" className="flex flex-col gap-2">
        <Label>By App</Label>
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b text-left text-[12px] text-muted-foreground">
              <th className="py-1.5 font-normal">App</th>
              <th className="py-1.5 font-normal">Uses</th>
              <th className="py-1.5 font-normal">Added This Month</th>
              <th className="w-44 py-1.5 font-normal">Keep Deleted Files</th>
            </tr>
          </thead>
          <tbody>
            {[...use.apps]
              .sort((a, b) => appBytes(b) - appBytes(a) || appName(a.app).localeCompare(appName(b.app)))
              .map((a) => (
                <tr key={a.app} className="border-b last:border-0">
                  <td className="py-1.5 font-medium">{appName(a.app)}</td>
                  <td className="py-1.5">
                    {sizeText(appBytes(a))}
                    {a.trashBytes > 0 && <span className="text-muted-foreground"> · {sizeText(a.trashBytes)} in the trash</span>}
                    {a.oldBytes > 0 && <span className="text-muted-foreground"> · {sizeText(a.oldBytes)} that doesn’t count yet</span>}
                  </td>
                  <td className="py-1.5 text-muted-foreground">{a.addedBytes ? sizeText(a.addedBytes) : 'Nothing'}</td>
                  <td className="py-1">
                    <SelectField
                      label={`Keep ${appName(a.app)}’s deleted files`}
                      value={a.keepDays}
                      onChange={(d) => void keep(d, a.app)}
                      options={[{ value: null as number | null, label: `As Every App (${keepText(use.keepDays)})` }, ...KEEP_DAYS.map((d) => ({ value: d as number | null, label: keepText(d) }))]}
                      className="h-7 w-full text-[12.5px]"
                    />
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
        <div className="flex items-center justify-between gap-3">
          <p className="text-[13px]">Keep Deleted Files In Every App</p>
          <SelectField label="Keep deleted files in every app" value={use.keepDays} onChange={(d) => void keep(d, null)} options={KEEP_DAYS.map((d) => ({ value: d as number, label: keepText(d) }))} className="h-8 w-44 text-[13px]" />
        </div>
      </section>

      <section aria-label="Cloud Trash" className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Label className="flex-1">Cloud Trash</Label>
          {inTrash.length > 0 && (
            <SelectField label="Show files from" value={app} onChange={setApp} options={[{ value: null as string | null, label: 'Every App' }, ...inTrash.map((a) => ({ value: a as string | null, label: appName(a) }))]} className="h-8 w-40 text-[13px]" />
          )}
          <Button variant="outline" size="sm" className="text-destructive" disabled={busy || !shown.some((t) => !t.restoring)} onClick={() => void empty()}>
            <Trash2Icon /> Empty Trash
          </Button>
        </div>
        <p className="text-[13px] text-muted-foreground">Files whose maps, characters and the rest were deleted for good. They take storage until they go.</p>
        {shown.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">Nothing in it.</p>
        ) : (
          <ul aria-label="Deleted files" className="flex flex-col divide-y">
            {shown.map((t) => (
              <li key={t.id} className="flex items-center gap-2 py-2">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[13.5px] font-medium">{nameOf(t)}</span>
                  <span className="text-[12px] text-muted-foreground">
                    {[appName(t.app), sizeText(t.size), `Deleted ${relativeTime(new Date(t.deleted).toISOString())}`, t.restoring ? '' : goesText(t)].filter(Boolean).join(' · ')}
                  </span>
                  {unnamed(t) && !t.restoring && <span className="text-[12px] text-muted-foreground">Only {appName(t.app)} can show what it is.</span>}
                  {t.restoring && (
                    <span className="text-[12px]">{t.stuck ? 'There’s nowhere on this computer to put it: the campaign or character it was part of isn’t here. Restore that first, or save a copy.' : `Waiting for ${appName(t.app)} to put it back.`}</span>
                  )}
                </div>
                {t.stuck && (
                  <Button variant="outline" size="sm" aria-label={`Save a copy of ${nameOf(t)}`} onClick={() => void save(t)}>
                    <SaveIcon /> Save A Copy…
                  </Button>
                )}
                {t.restoring ? (
                  <Button variant="ghost" size="sm" disabled={busy} aria-label={`Cancel restoring ${nameOf(t)}`} onClick={() => void run(() => window.api.storage.cancelRestore([t.id]))}>
                    Cancel
                  </Button>
                ) : (
                  <>
                    <Button variant="outline" size="sm" disabled={busy} aria-label={`Restore ${nameOf(t)}`} onClick={() => void restore(t)}>
                      <RotateCcwIcon /> Restore
                    </Button>
                    <Button variant="ghost" size="sm" disabled={busy} aria-label={`Delete ${nameOf(t)} forever`} className="text-muted-foreground hover:text-destructive" onClick={() => void remove(t)}>
                      Delete Forever
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
