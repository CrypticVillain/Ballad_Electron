import { useNavigate } from '@tanstack/react-router';
import { CastleIcon, CrownIcon, DicesIcon, ExternalLinkIcon, GlobeIcon, HourglassIcon, LogOutIcon, MailIcon, SlidersHorizontalIcon, UserPlusIcon, UsersIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Empty } from '@/components/shared/bits';
import { SwordShieldIcon } from '@/components/shared/icons';
import { SelectField } from '@/components/shared/SelectField';
import { TopBar } from '@/components/shared/TopBar';
import { Sidebar } from '@/components/shell/Sidebar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { makeCampaign, openSection, setRole } from '@/lib/actions';
import { useLive } from '@/lib/hooks';
import type { PlayerCharacter } from '@/lib/model';
import { cn } from '@/lib/utils';
import { useVault } from '@/stores/vault';
import { bringCharacter } from '@/tabletop/members/actions';
import { PlayersDialog } from '@/tabletop/members/Players';
import { campaignName, leaveCampaign, refreshCampaigns, useCampaigns, type Campaign } from '@/tabletop/members/campaigns';
import { refreshInvites } from '@/tabletop/members/invites';
import { setUpDemoGame } from '../demo';
import { TableSettingsDialog } from '../table/TableSettings';
import type { TableCampaign, TableInvite } from '../../../../shared/ipc';
import type { JoinedCampaign, JoinOffer } from '../../../../shared/table/online';

/**
 * Play → Home (/ in Play): the campaigns you can play, to open Play for. Play
 * itself opens in a window of its own (play/window), one at a time, when you
 * pick a campaign here. Yours (you run them: you're their GM; Players invites
 * your players), and the ones another account runs that you've joined. A GM's
 * invites wait here for you to answer: join, bringing a character of your own
 * (your sheet stays yours; the party has it too), or decline. Set Up A Demo
 * Game makes a campaign ready to play (play/demo.ts), with test players. A
 * player can leave a campaign (Leave), their characters with them.
 */
export function PlayHome() {
  const [campaigns, setCampaigns] = useState<TableCampaign[] | null>(null);
  const [invites, setInvites] = useState<TableInvite[]>([]);
  const [online, setOnline] = useState<JoinedCampaign[]>([]);
  const [making, setMaking] = useState(false);
  const [players, setPlayers] = useState<string | null>(null);
  const [settingsOf, setSettingsOf] = useState<string | null>(null);
  const worlds = useVault((s) => s.vault.worlds);
  const refresh = useCallback(() => {
    void window.api.table.campaigns().then(setCampaigns);
    void window.api.table.invites().then(setInvites);
    void window.api.table.online.joined().then(setOnline);
    // The campaign chips on your characters' sheets list the ones you've joined; the badges count what's left to answer.
    refreshCampaigns();
    refreshInvites();
  }, []);
  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    const stop = window.api.table.online.onChanged(refresh);
    // (Whether a GM online is there changes without a word: looked at again now and then.)
    const every = setInterval(() => void window.api.table.online.joined().then(setOnline), 10_000);
    return () => {
      window.removeEventListener('focus', refresh);
      stop();
      clearInterval(every);
    };
  }, [refresh]);
  const demo = async () => {
    setMaking(true);
    try {
      await setUpDemoGame();
      refresh();
      toast('Demo Game Ready', {
        description: 'Your campaign, “Demo: The Goblin Road”, is under You Run: open Play from it. Riley, Morgan, Casey and Jamie made their characters and joined; Quinn has your invite to answer. Switch accounts (your avatar) to sit at the table as one of them.',
        duration: 14000,
      });
    } catch (e) {
      toast.error('The demo game couldn’t be set up', { description: String(e) });
    } finally {
      setMaking(false);
    }
  };
  const demoButton = (
    <Button variant="outline" disabled={making} onClick={() => void demo()}>
      <DicesIcon /> {making ? 'Setting Up…' : 'Set Up A Demo Game'}
    </Button>
  );
  const mine = campaigns?.filter((c) => c.owner) ?? [];
  const joined = campaigns?.filter((c) => !c.owner) ?? [];
  const open = (c: TableCampaign) => void window.api.table.open(c.ownerId, c.worldId);
  const playersOf = players ? worlds[players] : undefined;

  return (
    <>
      <Sidebar title="Play">
        <p className="px-1.5 text-[12.5px] text-muted-foreground">Pick a campaign to play: the session opens in its own window, one at a time (the table, its music, the dice). Set your scenes up in Scenes.</p>
        <button
          type="button"
          onClick={() => {
            setRole('gm');
            openSection('tabletop');
          }}
          className="flex items-center gap-2 px-1.5 text-left text-[12.5px] text-muted-foreground hover:text-foreground"
        >
          <CastleIcon className="size-3.5" /> Make and edit campaigns in Tabletop
        </button>
        <div className="mt-2 flex flex-col gap-1.5 px-1.5">
          {demoButton}
          <p className="text-[12px] text-muted-foreground">A campaign ready to play, to try the table: you’re its GM; four test players made their level 5 characters and joined, and a fifth has your invite. Goblins and two scenes.</p>
        </div>
      </Sidebar>
      <main data-surface="page" className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-background">
        <TopBar crumbs={['Play']} />
        {campaigns && !campaigns.length && !invites.length && !online.length ? (
          <div className="flex flex-1 items-center justify-center">
            <Empty
              title="Nothing To Play Yet"
              action={
                <div className="flex flex-col items-center gap-8">
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button onClick={makeCampaign}>Make A Campaign In Tabletop</Button>
                    {demoButton}
                  </div>
                  <div className="w-[420px] max-w-full text-left">
                    <JoinOnline joined={online} onJoined={refresh} />
                  </div>
                </div>
              }
            >
              Play runs Tabletop’s campaigns at the table: yours, and the ones a GM invited you to.
            </Empty>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-[960px] flex-col gap-8 px-8 py-8">
            {invites.length > 0 && (
              <section className="flex flex-col gap-3">
                <h2 className="label flex items-center gap-2">
                  <MailIcon className="size-3.5" /> Invitations · {invites.length}
                </h2>
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
                  {invites.map((invite) => (
                    <InviteCard key={`${invite.ownerId}/${invite.worldId}`} invite={invite} onAnswered={refresh} />
                  ))}
                </ul>
              </section>
            )}
            <JoinOnline joined={online} onJoined={refresh} />
            <CampaignList title="You Run" icon={CrownIcon} campaigns={mine} onOpen={open} onPlayers={(c) => setPlayers(c.worldId)} onSettings={(c) => setSettingsOf(c.worldId)} empty="No campaigns of your own yet: make one in Tabletop." />
            <CampaignList title="You’re A Player In" icon={UsersIcon} campaigns={joined} online={online} onOpen={open} onLeave={(c) => void leaveCampaign(c).then((left) => left && refresh())} empty="None yet: a GM invites you (by your email), and the invite shows here." />
          </div>
        )}
      </main>
      {playersOf && <PlayersDialog world={playersOf} onClose={() => setPlayers(null)} />}
      {settingsOf && worlds[settingsOf] && <TableSettingsDialog world={worlds[settingsOf]!} onClose={() => setSettingsOf(null)} />}
    </>
  );
}

