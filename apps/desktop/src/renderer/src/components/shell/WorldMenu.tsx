import { useNavigate } from '@tanstack/react-router';
import { ArchiveIcon, ArchiveRestoreIcon, CastleIcon, CrownIcon, CopyIcon, CopyPlusIcon, ClapperboardIcon, FolderIcon, GlobeIcon, LayersIcon, Share2Icon, PencilIcon, PenLineIcon, PlusIcon, RefreshCwIcon, ShieldIcon, Trash2Icon, UsersIcon, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { BalladMark } from '@/components/shared/BalladMark';
import { SwordShieldIcon } from '@/components/shared/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { openSection, openWorld, pickCharacter, placeWorld } from '@/lib/actions';
import { useDragList } from '@/components/shared/dragList';
import { useBooks, useCharacter, useLive, useMyCharacters, useSection, useWorld } from '@/lib/hooks';
import { byOrder, SECTIONS, type TabletopRole, type Section } from '@/lib/model';
import { classLine, isMulticlass } from '@/lib/multiclass';
import { SECTION_INFO, worldSection } from '@/lib/sections';
import { cn } from '@/lib/utils';
import { accountName, useAccounts, useCurrentAccount } from '@/stores/accounts';
import { currentAccountId, usePreferences } from '@/stores/preferences';
import { useUi } from '@/stores/ui';
import { archiveCharacter, CharactersDialog, deleteCharacter, useCharacterGroups } from '@/screens/tabletop/Characters';
import { ROLES, switchRole } from './RoleToggle';
import { useMenuFocus } from './useMenuFocus';
import { Portrait } from '@/components/shared/Portrait';
import { campaignName, useCampaigns } from '@/tabletop/members/campaigns';
import { usePlaying } from '@/play/sheet/playMode';
import { BADGE_DOT, invitesLabel, useInviteCounts } from '@/tabletop/members/invites';
import type { TableCampaign } from '../../../../shared/ipc';
import { useAreas } from './layouts';
import { rulesetOf } from '@/lib/rulesets';

export const SECTION_ICON: Record<Section, LucideIcon> = { writing: PenLineIcon, film: ClapperboardIcon, tabletop: CastleIcon, play: SwordShieldIcon };

/** A world in the menu's radio group: its account and its id (worlds are only unique within an account's vault). */
const key = (accountId: string, worldId: string) => `${accountId}/${worldId}`;

/**
 * WorldMenu — the Ballad mark at the top of the rail (Overture's workspace
 * menu): the section you're in (Writing, Filmmaking, Tabletop) to switch, which of
 * its worlds is open (productions, campaigns), every signed-in account's
 * worlds in this section to switch to (picking another account's opens that
 * account, which reloads), and New / Edit / Delete (and in Tabletop, Copy; in Writing and Filmmaking, Create A Sequel). Switching opens Home.
 * In Tabletop, a second click on its tile switches between the GM's view and a
 * player's; a strip of light along the tile's foot shows which you're in
 * (orange: GM, green: Player). In Player view the menu is about your
 * characters (campaign or not) instead of campaigns; in Play, about the games
 * you're in, each opening Play's window on it. The Play tile does too, from
 * anywhere: a click goes to Play; its dropdown jumps straight into a game.
 */
export function WorldMenu() {
  const navigate = useNavigate();
  const section = useSection();
  const info = SECTION_INFO[section];
  const world = useWorld();
  const books = useBooks();
  const current = useCurrentAccount();
  const { accounts, worlds: saved, activeId } = useAccounts();
  const mine = useLive('worlds');
  const ui = useUi.getState();
  const focus = useMenuFocus();
  const role = usePreferences((s) => s.tabletopRoles[currentAccountId()] ?? 'gm');
  const player = section === 'tabletop' && role === 'player';
  const characters = useMyCharacters();
  const { groups: characterGroups } = useCharacterGroups(characters);
  const [managing, setManaging] = useState(false);
  const character = useCharacter();
  const areas = useAreas();
  const allCampaigns = useCampaigns();
  // Play: the games you can play (yours and the ones you've joined), each opening Play's window.
  const [games, setGames] = useState<TableCampaign[] | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const myInvites = useInviteCounts()[activeId] ?? 0;
  // The campaign Play opens: the one open in Tabletop (or the first).
  const signedIn = accounts.filter((a) => a.signedIn);
  const several = signedIn.length > 1;

  /** Each signed-in account's worlds in this section: the open account's live from the vault, the others' as last saved. */
  const groups = signedIn.map((account) => ({
    account,
    worlds:
      account.id === activeId
        ? mine
            .filter((w) => w.section === worldSection(section))
            .sort(byOrder)
            .map((w) => ({ id: w.id, name: w.name }))
        : (saved.find((s) => s.accountId === account.id)?.worlds.filter((w) => w.section === worldSection(section)) ?? []),
  }));

  // Drag the open account's worlds to reorder them.
  const drag = useDragList('application/x-ballad-world', (id, before) => placeWorld(id, before));

  const pick = (value: string) => {
    const [accountId, worldId] = value.split('/') as [string, string];
    if (accountId === activeId) {
      // Home first: a screen of the old world would otherwise redirect within it as the world changes.
      void navigate({ to: '/' }).then(() => openWorld(worldId));
    } else {
      void useAccounts.getState().openWorldOf(accountId, worldId);
    }
  };

  const switchSection = (next: Section) => {
    // Play opens on its Home (what you can play): Play's own window opens from there, for the campaign you pick.
    if (next === section) return;
    useUi.getState().setFocus(false);
    void navigate({ to: '/' }).then(() => openSection(next));
  };

  const detail =
    section === 'film'
      ? [world?.film?.format, world?.genre].filter(Boolean).join(' · ')
      : section === 'tabletop'
        ? (player ? ['Player View', world ? world.name : 'No Campaign'] : ['GM View', world?.tabletop && rulesetOf(world).short]).filter(Boolean).join(' · ')
        : section === 'play'
          ? ['At The Table', world?.tabletop && rulesetOf(world).short].filter(Boolean).join(' · ')
        : [world?.genre, world?.era, `${books.length} ${books.length === 1 ? 'Book' : 'Books'}`].filter(Boolean).join(' · ');
  const SectionIcon = SECTION_ICON[section];

  return (
    <>
    <DropdownMenu
      open={menuOpen}
      onOpenChange={(open) => {
        setMenuOpen(open);
        if (!open) return;
        void useAccounts.getState().refreshWorlds();
        // The games you can play: the Play tile's dropdown (and, in Play, the menu's list).
        void window.api.table.campaigns().then(setGames);
      }}
    >
      <DropdownMenuTrigger
        aria-label={`${player ? `${info.label} · Character: ${character?.name || 'None'}` : `${info.label} · ${info.container}: ${world?.name ?? 'None'}`}${myInvites ? ` · ${invitesLabel(myInvites)}` : ''}`}
        className="relative shrink-0 rounded-[var(--tile-radius)] transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        {...focus.trigger}
      >
        <BalladMark className="size-11" />
        {/* Which section is open, as a badge on the mark. */}
        <span aria-hidden className="absolute -right-1.5 -bottom-1.5 flex size-[22px] items-center justify-center rounded-full border-2 border-rail bg-foreground text-background-solid">
          <SectionIcon className="size-3" strokeWidth={2.25} />
        </span>
        {/* An invite waits: Play's Home has it (the Play tile says how many). */}
        {myInvites > 0 && <span aria-hidden className={cn(BADGE_DOT, '-top-0.5 -right-0.5')} />}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" sideOffset={14} className="max-h-[calc(100vh-32px)] w-76 overflow-y-auto" {...focus.content}>
        <DropdownMenuLabel className="label py-1 text-muted-foreground">Section</DropdownMenuLabel>
        <div role="group" aria-label="Section" className="grid grid-cols-2 gap-1 px-1 pb-1">
          {SECTIONS.map((s) => {
            const Icon = SECTION_ICON[s];
            // Play: a click opens Play (its Home); its dropdown (hover, or →) lists your games, each opening Play's window on it.
            if (s === 'play') {
              const enter = () => {
                setMenuOpen(false);
                switchSection('play');
              };
              return (
                <DropdownMenuSub key={s}>
                  <DropdownMenuSubTrigger
                    onClick={(e) => {
                      e.preventDefault();
                      enter();
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return;
                      e.preventDefault();
                      enter();
                    }}
                    aria-current={s === section ? 'true' : undefined}
                    title="Click for Play · hover (or →) to jump straight into a game"
                    className={cn(
                      'relative flex-col gap-1.5 rounded-lg border border-transparent py-2.5 text-[12.5px] [&>svg:last-child]:absolute [&>svg:last-child]:top-1.5 [&>svg:last-child]:right-1.5 [&>svg:last-child]:ml-0 [&>svg:last-child]:size-3.5',
                      s === section && 'border-primary bg-primary/10 font-semibold',
                    )}
                  >
                    <Icon className="size-[18px] text-foreground" />
                    {SECTION_INFO[s].label}
                    {myInvites > 0 && <span className="absolute top-1.5 left-1.5 rounded-full bg-primary px-1.5 py-px font-mono text-[9.5px] leading-tight text-primary-foreground">{invitesLabel(myInvites)}</span>}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuSubContent className="w-76">
                      <Games games={games} />
                    </DropdownMenuSubContent>
                  </DropdownMenuPortal>
                </DropdownMenuSub>
              );
            }
            // Tabletop: once you're in it, clicking it again switches between the GM's view and a player's.
            const flips = s === 'tabletop' && section === 'tabletop';
            const other = role === 'player' ? 'gm' : 'player';
            return (
              <DropdownMenuItem
                key={s}
                onSelect={(e) => {
                  if (!flips) return switchSection(s);
                  e.preventDefault();
                  switchRole(other, navigate);
                }}
                aria-current={s === section ? 'true' : undefined}
                aria-label={s === 'tabletop' ? `${SECTION_INFO[s].label} · ${roleLabel(role)} View${flips ? `. Click to switch to ${roleLabel(other)} View` : ''}` : undefined}
                title={flips ? `Click again for ${roleLabel(other)} View` : undefined}
                className={cn('relative flex-col gap-1.5 rounded-lg border border-transparent py-2.5 text-[12.5px]', s === section && 'border-primary bg-primary/10 font-semibold')}
              >
                <Icon className="size-[18px]" />
                {SECTION_INFO[s].label}
                {s === 'tabletop' && <RoleStrip role={role} lit={section === 'tabletop'} />}
              </DropdownMenuItem>
            );
          })}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="flex flex-col gap-0.5 py-2">
          <span className="truncate font-display text-base leading-tight font-black tracking-wide uppercase">
            {player ? character?.name || (character ? 'Unnamed Character' : 'No Character') : world?.name || `No ${info.container}`}
          </span>
          <span className="label truncate">
            {player ? detail : world ? detail || info.container : 'Make one to start'}
            {several && ` · ${accountName(current)}`}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {player ? (
          <>
            <DropdownMenuRadioGroup
              value={character?.id ?? ''}
              onValueChange={(id) => {
                void navigate({ to: '/' }).then(() => pickCharacter(id));
              }}
            >
              {characterGroups.map((group) => (
                <DropdownMenuGroup key={group.name}>
                  <DropdownMenuLabel className="label truncate py-1 text-muted-foreground">{group.name}</DropdownMenuLabel>
                  {group.characters.map((pc) => (
                    <DropdownMenuRadioItem key={pc.id} value={pc.id}>
                      {pc.image ? <Portrait image={pc.image} name={pc.name} className="size-5 rounded-full" /> : <ShieldIcon />}
                      <span className="min-w-0 flex-1 truncate">{pc.name || 'Unnamed Character'}</span>
                      <span className={cn('max-w-24 truncate font-mono text-[10px] text-muted-foreground', isMulticlass(pc) && 'max-w-40')}>
                        {pc.className ? classLine(pc) : campaignName(allCampaigns, pc.worldId)}
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuGroup>
              ))}
            </DropdownMenuRadioGroup>
            {!characters.length && <DropdownMenuItem disabled>No characters yet</DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                void navigate({ to: '/create' });
              }}
            >
              <PlusIcon /> New Character
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setManaging(true)}>
              <UsersIcon /> Manage Characters…
            </DropdownMenuItem>
            {character && (
              <>
                <DropdownMenuItem onSelect={() => archiveCharacter(character)}>
                  <ArchiveIcon /> Archive {character.name || 'This Character'}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => deleteCharacter(character)}>
                  <Trash2Icon /> Delete {character.name || 'This Character'}…
                </DropdownMenuItem>
              </>
            )}
          </>
        ) : (
          <>
        {section === 'play' ? (
          <Games games={games} />
        ) : (
        <DropdownMenuRadioGroup value={world && current ? key(current.id, world.id) : ''} onValueChange={pick}>
          {groups.map(({ account, worlds }, index) => (
            <DropdownMenuGroup key={account.id}>
              {index > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel className="label truncate py-1 text-muted-foreground">{several ? account.email || accountName(account) : `Switch ${info.container}`}</DropdownMenuLabel>
              {worlds.map((w) => (
                <DropdownMenuRadioItem key={w.id} value={key(account.id, w.id)} {...(account.id === activeId ? drag.item(w.id) : {})} className={drag.marker(w.id)}>
                  <GlobeIcon />
                  <span className="min-w-0 flex-1 truncate">{w.name || `Untitled ${info.container}`}</span>
                </DropdownMenuRadioItem>
              ))}
              {!worlds.length && <DropdownMenuItem disabled>No {info.containers.toLowerCase()} yet</DropdownMenuItem>}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuRadioGroup>
        )}
        <DropdownMenuSeparator />
        {section === 'play' ? (
          // Play runs Tabletop's campaigns: they're made and changed there.
          <DropdownMenuItem onSelect={() => switchSection('tabletop')}>
            <CastleIcon /> Edit Campaigns In Tabletop
          </DropdownMenuItem>
        ) : (
          <>
        <DropdownMenuItem onSelect={() => ui.openWorldDialog({ kind: 'create' })}>
          <PlusIcon /> New {info.container}…
        </DropdownMenuItem>
        {world && (
          <>
            <DropdownMenuItem onSelect={() => ui.openWorldDialog({ kind: 'edit', id: world.id })}>
              <PencilIcon /> Edit {info.container}…
            </DropdownMenuItem>
            {section === 'tabletop' && (
              <DropdownMenuItem onSelect={() => ui.openWorldDialog({ kind: 'copy', id: world.id })}>
                <CopyIcon /> Copy Campaign…
              </DropdownMenuItem>
            )}
            {section === 'writing' && (
              <DropdownMenuItem onSelect={() => ui.openWorldDialog({ kind: 'sequel', id: world.id })}>
                <CopyIcon /> Copy World…
              </DropdownMenuItem>
            )}
            {section === 'film' && (
              <DropdownMenuItem onSelect={() => ui.openWorldDialog({ kind: 'sequel', id: world.id })}>
                <CopyPlusIcon /> Create A Sequel…
              </DropdownMenuItem>
            )}
            {!world.sample && (
              <DropdownMenuItem onSelect={() => ui.openWorldDialog({ kind: 'sync', id: world.id })}>
                <RefreshCwIcon /> Sync…
              </DropdownMenuItem>
            )}
            <DropdownMenuItem variant="destructive" onSelect={() => ui.openWorldDialog({ kind: 'delete', id: world.id })}>
              <Trash2Icon /> Delete {info.container}…
            </DropdownMenuItem>
          </>
        )}
          </>
        )}
          </>
        )}
        {areas.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => ui.setManage('spaces')}>
              <LayersIcon /> Manage Spaces…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => ui.setManage('folders')}>
              <FolderIcon /> Manage Folders…
            </DropdownMenuItem>
            {section === 'tabletop' && !player && world && (
              <DropdownMenuItem onSelect={() => ui.setSharedTracker(true)}>
                <Share2Icon /> Shared With Players…
              </DropdownMenuItem>
            )}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => ui.setTrash(true)}>
          <ArchiveRestoreIcon /> Trash…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {managing && <CharactersDialog onClose={() => setManaging(false)} />}
    </>
  );
}

/**
 * Play's menu: the games you're in (you run them, or you're a player), each
 * opening Play's window on it straight away, without Play's Home. The one
 * Play shows now is marked.
 */
function Games({ games }: { games: TableCampaign[] | null }) {
  const playing = usePlaying();
  return (
    <DropdownMenuGroup aria-label="Your games">
      <DropdownMenuLabel className="label truncate py-1 text-muted-foreground">Your Games · Opens Play</DropdownMenuLabel>
      {games?.map((g) => {
        const open = playing?.ownerId === g.ownerId && playing.worldId === g.worldId;
        return (
          <DropdownMenuItem key={`${g.ownerId}/${g.worldId}`} aria-label={`Play ${g.name}`} onSelect={() => void window.api.table.open(g.ownerId, g.worldId)}>
            {g.owner ? <CrownIcon /> : <SwordShieldIcon />}
            <span className="min-w-0 flex-1 truncate">{g.name}</span>
            <span className={cn('max-w-28 truncate font-mono text-[10px]', open ? 'text-primary' : 'text-muted-foreground')}>{open ? '● Open' : g.owner ? 'You’re GM' : `GM: ${g.ownerName}`}</span>
          </DropdownMenuItem>
        );
      })}
      {games && !games.length && <DropdownMenuItem disabled>No games yet: make a campaign, or answer an invite</DropdownMenuItem>}
      {!games && <DropdownMenuItem disabled>Looking…</DropdownMenuItem>}
    </DropdownMenuGroup>
  );
}

const roleLabel = (role: TabletopRole) => ROLES.find((r) => r.role === role)!.label;

/** Two segments along the Tabletop tile's foot: GM on the left (orange), Player on the right (green), the one you're in lit. */
function RoleStrip({ role, lit }: { role: TabletopRole; lit: boolean }) {
  return (
    <span aria-hidden className={cn('absolute bottom-[5px] left-1/2 flex -translate-x-1/2 gap-[3px]', !lit && 'opacity-50')}>
      {ROLES.map(({ role: r }) => (
        <span key={r} className={cn('h-[3px] w-3.5 rounded-full transition-colors', r !== role ? 'bg-muted-foreground/25' : r === 'player' ? 'bg-online shadow-[0_0_6px_var(--online)]' : 'bg-primary shadow-[0_0_6px_var(--primary)]')} />
      ))}
    </span>
  );
}
