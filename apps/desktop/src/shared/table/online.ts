/**
 * online.ts — a campaign online (docs/shared-table.md, phase 2), as the
 * windows are told of it: invite links, who's at the table, whether the GM is
 * there. Never a key or a token; a link's secret only in the link itself,
 * when it's made or pasted.
 */
import { typedLink } from '../cloud/seal';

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

/** Someone at a campaign online, as its GM's window shows them: waiting to be let in, or in. */
export type OnlinePerson = { user: string; name: string; state: 'waiting' | 'in' };

/**
 * A campaign of yours, online: whether it can be (`available`; not: `why`, in words), whether it is, and who's at it.
 * `link`: an invite link just made (shown once: it isn't kept anywhere you can read it back).
 */
export type OnlineCampaign = { available: boolean; why: string | null; online: boolean; people: OnlinePerson[]; invites: number };

/** What an invite link offers, before joining: whose campaign, and what you are at it already. */
export type JoinOffer = { gm: string; campaign: string; mine: 'gm' | 'player' | 'waiting' | null };

/**
 * A campaign online you've joined (a player): waiting for the GM's computer to let you in, in, or out (taken out, or
 * the table's gone). `gmHere`: the GM's Ballad is running now; `seen`: when it last was (ISO).
 */
export type JoinedCampaign = { space: string; worldId: string; name: string; gm: string; gmId: string; state: 'waiting' | 'in' | 'out'; gmHere: boolean; seen: string | null };

/** Play's window on a campaign online: what it shows besides the table. */
export type OnlineHere = { online: boolean; gmHere: boolean; state: JoinedCampaign['state'] | null };

/** Said in place of whatever would change the table, while players can only watch (phase 3 lets them play). */
export const WATCHING_NOTE = 'Playing online comes next: for now you can watch the table, read the chat, hear the music and roll your own dice.';
export const GM_AWAY_NOTE = 'The GM isn’t here: you see the table as they left it.';
