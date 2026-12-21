import { LoaderCircleIcon, RotateCwIcon } from 'lucide-react';
import { Label, Led } from '@/components/shared/bits';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useAppUpdate } from '@/stores/appUpdate';
import type { AppUpdateStatus } from '../../../../shared/updates';

/**
 * Settings → Updates: which version this is, whether there's a newer one,
 * Check For Updates, and Download Updates Automatically. An update is
 * installed only once it's checked to be one of Ballad's own
 * (main/appUpdates.ts): Restart To Update, or when Ballad next closes.
 */
export function UpdatesSetting() {
  const update = useAppUpdate();
  const busy = update.state === 'checking' || update.state === 'downloading';
  const wants = update.state === 'ready' || update.state === 'available' || update.state === 'failed';
  return (
    <section className="flex flex-col gap-3">
      <Label>Updates</Label>
      <div className="flex flex-col divide-y rounded-xl border">
        <div className="flex items-center justify-between gap-4 p-4">
          <span role="status" className="flex min-w-0 items-start gap-2.5">
            <Led tone={wants ? 'accent' : update.state === 'off' ? 'off' : 'online'} className="mt-[9px]" />
            <span className="flex min-w-0 flex-col gap-1">
              <span className="font-semibold">{line(update)}</span>
              <span className="text-sm text-muted-foreground">{detail(update)}</span>
            </span>
          </span>
          {update.state === 'ready' ? (
            <Button size="sm" onClick={() => window.api.app.restartToUpdate()}>
              Restart To Update
            </Button>
          ) : update.state === 'available' ? (
            <Button size="sm" onClick={() => void window.api.app.downloadUpdate()}>
              Download
            </Button>
          ) : (
            update.state !== 'off' && (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void window.api.app.checkForUpdate()}>
                {busy ? <LoaderCircleIcon className="animate-spin" /> : <RotateCwIcon />} Check For Updates
              </Button>
            )
          )}
        </div>
        {update.state !== 'off' && (
          <label className="flex items-center justify-between gap-4 p-4">
            <span className="flex flex-col gap-1">
              <span className="font-semibold">Download Updates Automatically</span>
              <span className="text-sm text-muted-foreground">A newer version is fetched as soon as it’s out, then installed when you restart or close Ballad. Off, you’re told it’s out, and choose when to fetch it.</span>
            </span>
            <Switch checked={update.auto} onCheckedChange={(on) => void window.api.app.setAutoUpdate(on)} aria-label="Download updates automatically" />
          </label>
        )}
      </div>
    </section>
  );
}

function line(u: AppUpdateStatus): string {
  switch (u.state) {
    case 'off':
    case 'idle':
      return `Ballad ${u.version || window.api.config.version}`;
    case 'checking':
      return 'Checking for updates…';
    case 'available':
      return `Ballad ${u.newVersion} is out.`;
    case 'downloading':
      return `Fetching Ballad ${u.newVersion}… ${u.percent}%`;
    case 'ready':
      return `Ballad ${u.newVersion} is ready.`;
    case 'failed':
      return 'Updating didn’t work.';
    case 'current':
      return `Ballad ${u.version} is up to date.`;
  }
}

function detail(u: AppUpdateStatus): string {
  if (u.state === 'off') return 'This copy isn’t updated by itself: updates come to installed copies on Windows.';
  if (u.state === 'failed') return u.message;
  if (u.state === 'ready') return 'Restart now, or it’s put in when Ballad next closes. It was checked to be one of Ballad’s own.';
  if (u.state === 'available') return 'Fetch it, and it’s checked to be one of Ballad’s own before it’s installed.';
  const at = u.checkedAt ? `Last checked ${new Date(u.checkedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. ` : '';
  return `${at}Every update is checked to be signed with Ballad’s own key before it’s installed.`;
}
