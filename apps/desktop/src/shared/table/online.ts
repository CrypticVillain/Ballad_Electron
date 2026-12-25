/**
 * online.ts — a campaign online (docs/shared-table.md, phases 2 and 3), as the
 * windows are told of it: invite links, who's at the table, whether the GM is
 * there. Never a key or a token; a link's secret only in the link itself,
 * when it's made or pasted.
 */
import { typedLink } from '../cloud/seal';
import type { TableRoom } from './media';

/** An invite link: what's after # never leaves the computer that opens it (Libretto's links, docs/cloud.md). */
const LINK = 'https://monospacelabs.dev/ballad/join#';
/** The link: the secret, then the fingerprint of the GM's signing key (whoever joins knows from the link itself whose campaign it is). */
export const inviteLink = (secret: string, print: string): string => `${LINK}${secret}${print}`;

/** What's in an invite link (the website's, or ballad://join#…, or just what's after #), or null. */
export function inviteParts(text: unknown): { secret: string; print: string } | null {
  if (typeof text !== 'string' || text.length > 500) return null;
  const m = /^(?:https:\/\/(?:www\.)?monospacelabs\.dev\/ballad\/join\/?#|ballad:\/\/join\/?#|#)?([0-9A-Za-z\s-]{57,120})$/i.exec(text.trim());
  return m ? typedLink(m[1]) : null;
}

/** Someone at a campaign online, as its GM's window shows them: waiting to be let in, or in (and then whether their Ballad is at the table now, and their Play window open on it). */
export type OnlinePerson = { user: string; name: string; state: 'waiting' | 'in'; here?: boolean; watching?: boolean; /** The GM named them Co-GM: they see everything the GM sees, and may run the table when no computer of the GM's does. */ cogm?: boolean };

/**
 * Who's at a table online (phase 3: presence), as each computer hears it: the GM and the players let in; whether
 * each one's Ballad is at the table now (`here`), and their Play window open on it (`watching`). `you`: this computer's.
 */
export type TablePerson = { user: string; name: string; role: 'gm' | 'player'; here: boolean; watching: boolean; you: boolean; /** A Co-GM (the GM's list says so). */ cogm?: boolean; /** On how many of their computers they're here (phase 6: one person, counted by computer). */ computers?: number };

/**
 * A campaign of yours, online: whether it can be (`available`; not: `why`, in words), whether it is, and who's at it;
 * its room for maps and music (phase 4: used and the limits, the biggest files, what didn't fit).
 */
export type OnlineCampaign = { available: boolean; why: string | null; online: boolean; people: OnlinePerson[]; invites: number; room?: TableRoom | null; /** Another of the GM's computers runs the table now (phase 6): this one only shows it, with Take Over. */ standby?: boolean; /** A Co-GM was named no longer while invite links made before still work: Replace Invite Links is offered (OLD_LINKS_NOTE). */ oldLinks?: boolean };

/** What an invite link offers, before joining: whose campaign, and what you are at it already. */
export type JoinOffer = { gm: string; campaign: string; mine: 'gm' | 'player' | 'waiting' | null };

/**
 * A campaign online you've joined (a player): waiting for the GM's computer to let you in, in, or out (taken out, or
 * the table's gone). `gmHere`: the GM's Ballad is running now; `seen`: when it last was (ISO).
 */
export type JoinedCampaign = {
  space: string;
  worldId: string;
  name: string;
  gm: string;
  gmId: string;
  state: 'waiting' | 'in' | 'out';
  gmHere: boolean;
  seen: string | null;
  /** Whether this computer reaches the table now (the cloud, and its channel). */
  connected?: boolean;
  /** How many of your moves wait for the GM's computer to take them. */
  waiting?: number;
};

/**
 * Play's window on a campaign online: a player's (`online`: its GM is on another computer) or the GM's own
 * (`hosting`); whether the GM is there, whether this computer reaches the table, who's at it, how many of your moves
 * wait for the GM's computer, and the server's time minus this computer's (`clock`, ms: the music starts by it).
 */
export type OnlineHere = { online: boolean; hosting?: boolean; /** You're a Co-GM at this table (the GM named you), and whether this computer runs it now. */ cogm?: boolean; running?: boolean; /** A Co-GM's: the GM's Table Settings let Co-GMs take a player off the table. */ removes?: boolean; /** The GM's own, but another of their computers runs the table (phase 6): read-only here, with Take Over. */ standby?: boolean; gmHere: boolean; state: JoinedCampaign['state'] | null; connected?: boolean; people?: TablePerson[]; waiting?: number; clock?: number };

/** What the GM's Play window says when another of their computers runs the table (phase 6). */
export const STANDBY_NOTE = 'Another computer of yours is running this table: here you see it, and change nothing.';

/** What naming a Co-GM means, said once in the Players card when the GM names one. */
export const COGM_NOTE = 'A Co-GM sees everything you see: hidden tokens, every scene, your notes, every whisper. When no computer of yours runs the table, theirs can.';
/**
 * Said in the Online card after a Co-GM is named no longer while invite links made before it still work, with Replace
 * Invite Links and Keep Them: the GM's choice, never done for them.
 */
export const OLD_LINKS_NOTE = 'Your invite links from before still work. Someone who joins with one could be shown an old list of who’s at the table, one that still names them Co-GM, for up to 30 days. Replacing the links rules that out: the old links stop working, and you get a new one to send.';
/** A Co-GM's Play window while their computer waits (the GM's, or another Co-GM's, runs the table). */
export const COGM_STANDBY_NOTE = 'You’re a Co-GM: you see the table as the GM does, and run it with the GM’s tools.';
/** A Co-GM's Play window while their computer runs the table. */
export const COGM_RUNNING_NOTE = 'Your computer is running this table for the GM.';

export const GM_AWAY_NOTE = 'Nobody is running the table: you can still chat and roll in the open; your other moves wait until the GM (or a Co-GM) is back.';
export const OFFLINE_NOTE = 'Reconnecting to the table… What you do meanwhile waits, and goes when it’s back.';
/** An intent too old to mean what it meant when it was made (never sent): said in Play's window. */
export const STALE_NOTE = 'Something you did while the table couldn’t be reached was too long ago to send: the table shows it as it is.';
/** The GM's own change, kept aside on a computer that lost the table, that can't go to the one running it (bigger than a sealed file may be, or no room for it): said once. */
export const ASIDE_BIG_NOTE = 'A change you made here is too big to send to the computer that runs the table. It’s kept on this computer, and goes to the table if this computer runs it again in the next few minutes.';
/** The table's sealed records have no room left (the server's limit, 32 MB a table): said once to whoever's computer runs the table, until a write goes through again. */
export const TABLE_FULL_NOTE = 'This table’s records are full (32 MB), so what changes isn’t reaching your players. Delete what the campaign no longer needs (old scenes, handouts, chat), or take the table offline and put it online again.';
/**
 * A person's own records in their Monospace account have no room left (the server's limit, 32 MB a person: what syncs
 * between their computers): said once in Ballad's main window, and shown in Account Settings until a sync goes through.
 */
export const OWN_FULL_NOTE = 'Your Monospace account’s room for Ballad is full (32 MB), so your characters, journals and maps aren’t syncing to your other computers. Delete ones you no longer need. Ballad tries again every few minutes; Account Settings has Try Again.';
/** How the open account's own things sync (Account Settings shows it): `full`, there's no room left for them (OWN_FULL_NOTE). */
export type OwnSyncHere = { full: boolean };
/** A change the GM or a Co-GM made that the computer running the table didn't take as they made it: said once, in their Play window. */
export const REFUSED_NOTE = 'The table didn’t take a change you made: it shows it as it is.';
