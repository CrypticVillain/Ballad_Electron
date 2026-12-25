import { CopyIcon, CrownIcon, GlobeIcon, HourglassIcon, Link2Icon, RefreshCwIcon, WifiOffIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { COGM_NOTE, OLD_LINKS_NOTE, type OnlineCampaign } from '../../../../shared/table/online';
import type { TableRoom } from '../../../../shared/table/media';

/** Bytes in words: 820 KB, 12.4 MB, 2 GB. */
export function sizeText(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(0, Math.round(n / 1024))} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(n < 10 * 1024 ** 3 ? 1 : 0).replace(/\.0$/, '')} GB`;
}

/**
 * The table's room for maps and music (phase 4): what its files come to of its limit, and all your tables' of theirs;
 * the biggest; what didn't fit (it isn't shared: the players see a placeholder). The Library's maps and music take
 * none: every copy of Ballad has them.
 */
function Room({ room }: { room: TableRoom }) {
  const full = room.used >= room.most || room.gmUsed >= room.gmMost;
  return (
    <div aria-label="Room For Maps And Music" className="flex flex-col gap-1 text-[12px] text-muted-foreground">
      <span>
        <span className="font-medium text-foreground">Maps And Music:</span> {sizeText(room.used)} of {sizeText(room.most)} for this table · {sizeText(room.gmUsed)} of {sizeText(room.gmMost)} for all your tables
      </span>
      <div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className={cn('h-full rounded-full', full ? 'bg-destructive' : 'bg-primary')} style={{ width: `${Math.min(100, (room.used / Math.max(1, room.most)) * 100)}%` }} />
      </div>
      {room.biggest.length > 0 && <span>Biggest: {room.biggest.map((b) => `${b.name} (${sizeText(b.size)})`).join(', ')}</span>}
      {room.refused.length > 0 && (
        <span role="alert" className="text-destructive">
          Not shared, no room: {room.refused.join(', ')}. Your players see a placeholder; hide or take off what you no longer show (it’s deleted after a week), or take the table offline and put it online again.
        </span>
      )}
    </div>
  );
}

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
          {state.standby && (
            <div aria-label="Another Computer Runs This Table" className="flex flex-col gap-2 rounded-lg bg-muted/50 px-3 py-2 text-[12.5px] text-muted-foreground">
              <span>Another computer of yours is running this table: here you see it, and change nothing. Opening Play here takes it over too.</span>
              <Button type="button" size="sm" variant="outline" className="self-start" disabled={busy} onClick={() => void run(() => window.api.table.online.takeOver(worldId))}>
                Take Over
              </Button>
            </div>
          )}
          {inNow.length > 0 && (
            <ul aria-label="At the table online" className="flex flex-col gap-1">
              {inNow.map((p) => (
                <li key={p.user} data-here={p.here ? 'yes' : 'no'} data-cogm={p.cogm ? 'yes' : 'no'} className="flex items-center gap-2 text-[13px] text-muted-foreground">
                  <span className={cn('size-1.5 rounded-full', p.here ? 'bg-online' : 'bg-muted-foreground/40')} />
                  {p.name || 'A player'}
                  {p.cogm && (
                    <span className="flex items-center gap-1 text-[11.5px] font-medium text-foreground">
                      <CrownIcon className="size-3" /> Co-GM
                    </span>
                  )}
                  <span className="text-[11.5px]">· {p.here ? (p.watching ? 'at the table' : 'here, Play closed') : 'away'}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="ml-auto h-6 px-2 text-[11.5px]"
                    disabled={busy}
                    aria-label={p.cogm ? `Remove ${p.name || 'A player'} As Co-GM` : `Make ${p.name || 'A player'} Co-GM`}
                    onClick={() =>
                      void run(
                        () => window.api.table.online.coGm(worldId, p.user, !p.cogm),
                        () => {
                          if (!p.cogm) toast(`${p.name || 'They'} Is Now A Co-GM`, { description: COGM_NOTE, duration: 12_000 });
                        },
                      )
                    }
                  >
                    {p.cogm ? 'Remove Co-GM' : 'Make Co-GM'}
                  </Button>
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
          {state.oldLinks && !state.standby && (
            <div role="alert" aria-label="Old Invite Links" className="flex flex-col gap-2 rounded-lg bg-muted/50 px-3 py-2 text-[12.5px] text-muted-foreground">
              <span>{OLD_LINKS_NOTE}</span>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () => window.api.table.online.replaceInvites(worldId),
                      (made) => {
                        setLink(made);
                        toast('Invite Links Replaced', { description: 'The old links no longer work. The new one is ready to copy.' });
                      },
                    )
                  }
                >
                  <RefreshCwIcon /> Replace Invite Links
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void window.api.table.online.keepInvites(worldId).then(refresh)}>
                  Keep Them
                </Button>
              </div>
            </div>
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
          {state.room && <Room room={state.room} />}
          <p className="text-[12px] text-muted-foreground">Players who open the link wait until your Ballad lets them in (it does, while it’s running). Online they play as at your table: your Ballad judges every move by your Table Settings, and they see only what a player may.</p>
          <Button type="button" size="sm" variant="ghost" className="self-start text-muted-foreground" disabled={busy} onClick={() => void run(() => window.api.table.online.stop(worldId), () => setLink(null))}>
            <WifiOffIcon /> Take Offline
          </Button>
        </>
      )}
    </div>
  );
}
