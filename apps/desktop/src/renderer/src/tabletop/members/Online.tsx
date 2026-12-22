import { CopyIcon, GlobeIcon, HourglassIcon, Link2Icon, WifiOffIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { OnlineCampaign } from '../../../../shared/table/online';

/**
 * A campaign of yours online (docs/shared-table.md, phase 2), in Players: put
 * it online (your Monospace account, signed in from Account Settings), make an
 * invite link for your players (they paste it on Play's Home; your Ballad lets
 * them in while it's running), see who's waiting and who's in, and take it
 * offline. A player online is one of the campaign's players like any other:
 * take them out above. Players online watch the table for now (the shown scene,
 * its tokens and handouts, the chat, the music); playing online comes next.
 */
export function OnlineField({ worldId }: { worldId: string }) {
  const [state, setState] = useState<OnlineCampaign | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => void window.api.table.online.state(worldId).then(setState), [worldId]);
  useEffect(() => {
    refresh();
    return window.api.table.online.onChanged(refresh);
  }, [refresh]);
  if (!state) return null;
  const run = async <T,>(work: () => Promise<{ ok: true; value: T } | { ok: false; message: string }>, done?: (value: T) => void) => {
    setBusy(true);
    try {
      const answer = await work();
      if (!answer.ok) return void toast.error('That didn’t work', { description: answer.message });
      done?.(answer.value);
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const invite = () =>
    run(
      () => window.api.table.online.invite(worldId),
      (made) => setLink(made),
    );
  const waiting = state.people.filter((p) => p.state === 'waiting');
  const inNow = state.people.filter((p) => p.state === 'in');
  return (
    <div data-slot="card" aria-label="Online" className="flex flex-col gap-3 rounded-xl border px-4 py-3">
      <span className="label flex items-center gap-1.5">
        <GlobeIcon className="size-3.5" /> Online{state.online ? ' · On' : ''}
      </span>
      {!state.available ? (
        <p className="text-[12.5px] text-muted-foreground">{state.why}</p>
      ) : !state.online ? (
        <>
          <p className="text-[12.5px] text-muted-foreground">Your players join from their own computers, anywhere, with an invite link. Only what they may see leaves this computer, sealed so the cloud can’t read it. {state.why ?? ''}</p>
          <Button type="button" size="sm" className="self-start" disabled={busy || Boolean(state.why)} onClick={() => void run(() => window.api.table.online.start(worldId), () => void invite())}>
            <GlobeIcon /> Put Online
          </Button>
        </>
      ) : (
        <>
          {inNow.length > 0 && (
            <ul aria-label="At the table online" className="flex flex-col gap-1">
              {inNow.map((p) => (
                <li key={p.user} data-here={p.here ? 'yes' : 'no'} className="flex items-center gap-2 text-[13px] text-muted-foreground">
                  <span className={cn('size-1.5 rounded-full', p.here ? 'bg-online' : 'bg-muted-foreground/40')} />
                  {p.name || 'A player'} <span className="text-[11.5px]">· {p.here ? (p.watching ? 'at the table' : 'here, Play closed') : 'away'}</span>
                </li>
              ))}
            </ul>
          )}
          {waiting.length > 0 && (
            <ul aria-label="Waiting to be let in" className="flex flex-col gap-1">
              {waiting.map((p) => (
                <li key={p.user} className="flex items-center gap-2 text-[13px] text-muted-foreground">
                  <HourglassIcon className="size-3.5" /> {p.name || 'Someone'} <span className="text-[11.5px]">· joining</span>
                </li>
              ))}
            </ul>
          )}
          {link ? (
            <div className="flex gap-2">
              <Input readOnly aria-label="Invite link" value={link} className="h-8 font-mono text-[12px]" onFocus={(e) => e.currentTarget.select()} />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(link).then(() => toast('Invite Link Copied', { description: 'Send it to your players: they paste it on Play’s Home. Anyone with it can ask to join while it works.' }));
                }}
              >
                <CopyIcon /> Copy
              </Button>
            </div>
          ) : (
            <Button type="button" size="sm" variant="outline" className="self-start" disabled={busy} onClick={() => void invite()}>
              <Link2Icon /> Make An Invite Link
            </Button>
          )}
          <p className="text-[12px] text-muted-foreground">Players who open the link wait until your Ballad lets them in (it does, while it’s running). Online they play as at your table: your Ballad judges every move by your Table Settings, and they see only what a player may.</p>
          <Button type="button" size="sm" variant="ghost" className="self-start text-muted-foreground" disabled={busy} onClick={() => void run(() => window.api.table.online.stop(worldId), () => setLink(null))}>
            <WifiOffIcon /> Take Offline
          </Button>
        </>
      )}
    </div>
  );
}