/** Your own characters (one of yours, `mine`), to bring to a campaign. */
function useMyCharacters(): PlayerCharacter[] {
  return useLive('pcs')
    .filter((pc) => pc.mine && !pc.archivedAt)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The choices for bringing a character: yours, those already in a campaign
 * shown but not picked (one campaign at a time: take them out of it on their
 * sheet first), and No Character Yet.
 */
function bringOptions(characters: PlayerCharacter[], campaigns: Campaign[]) {
  return characters.map((pc) => {
    const there = pc.worldId ? campaignName(campaigns, pc.worldId) || 'another campaign' : '';
    return { value: pc.id, label: `${there ? '' : 'Bring '}${pc.name || 'Unnamed'}${there ? ` (in ${there})` : ''}`, disabled: Boolean(there) };
  });
}

/** Make A Character: Tabletop's Player view, its character creator. */
function useMakeCharacter() {
  const navigate = useNavigate();
  return () => {
    setRole('player');
    openSection('tabletop');
    void navigate({ to: '/create' });
  };
}

/** An invite to a campaign: join, bringing one of your characters (or none yet), or decline. */
function InviteCard({ invite, onAnswered }: { invite: TableInvite; onAnswered: () => void }) {
  const characters = useMyCharacters();
  const campaigns = useCampaigns();
  const make = useMakeCharacter();
  const free = characters.filter((pc) => !pc.worldId);
  const [pick, setPick] = useState<string>(() => free[0]?.id ?? '');
  const answer = async (accept: boolean) => {
    if (!(await window.api.table.answer(invite.ownerId, invite.worldId, accept))) return void toast.error('That invite isn’t there any more');
    const pc = free.find((c) => c.id === pick);
    if (accept && pc) bringCharacter(pc, invite.worldId);
    if (accept) toast('Joined', { description: `You’re a player in ${invite.name}${pc ? `, playing ${pc.name || 'your character'}` : ''}.` });
    onAnswered();
  };
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-primary/5 px-4 py-3.5" aria-label={`Invite: ${invite.name}`}>
      <div className="flex items-start gap-2">
        <MailIcon className="mt-0.5 size-4 text-primary" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-semibold">{invite.name}</span>
          <span className="text-[12px] text-muted-foreground">{invite.ownerName} (GM) invites you to play</span>
        </div>
      </div>
      {characters.length ? (
        <SelectField
          label="Bring a character"
          value={pick}
          onChange={setPick}
          options={[...bringOptions(characters, campaigns), { value: '', label: 'No character yet' }]}
        />
      ) : null}
      {characters.length > 0 && !free.length && (
        <p className="text-[12.5px] text-muted-foreground">
          Each of your characters is in a campaign already (one at a time: take one out on their sheet). Join now and bring one later, or{' '}
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={make}>
            make one
          </button>
          .
        </p>
      )}
      {characters.length ? null : (
        <p className="text-[12.5px] text-muted-foreground">
          You have no characters yet.{' '}
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={make}>
            Make one
          </button>
          , or join now and bring one later.
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void answer(true)}>
          Join
        </Button>
        <Button size="sm" variant="outline" onClick={() => void answer(false)}>
          Decline
        </Button>
      </div>
    </li>
  );
}

/** A campaign you're in without a character there yet: bring one of yours. */
function BringCharacter({ worldId }: { worldId: string }) {
  const characters = useMyCharacters();
  const campaigns = useCampaigns();
  const make = useMakeCharacter();
  const [pick, setPick] = useState('');
  if (!characters.length)
    return (
      <Button size="sm" variant="outline" onClick={make}>
        <UserPlusIcon /> Make A Character
      </Button>
    );
  return (
    <div className="flex gap-2">
      <SelectField label="Bring a character" value={pick} onChange={setPick} options={[{ value: '', label: 'Bring a character…' }, ...bringOptions(characters, campaigns)]} />
      <Button
        size="sm"
        variant="outline"
        disabled={!pick}
        onClick={() => {
          const pc = characters.find((c) => c.id === pick && !c.worldId);
          if (pc) bringCharacter(pc, worldId);
        }}
      >
        Bring
      </Button>
    </div>
  );
}

function CampaignList({
  title,
  icon: Icon,
  campaigns,
  online = [],
  onOpen,
  onPlayers,
  onSettings,
  onLeave,
  empty,
}: {
  title: string;
  icon: typeof CrownIcon;
  campaigns: TableCampaign[];
  /** Campaigns online you've joined: how each stands (its GM there or not). */
  online?: JoinedCampaign[];
  onOpen: (c: TableCampaign) => void;
  onPlayers?: (c: TableCampaign) => void;
  /** Table Settings (a campaign you run). */
  onSettings?: (c: TableCampaign) => void;
  onLeave?: (c: TableCampaign) => void;
  empty: string;
}) {
  const characters = useMyCharacters();
  const worlds = useVault((s) => s.vault.worlds);
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      <h2 className="label flex items-center gap-2">
        <Icon className="size-3.5" /> {title} · {campaigns.length}
      </h2>
      {campaigns.length ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
          {campaigns.map((c) => {
            const playing = characters.filter((pc) => pc.worldId === c.worldId);
            const tabletop = c.owner ? worlds[c.worldId]?.tabletop : undefined;
            const players = tabletop?.members?.length ?? 0;
            const invited = tabletop?.invites?.length ?? 0;
            const there = c.online ? online.find((o) => o.gmId === c.ownerId && o.worldId === c.worldId) : undefined;
            return (
              <li key={`${c.ownerId}/${c.worldId}`} className={cn('flex flex-col gap-3 rounded-xl border px-4 py-3.5')}>
                <div className="flex items-start gap-2">
                  <SwordShieldIcon className="mt-0.5 size-4 text-muted-foreground" />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-semibold">{c.name}</span>
                    <span className="text-[12px] text-muted-foreground">
                      {c.owner
                        ? `You’re its GM · ${players} ${players === 1 ? 'player' : 'players'}${invited ? ` · ${invited} invited` : ''}`
                        : c.online
                          ? `You Play · online · GM: ${c.ownerName}`
                          : `GM: ${c.ownerName}${playing.length ? ` · You play ${playing.map((pc) => pc.name || 'Unnamed').join(' & ')}` : ''}`}
                    </span>
                    {there && <span className={cn('text-[12px]', there.gmHere ? 'text-primary' : 'text-muted-foreground')}>{there.gmHere ? 'The GM is here' : 'The GM isn’t here'}</span>}
                  </div>
                </div>
                {!c.owner && !playing.length && <BringCharacter worldId={c.worldId} />}
                <div className="flex gap-2">
                  <Button size="sm" className="flex-1" onClick={() => onOpen(c)} aria-label={`Open Play: ${c.name}`}>
                    <ExternalLinkIcon /> Open Play
                  </Button>
                  {onPlayers && (
                    <Button size="sm" variant="outline" onClick={() => onPlayers(c)} aria-label={`Players: ${c.name}`}>
                      <UsersIcon /> Players
                    </Button>
                  )}
                  {onSettings && (
                    <Button size="icon-sm" variant="outline" onClick={() => onSettings(c)} aria-label={`Table Settings: ${c.name}`} title="Table Settings: how this campaign plays">
                      <SlidersHorizontalIcon />
                    </Button>
                  )}
                  {onLeave && (
                    <Button size="sm" variant="outline" onClick={() => onLeave(c)} aria-label={`Leave ${c.name}`} title={c.online ? 'Leave the table online' : 'Leave the campaign (your characters stay yours)'}>
                      <LogOutIcon /> Leave
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-[13px] text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}

/**
 * Joining a campaign online (docs/shared-table.md, phase 2): paste the invite link your GM sent. Whose campaign it
 * is shows first (the GM's own signed word, checked against the link); then Join, and you wait until the GM's
 * Ballad lets you in (it does while it's running). Your Monospace account (Account Settings) is who you are there.
 */
function JoinOnline({ joined, onJoined }: { joined: JoinedCampaign[]; onJoined: () => void }) {
  const [link, setLink] = useState('');
  const [offer, setOffer] = useState<JoinOffer | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = joined.filter((j) => j.state === 'waiting');
  const look = async (text: string) => {
    setLink(text);
    setOffer(null);
    if (!text.trim()) return;
    const answer = await window.api.table.online.peek(text);
    if (answer.ok) setOffer(answer.value);
    else toast.error('That invite won’t open', { description: answer.message });
  };
  // Bring A Character (one of yours in no campaign: one at a time), or Join Without One (the GM gives you one).
  const characters = useMyCharacters();
  const campaigns = useCampaigns();
  const free = characters.filter((pc) => !pc.worldId);
  const [pick, setPick] = useState('');
  const bring = free.find((pc) => pc.id === pick) ?? free[0] ?? null;
  const join = async (withCharacter: boolean) => {
    setBusy(true);
    try {
      const pc = withCharacter ? bring : null;
      const answer = await window.api.table.online.join(link, pc?.id ?? null);
      if (!answer.ok) return void toast.error('Couldn’t join', { description: answer.message });
      setLink('');
      setOffer(null);
      const playing = pc ? `, bringing ${pc.name || 'your character'}` : '';
      toast('Joined', { description: answer.value.state === 'in' ? `You’re at ${answer.value.name}${playing}.` : `Waiting for ${answer.value.gm}’s Ballad to let you in${playing}.` });
      onJoined();
    } finally {
      setBusy(false);
    }
  };
  const canJoin = Boolean(offer) && !busy && offer?.mine !== 'gm' && offer?.mine !== 'player';
  return (
    <section className="flex flex-col gap-3" aria-label="Join A Table Online">
      <h2 className="label flex items-center gap-2">
        <GlobeIcon className="size-3.5" /> Join A Table Online
      </h2>
      {waiting.map((w) => (
        <p key={w.space} className="flex items-center gap-2 text-[13px] text-muted-foreground" aria-label={`Waiting: ${w.name}`}>
          <HourglassIcon className="size-3.5" /> {w.name} ({w.gm}): waiting for the GM’s Ballad to let you in.
        </p>
      ))}
      <div className="flex gap-2">
        <Input aria-label="Invite link" placeholder="Paste the invite link your GM sent" value={link} onChange={(e) => void look(e.target.value)} className="h-8 text-[13px]" />
      </div>
      {offer && (
        <p className="text-[12.5px] text-muted-foreground" aria-label="Invite">
          {offer.mine === 'gm' ? `That’s your own campaign, ${offer.campaign}.` : `${offer.gm} (GM) invites you to ${offer.campaign}.${offer.mine === 'player' ? ' You’re at that table already.' : offer.mine === 'waiting' ? ' You’ve asked to join already.' : ''}`}
        </p>
      )}
      {canJoin && (
        <div className="flex flex-col gap-2">
          {free.length > 0 && <SelectField label="Your character" value={bring?.id ?? ''} onChange={setPick} options={bringOptions(characters, campaigns)} />}
          {characters.length > 0 && !free.length && <p className="text-[12.5px] text-muted-foreground">Each of your characters is in a campaign already (one at a time: take one out on their sheet), so join without one, or bring one later.</p>}
          <div className="flex gap-2">
            <Button size="sm" disabled={!bring} onClick={() => void join(true)}>
              Bring A Character
            </Button>
            <Button size="sm" variant="outline" onClick={() => void join(false)}>
              Join Without One
            </Button>
          </div>
          <p className="text-[12px] text-muted-foreground">Your character stays yours: the GM’s party gets a copy of their sheet, kept the same both ways. Without one, the GM gives you a character to play.</p>
        </div>
      )}
    </section>
  );
}
